// Servidor MCP da Bancada (BP-2026-11-06-002 E1). O Claude o lança por --mcp-config; roda no próprio executável da
// Bancada com ELECTRON_RUN_AS_NODE=1 (o leigo não precisa ter Node). Sem dependências: JSON-RPC, uma mensagem por linha.
// Ponte com a Bancada: grava o pedido em <ASK_DIR>/asks/<term>.<n>.json e espera <ASK_DIR>/answers/<mesmo nome>.
// Sem porta, sem socket: pastas 0700 do usuário. Memória: no máximo alguns pedidos abertos, cada um ≤ 64 KB.
'use strict';
const fs = require('fs');
const path = require('path');

const ASK_DIR = process.env.BANCADA_ASK_DIR;
const TERM = String(process.env.BANCADA_TERM_ID || '');
const PROJECT = String(process.env.BANCADA_PROJECT || '');
const POLL_MS = 300;
const QUICK_MS = 10000;            // pendencias: a Bancada responde na hora; sem resposta em 10 s = Bancada fechada
// v0.9 conversa: ferramentas que respondem sem cartão (tempo máximo de espera em ms; sem resposta = Bancada fechada)
const QUICK = { pendencias: QUICK_MS, projetos: QUICK_MS, resumo: QUICK_MS, github_estado: 45000 };
const MAX_ARGS = 64 * 1024;

const TOOLS = [
  {
    name: 'lista',
    description: 'Mostra ao usuário uma LISTA de itens num cartão da Bancada, para ele marcar cada item com um toque ' +
      '(padrão: "Já fiz" / "Adiar" / "Fazer agora") e, se quiser, deixar uma nota. Use SEMPRE que for apresentar ' +
      'pendências, próximos passos ou várias decisões do mesmo tipo, em vez de escrever a lista e esperar resposta por ' +
      'texto (tocar é mais fácil que escrever, e quem precisa escrever esquece itens). Até 30 itens, frases curtas. Os marcados "Adiar" ' +
      'vão sozinhos para as pendências do projeto. Espera a resposta e devolve a escolha de cada item.',
    inputSchema: {
      type: 'object',
      properties: {
        titulo: { type: 'string', description: 'Título curto do cartão, ex.: "O que resta na Bancada"' },
        itens: {
          type: 'array', minItems: 1, maxItems: 30,
          items: { type: 'object', properties: { texto: { type: 'string', description: 'O item, curto' }, detalhe: { type: 'string', description: 'Uma linha de contexto (opcional)' } }, required: ['texto'] },
        },
        opcoes: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'string' }, description: 'Opcional. Botões de cada item; o padrão é ["Já fiz","Adiar","Fazer agora"]' },
      },
      required: ['titulo', 'itens'],
    },
  },
  {
    name: 'perguntar',
    description: 'Faz UMA pergunta ao usuário num cartão da Bancada, com opções clicáveis e espaço para texto livre. Use ' +
      'em entrevistas (uma pergunta por vez, cada uma nascida da resposta anterior) e em qualquer decisão em que opções ' +
      'ajudam. Dê 2 a 5 opções concretas quando der (a mais provável primeiro). Mande em "resumo" o que você já entendeu ' +
      'até aqui, em 2 a 5 linhas: ele vê e corrige. Espera a resposta. A resposta pode vir como PULOU (não quis ' +
      'responder esta) ou CHEGA (quer parar as perguntas e ver o resumo final).',
    inputSchema: {
      type: 'object',
      properties: {
        pergunta: { type: 'string' },
        opcoes: { type: 'array', maxItems: 6, items: { type: 'object', properties: { rotulo: { type: 'string' }, descricao: { type: 'string' } }, required: ['rotulo'] } },
        multipla: { type: 'boolean', description: 'true = pode marcar várias opções' },
        texto_livre: { type: 'boolean', description: 'false = só as opções (padrão: true)' },
        etapa: { type: 'string', description: 'Ex.: "Pergunta 3" ou "Usuários"' },
        resumo: { type: 'string', description: 'O que você já entendeu até agora' },
      },
      required: ['pergunta'],
    },
  },
  {
    name: 'pendencias',
    description: 'Lê ou muda a lista de PENDÊNCIAS do projeto deste terminal, guardada na Bancada (inclui o que o usuário ' +
      'marcou "Adiar"). Quando ele perguntar "o que resta" ou "onde estamos", comece por acao="listar", junte com o que ' +
      'você sabe e mostre tudo com a ferramenta "lista". Responde na hora. acao="adicionar" NÃO grava: só PROPÕE; a pessoa vê um ' +
      'cartão e decide guardar, editar ou descartar (diga isso a ela, nunca que "foi guardado").',
    inputSchema: {
      type: 'object',
      properties: {
        acao: { type: 'string', enum: ['listar', 'adicionar', 'concluir', 'remover'] },
        itens: { type: 'array', maxItems: 30, items: { type: 'string' }, description: 'adicionar: textos novos; concluir/remover: o número (#) ou o texto de cada pendência' },
      },
      required: ['acao'],
    },
  },
  // v0.9 conversa: ferramentas do agente central (só funcionam dentro de uma Conversa Simples, exceto "projetos")
  {
    name: 'projetos',
    description: 'Lista os PROJETOS da pessoa na Bancada (nome, pasta, onde parou, próximo passo, foco ou estante), sempre atualizada. ' +
      'Use quando a lista em PROJETOS.md puder estar velha ou quando a pessoa citar um projeto. Responde na hora, sem cartão.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'levar_para_projeto',
    description: 'Oferece LEVAR esta conversa para um projeto que já existe: abre um cartão "Levar para <projeto>?". Só com o clique da pessoa o ' +
      'contexto é gravado em docs/ do projeto e um terminal de IA abre lá já sabendo do assunto. Use UMA vez por assunto, quando ele ' +
      'bate com um projeto da lista. Espera a resposta (aceitou ou recusou).',
    inputSchema: {
      type: 'object',
      properties: {
        projeto: { type: 'string', description: 'Nome do projeto, exatamente como está na lista' },
        pacote: { type: 'object', description: 'O contexto para levar',
          properties: { objetivo: { type: 'string' }, decisoes: { type: 'array', items: { type: 'string' } }, perguntas_abertas: { type: 'array', items: { type: 'string' } }, proximo_passo: { type: 'string' } } },
      },
      required: ['projeto', 'pacote'],
    },
  },
  {
    name: 'criar_projeto',
    description: 'Oferece CRIAR um projeto novo (pasta própria com a estrutura da Bancada) quando a pessoa começa a montar algo. Abre um cartão ' +
      'com o nome sugerido (a pessoa edita) e onde criar. Só com o clique a pasta é criada, o projeto entra na Bancada e um terminal ' +
      'abre nele com o contexto. Diga antes, uma vez, que é hora de ter uma pasta. Espera a resposta.',
    inputSchema: {
      type: 'object',
      properties: {
        nome_sugerido: { type: 'string', description: 'Nome curto (ex.: "site da loja")' },
        pacote: { type: 'object', description: 'O que já foi entendido; o que falta saber vai em perguntas_abertas',
          properties: { objetivo: { type: 'string' }, decisoes: { type: 'array', items: { type: 'string' } }, perguntas_abertas: { type: 'array', items: { type: 'string' } }, proximo_passo: { type: 'string' } } },
      },
      required: ['nome_sugerido', 'pacote'],
    },
  },
  {
    name: 'resumo',
    description: 'Guarda (ou atualiza) o RESUMO desta conversa na memória da Bancada (no máximo 20 resumos). Chame depois de uma troca que valha lembrar, ' +
      'no máximo 1× por resposta. Responde na hora, sem cartão.',
    inputSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string', description: 'Assunto na 1ª linha; depois o que foi dito/decidido e as pendências. Até 1.500 caracteres' },
        vinculo: { type: 'string', description: 'Nome do projeto a que o assunto pertence, ou "avulso"' },
        pertinencia: { type: 'string', enum: ['alta', 'media', 'baixa'], description: 'alta = vira trabalho; media = ideia que pode voltar; baixa = curiosidade' },
        assuntos: { type: 'array', items: { type: 'string' }, description: 'Palavras-chave' },
      },
      required: ['texto', 'vinculo', 'pertinencia'],
    },
  },
  {
    name: 'github_estado',
    description: 'Mostra o estado da "nuvem" (GitHub) de um projeto: mudanças só neste computador, novidades na nuvem. Somente leitura, sem cartão.',
    inputSchema: { type: 'object', properties: { projeto: { type: 'string' } }, required: ['projeto'] },
  },
  {
    name: 'github_guardar',
    description: 'Oferece GUARDAR UMA VERSÃO (commit) das mudanças de um projeto. Abre um cartão com a mensagem (a pessoa pode editar); só com o clique guarda. ' +
      'Nunca envia para a internet. Espera a resposta.',
    inputSchema: { type: 'object', properties: { projeto: { type: 'string' }, mensagem: { type: 'string', description: 'Mensagem curta da versão (opcional)' } }, required: ['projeto'] },
  },
  {
    name: 'github_mandar',
    description: 'Oferece MANDAR para a nuvem (GitHub) as versões já guardadas de um projeto. Abre um cartão; só com o clique envia. Nunca usa força. Espera a resposta.',
    inputSchema: { type: 'object', properties: { projeto: { type: 'string' } }, required: ['projeto'] },
  },
  // v0.9 conversa (fim)
  // v1.0 retomar (D-1): o que a IA propõe só vale depois que a pessoa aprova o cartão
  {
    name: 'decisao',
    description: 'Propõe GUARDAR uma DECISÃO do projeto deste terminal (algo que ficou decidido e não deve ser rediscutido: tecnologia escolhida, ' +
      'regra de negócio, o que NÃO fazer). Vira um cartão para a pessoa guardar, editar ou descartar; só se ela guardar, a decisão vai para o DECISOES.md do projeto e passa a ' +
      'entrar no contexto das próximas sessões. Use só para decisões de verdade (no máximo 1 por vez, frase curta), nunca para tarefas. Responde na hora: a decisão ainda NÃO está guardada.',
    inputSchema: {
      type: 'object',
      properties: {
        decisao: { type: 'string', description: 'A decisão, numa frase curta. Ex.: "Usar SQLite em vez de Postgres"' },
        porque: { type: 'string', description: 'O motivo, em 1 ou 2 frases' },
      },
      required: ['decisao', 'porque'],
    },
  },
  {
    name: 'lembrete',
    description: 'Propõe um LEMBRETE com hora. Vira um cartão mostrando a data entendida; só se a pessoa guardar ele é agendado (a Bancada avisa na hora, ' +
      'inclusive se estiver fechada na hora e abrir depois). "quando" em português: "amanhã às 10h", "daqui 2 horas", "sexta 15h", "15/12 às 9h". ' +
      'Use quando a pessoa pedir "me lembra de…". Responde na hora: o lembrete ainda NÃO está agendado.',
    inputSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string', description: 'Do que lembrar, curto. Ex.: "testar o login"' },
        quando: { type: 'string', description: 'Quando, em português. Ex.: "amanhã às 10h"' },
      },
      required: ['texto', 'quando'],
    },
  },
  // v1.0 retomar (fim)
  // v1.0 orq: dividir um pedido grande em partes que rodam em Tarefas isoladas (cartão editável; só o clique cria)
  {
    name: 'dividir',
    description: 'Propõe DIVIDIR um pedido grande em 2 a 5 partes independentes, cada uma numa Tarefa isolada (cópia do projeto em outra branch) com uma IA própria, ' +
      'trabalhando ao mesmo tempo. Abre um cartão onde a pessoa edita, remove partes e escolhe a IA; só se aprovar as tarefas são criadas. Use para pedidos grandes ' +
      'que se separam em pedaços que NÃO mexem nos mesmos arquivos. Não use para pedido pequeno nem para etapas que dependem uma da outra. Dentro de um projeto o ' +
      '"projeto" é opcional (na Conversa Simples é obrigatório). Depois da aprovação, NÃO faça o trabalho das partes: elas rodam em outros terminais. Espera a resposta.',
    inputSchema: {
      type: 'object',
      properties: {
        titulo: { type: 'string', description: 'Nome curto da divisão, ex.: "Tela de treinos"' },
        projeto: { type: 'string', description: 'Nome do projeto (opcional dentro de um projeto; obrigatório na Conversa Simples)' },
        partes: {
          type: 'array', minItems: 2, maxItems: 5,
          description: 'As partes, independentes entre si',
          items: {
            type: 'object',
            properties: {
              titulo: { type: 'string', description: 'Título curto da parte (até 60 caracteres)' },
              instrucao: { type: 'string', description: 'O que esta parte deve fazer, completo o bastante para quem não viu esta conversa (até 2000 caracteres)' },
              arquivos: { type: 'array', maxItems: 8, items: { type: 'string' }, description: 'Arquivos ou pastas prováveis (ajuda a pessoa a ver se as partes se cruzam)' },
            },
            required: ['titulo', 'instrucao'],
          },
        },
      },
      required: ['partes'],
    },
  },
  // v1.0 orq (fim)
];

let seq = 0;
const open = new Map();   // rpc id -> { file, timer }

function out(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
function reply(id, result) { out({ jsonrpc: '2.0', id, result }); }
function fail(id, code, message) { out({ jsonrpc: '2.0', id, error: { code, message } }); }
function text(id, t, isError = false) { reply(id, { content: [{ type: 'text', text: t }], isError }); }

function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// v0.6: o Claude Code desiste de uma ferramenta que fica 30 min sem resposta NEM progresso
// (CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT; o MCP_TOOL_TIMEOUT não cobre isso). Enquanto o cartão espera, avisa a cada 60 s que
// continua vivo — só quando o pedido trouxe progressToken (é o protocolo: sem token, não se manda progresso).
const PROGRESS_MS = Math.max(200, Number(process.env.BANCADA_PROGRESS_MS) || 60 * 1000);   // env só para teste
function progress(token, n) { out({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: n, message: 'esperando a resposta no cartão da Bancada' } }); }

// v0.9 conversa: modo de TESTE (cenários-ouro do agente central). Não fala com a Bancada: anota a chamada num arquivo e
// responde um texto pronto. Só liga com a variável explícita; o app nunca a define.
const TEST_LOG = process.env.BANCADA_MCP_TEST_LOG || '';
const TEST_REPLY = { projetos: 'Projetos da pessoa (2):\n- **Clube de Corrida** · pasta: /tmp/clube-corrida · onde parei: tela de cadastro pronta, falta a de treinos · próximo passo: montar a tela de treinos · em foco\n- **Diário de Viagens** · pasta: /tmp/diario-viagens · na estante',
  resumo: 'Resumo guardado.', github_estado: 'Clube de Corrida: 3 mudanças só neste computador. pode guardar: sim · pode mandar: não',
  levar_para_projeto: 'A pessoa aceitou. Contexto levado e terminal aberto no projeto.', criar_projeto: 'A pessoa aceitou. Projeto criado e terminal aberto nele.',
  github_guardar: 'Versão guardada.', github_mandar: 'Mandado para a nuvem.' };
function testMode(rpcId, kind, args) {
  try { fs.appendFileSync(TEST_LOG, JSON.stringify({ tool: kind, args: args || {} }) + '\n'); } catch {}
  return text(rpcId, TEST_REPLY[kind] || 'Resposta de teste: a pessoa respondeu "sim, a primeira opção".');
}

function ask(rpcId, kind, args, progressToken) {
  if (TEST_LOG) return testMode(rpcId, kind, args);
  if (!ASK_DIR || !/^[A-Za-z0-9_-]{1,80}$/.test(TERM)) return text(rpcId, 'A ponte da Bancada não está configurada neste terminal.', true);
  const body = JSON.stringify({ kind, args: args || {}, term: TERM, project: PROJECT, pid: process.pid, at: Date.now() });
  if (Buffer.byteLength(body) > MAX_ARGS) return text(rpcId, 'Pedido grande demais para o cartão (máx. 64 KB). Encurte os textos.', true);
  const name = `${TERM}.${process.pid}-${++seq}.json`;
  const askFile = path.join(ASK_DIR, 'asks', name);
  const ansFile = path.join(ASK_DIR, 'answers', name);
  try { writeAtomic(askFile, body); } catch (e) { return text(rpcId, `Não consegui falar com a Bancada: ${e.message}`, true); }
  const started = Date.now();
  const entry = { file: askFile, timer: null };
  open.set(rpcId, entry);
  let lastBeat = started; let beats = 0;
  const tick = () => {
    if (!open.has(rpcId)) return;
    if (progressToken != null && !QUICK[kind] && Date.now() - lastBeat >= PROGRESS_MS) { lastBeat = Date.now(); progress(progressToken, ++beats); }
    let a = null;
    try { a = JSON.parse(fs.readFileSync(ansFile, 'utf8')); } catch {}
    if (a) {
      open.delete(rpcId);
      try { fs.unlinkSync(ansFile); } catch {}
      try { fs.unlinkSync(askFile); } catch {}
      return text(rpcId, String(a.text || ''), !a.ok);
    }
    if (QUICK[kind] && Date.now() - started > QUICK[kind]) {
      open.delete(rpcId); try { fs.unlinkSync(askFile); } catch {}
      return text(rpcId, 'A Bancada não respondeu (está aberta?).', true);
    }
    entry.timer = setTimeout(tick, POLL_MS);
  };
  entry.timer = setTimeout(tick, QUICK[kind] ? 60 : POLL_MS);
}

function cancel(rpcId) {
  const e = open.get(rpcId); if (!e) return;
  open.delete(rpcId); clearTimeout(e.timer);
  try { fs.unlinkSync(e.file); } catch {}        // o cartão some da Bancada
}

function handle(msg) {
  if (!msg || msg.jsonrpc !== '2.0') return;
  const { id, method, params } = msg;
  if (method === 'initialize') {
    return reply(id, { protocolVersion: (params && params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'bancada', version: '0.6.0' } });
  }
  if (method === 'notifications/cancelled') return cancel(params && params.requestId);
  if (method && method.startsWith('notifications/')) return;
  if (method === 'ping') return reply(id, {});
  if (method === 'tools/list') return reply(id, { tools: TOOLS });
  if (method === 'tools/call') {
    const name = params && params.name;
    if (!TOOLS.some(t => t.name === name)) return fail(id, -32602, `ferramenta desconhecida: ${name}`);
    const meta = params && params._meta; const tok = meta && (typeof meta.progressToken === 'string' || typeof meta.progressToken === 'number') ? meta.progressToken : null;
    return ask(id, name, params.arguments, tok);
  }
  if (id != null) fail(id, -32601, `método não suportado: ${method}`);
}

function main() {
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  if (buf.length > 4 * MAX_ARGS) { buf = ''; return; }      // linha absurda: descarta (memória limitada)
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch { continue; }
    try { handle(msg); } catch (e) { if (msg && msg.id != null) fail(msg.id, -32603, e.message); }
  }
});
// o Claude fechou: tira os cartões abertos e sai
process.stdin.on('end', () => { for (const k of [...open.keys()]) cancel(k); process.exit(0); });
}

if (require.main === module) main();
module.exports = { TOOLS };
