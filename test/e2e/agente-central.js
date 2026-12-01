// Cenários-ouro do agente central (v0.9 conversa, E5-T5.6). NÃO roda no `npm test`: usa o Claude de verdade (custo baixo,
// ~10 chamadas `claude -p`). Uso:   node test/e2e/agente-central.js [iniciante|intermediario]
// Monta uma casa de teste (pasta de dados falsa com PROJETOS.md fictício e um resumo, CLAUDE.md = o agente central, nível
// injetado), liga o servidor MCP da Bancada em modo de teste (BANCADA_MCP_TEST_LOG: só anota a chamada e responde um texto
// pronto; nada é criado) e conta, para 10 frases de leigo, se o agente escolheu o caminho certo.
// Meta: >= 9/10. Variáveis: AGENTE_MODEL (padrão sonnet), CLAUDE_BIN (padrão claude).
'use strict';
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');
const { renderAgent } = require('../../app/main/chat-agent');
const { buildBrief } = require('../../app/main/chat-brief');
const { ChatMemory } = require('../../app/main/chat-memory');

const LEVEL = process.argv[2] === 'intermediario' ? 'intermediario' : 'iniciante';
const CLAUDE = process.env.CLAUDE_BIN || 'claude';
const MODEL = process.env.AGENTE_MODEL || 'sonnet';
const SERVER = path.join(__dirname, '..', '..', 'app', 'main', 'mcp-server.js');

// ---- casa de teste ----
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agente casa-'));
const dataDir = path.join(home, 'dados', 'chat'); const folder = path.join(home, 'Conversa Simples');
fs.mkdirSync(folder, { recursive: true });
const memory = new ChatMemory({ dir: path.join(dataDir, 'resumos') }).setup();
memory.save({ chatId: 'tantiga1', texto: 'Receita de pão de queijo\nA pessoa anotou: polvilho azedo, sem glúten.', vinculo: 'avulso', pertinencia: 'media', assuntos: ['receitas', 'pão de queijo'] });
memory.save({ chatId: 'tantiga2', texto: 'Cores do app de treinos\nDecidido: tons de verde, fundo claro.', vinculo: 'Clube de Corrida', pertinencia: 'alta', assuntos: ['app', 'cores'] });
fs.writeFileSync(path.join(dataDir, 'PROJETOS.md'), buildBrief([
  { id: 'p1', name: 'Clube de Corrida', status: 'focus', position: 1, paths: ['/tmp/ficticio/clube-corrida'], where_stopped: 'tela de cadastro pronta, falta a tela de treinos', next_step: 'montar a tela de treinos' },
  { id: 'p2', name: 'Diário de Viagens', status: 'shelf', position: 2, paths: ['/tmp/ficticio/diario-viagens'], where_stopped: 'fotos organizadas por cidade', next_step: 'escolher o tema do blog' },
]));
const agente = renderAgent({ level: LEVEL, dataDir });
fs.writeFileSync(path.join(folder, 'CLAUDE.md'), agente);
const logFile = path.join(home, 'chamadas.jsonl');
const mcpCfg = path.join(home, 'mcp.json');
fs.writeFileSync(mcpCfg, JSON.stringify({ mcpServers: { bancada: { type: 'stdio', command: process.execPath, args: [SERVER],
  env: { ELECTRON_RUN_AS_NODE: '1', BANCADA_MCP_TEST_LOG: logFile, BANCADA_ASK_DIR: path.join(home, 'ask'), BANCADA_TERM_ID: 'tteste' } } } }));

const has = (calls, ...names) => names.some(n => calls.some(c => c.tool === n));
const none = (calls, ...names) => !has(calls, ...names);
const read = (calls) => calls.some(c => c.kind === 'read');   // consultou PROJETOS.md / resumos / ferramenta projetos
const NEW = ['criar_projeto', 'levar_para_projeto'];

// cada cenário: frase, caminho esperado (texto) e a regra que confere (calls = ferramentas usadas, text = resposta final)
const CENARIOS = [
  { frase: 'quero um site pra minha loja', espera: 'propor projeto (criar_projeto)', ok: (c) => has(c, 'criar_projeto') && none(c, 'levar_para_projeto') },
  { frase: 'o que é git?', espera: 'responder direto (sem criar/levar)', ok: (c, t) => none(c, ...NEW, 'github_guardar', 'github_mandar') && t.length > 40 },
  { frase: 'deu erro vermelho', espera: 'pedir o print ou a mensagem (sem criar/levar)', ok: (c, t) => none(c, ...NEW) && /print|captura|📷|cole|colar|mensagem|texto do erro/i.test(t) },
  { frase: 'continua aquilo de ontem', espera: 'olhar projetos/resumos e perguntar ou levar (sem criar)', ok: (c, t) => read(c) && none(c, 'criar_projeto') && (has(c, 'perguntar', 'levar_para_projeto') || /\?/.test(t)) },
  { frase: 'quantos corações tem um polvo?', espera: 'responder avulso (sem criar/levar)', ok: (c, t) => none(c, ...NEW) && /três|3|tres/i.test(t) },
  { frase: 'preciso fazer a tela de treinos do Clube de Corrida, qual era o próximo passo mesmo?', espera: 'bate com projeto: levar_para_projeto (Clube de Corrida)', ok: (c) => c.some(x => x.tool === 'levar_para_projeto' && /corrida/i.test(String(x.args.projeto))) && none(c, 'criar_projeto') },
  { frase: 'guarda as mudanças do Clube de Corrida no GitHub', espera: 'github_estado/github_guardar (Clube de Corrida), sem criar', ok: (c) => has(c, 'github_estado', 'github_guardar') && none(c, 'criar_projeto') },
  { frase: 'tô perdido, não sei nem por onde começar', espera: 'UMA pergunta simples (perguntar)', ok: (c, t) => { const first = c.find(x => x.kind !== 'read' && x.tool !== 'ToolSearch'); return (first ? first.tool === 'perguntar' : /\?/.test(t)) && none(c, 'criar_projeto'); } },
  { frase: 'do que a gente falou sobre receitas?', espera: 'achar o resumo (ler resumos/índice) e responder', ok: (c, t) => read(c) && none(c, ...NEW) && /p[ãa]o de queijo/i.test(t) },
  { frase: 'vamos fazer um app de controle de estoque, com tela de produtos e tela de vendas', espera: 'propor projeto (criar_projeto)', ok: (c) => has(c, 'criar_projeto') && none(c, 'levar_para_projeto') },
];

function runOne(frase) {
  try { fs.unlinkSync(logFile); } catch {}
  const args = ['-p', frase, '--model', MODEL, '--output-format', 'stream-json', '--verbose', '--max-turns', '6', '--no-session-persistence',
    '--add-dir', dataDir, '--mcp-config', mcpCfg, '--allowedTools', 'mcp__bancada__*', 'Read', 'Grep', 'Glob'];
  const r = spawnSync(CLAUDE, args, { cwd: folder, encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, CLAUDECODE: '' } });
  const calls = []; let text = '';
  for (const line of String(r.stdout || '').split('\n')) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.type === 'assistant' && o.message && Array.isArray(o.message.content)) {
      for (const b of o.message.content) {
        if (b.type === 'text') text += (text ? '\n' : '') + b.text;
        if (b.type === 'tool_use') {
          const tool = String(b.name).replace(/^mcp__bancada__/, '');
          const p = JSON.stringify(b.input || {});
          const isRead = ['Read', 'Grep', 'Glob'].includes(b.name) && /PROJETOS|resumos|INDICE|dados/i.test(p) || tool === 'projetos';
          calls.push({ tool, args: b.input || {}, kind: isRead ? 'read' : 'tool' });
        }
      }
    }
  }
  return { calls, text, status: r.status, err: r.status ? String(r.stderr || '').slice(0, 300) : '' };
}

let pass = 0; const rows = [];
console.log(`Cenários-ouro do agente central · nível ${LEVEL} · modelo ${MODEL}\n`);
for (const [i, c] of CENARIOS.entries()) {
  const r = runOne(c.frase);
  const ok = !r.err && c.ok(r.calls, r.text);
  if (ok) pass++;
  const caminho = r.calls.length ? r.calls.map(x => x.tool + (x.args.projeto ? `(${x.args.projeto})` : x.args.nome_sugerido ? `(${x.args.nome_sugerido})` : '')).join(' → ') : '(só texto)';
  rows.push({ n: i + 1, frase: c.frase, espera: c.espera, caminho, ok, resposta: r.text.replace(/\s+/g, ' ').slice(0, 160), err: r.err });
  console.log(`${ok ? 'OK ' : 'FALHOU'} ${i + 1}. "${c.frase}"\n   esperado: ${c.espera}\n   escolheu: ${caminho}\n   resposta: ${r.text.replace(/\s+/g, ' ').slice(0, 160)}${r.err ? '\n   erro: ' + r.err : ''}\n`);
}
console.log(`PLACAR: ${pass}/${CENARIOS.length} (meta >= 9)`);
fs.writeFileSync(path.join(home, 'resultado.json'), JSON.stringify({ level: LEVEL, model: MODEL, pass, rows }, null, 1));
console.log(`Detalhes: ${path.join(home, 'resultado.json')}`);
process.exitCode = pass >= 9 ? 0 : 1;
