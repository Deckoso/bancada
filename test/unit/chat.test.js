'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn } = require('child_process');
const { open, CHAT_PROJECT } = require('../../app/main/db');
const { Chats, encodeCwd, firstUserText, defaultRoots } = require('../../app/main/chat');
const { ChatMemory } = require('../../app/main/chat-memory');
const { ChatBrief } = require('../../app/main/chat-brief');
const { AskBroker } = require('../../app/main/asks');

function mk(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat dir-'));
  const store = open(path.join(dir, 'b.db'));
  const docs = path.join(dir, 'Documents'); fs.mkdirSync(docs);
  const claudeRoot = path.join(dir, 'claude-projects'); fs.mkdirSync(claudeRoot);
  const dataDir = path.join(dir, 'data');
  const memory = new ChatMemory({ dir: path.join(dataDir, 'resumos') });
  const brief = new ChatBrief({ file: path.join(dataDir, 'PROJETOS.md'), listProjects: () => store.listProjects() });
  let n = 0; const events = []; const closed = []; const asked = [];
  const ghubCalls = [];
  const ghub = { estado: async () => ({ ok: true, label: '3 mudanças só neste computador', changed: 3, canGuardar: true }),
    guardar: async (id, msg) => { ghubCalls.push(['guardar', id, msg]); return { ok: true, message: 'Versão guardada neste computador.' }; },
    mandar: async (id) => { ghubCalls.push(['mandar', id]); return { ok: true, message: 'Mandado para a nuvem.' }; } };
  const o = { store, dataDir, docsDir: docs, claudeRoot, memory, brief, ghub, newId: () => 'tchat' + (++n),
    closeTerminal: (id) => { closed.push(id); store.removeTerminal(id); }, askTerminal: (id, t) => { asked.push([id, t]); return opts.canAsk !== false; },
    notify: (e, p) => events.push([e, p]), summaryWaitMs: 400, summaryPollMs: 20, getLevel: () => opts.level || 'intermediario',
    roots: (level) => defaultRoots({ level, docs, kvRoot: null, projectsDir: null }), scaffold: opts.scaffold };
  if (!o.scaffold) delete o.scaffold;
  const chats = new Chats(o).setup();
  return { dir, store, docs, claudeRoot, dataDir, memory, chats, events, closed, asked, ghubCalls };
}
// simula a abertura do Claude: grava o cwd/sessão e o .jsonl da sessão onde o Claude guardaria
function launch(c, id, { cwd = '/Users/teste/motor' } = {}) {
  const chat = c.store.getChat(id);
  c.chats.noteLaunch(id, { cwd, sessionId: chat.session_id });
  const dir = path.join(c.claudeRoot, encodeCwd(cwd)); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${chat.session_id}.jsonl`);
  fs.writeFileSync(f, JSON.stringify({ type: 'user', message: { role: 'user', content: 'quero um site para minha loja de flores' } }) + '\n');
  return f;
}
const exists = (f) => fs.existsSync(f);

test('criar conversa: terminal do projeto de sistema, sessão presa, lista e marcas', () => {
  const c = mk();
  const r = c.chats.create({ engine: 'claude' });
  assert.equal(r.terminal.project_id, CHAT_PROJECT); assert.equal(r.terminal.startup, 'bancada:claude');
  assert.match(r.chat.id, /^tchat/); assert.equal(c.store.getTerminal(r.chat.id).session_id, c.store.getChat(r.chat.id).session_id);
  assert.match(c.store.getChat(r.chat.id).session_id, /^[0-9a-f-]{36}$/);
  assert.equal(c.chats.list().length, 1);
  assert.ok(exists(c.chats.agentFile()) && exists(path.join(c.dataDir, 'PROJETOS.md')) && exists(path.join(c.dataDir, 'resumos', 'INDICE.md')));
  // pasta fixa com o agente (sem motor)
  const claudeMd = fs.readFileSync(path.join(c.chats.folder, 'CLAUDE.md'), 'utf8');
  assert.match(claudeMd, /guia da Bancada/); assert.equal(claudeMd, fs.readFileSync(path.join(c.chats.folder, 'AGENTS.md'), 'utf8'));
  assert.throws(() => c.chats.create({ engine: 'nada' }), /desconhecida/);
});

test('nível entra no texto do agente (iniciante × intermediário) e CLAUDE.md alterado pela pessoa não é sobrescrito', () => {
  const a = mk({ level: 'iniciante' }); a.chats.prepareOpen();
  const t = fs.readFileSync(a.chats.agentFile(), 'utf8');
  assert.match(t, /Nível desta pessoa: \*\*iniciante\*\*/); assert.match(t, /sem jargão/); assert.match(t, /📷/); assert.doesNotMatch(t, /\{\{/);
  assert.ok(t.includes(a.dataDir), 'caminhos absolutos dos dados');
  const b = mk({ level: 'intermediario' }); b.chats.prepareOpen();
  const t2 = fs.readFileSync(b.chats.agentFile(), 'utf8');
  assert.match(t2, /intermediário/); assert.match(t2, /direto e curto/); assert.doesNotMatch(t2, /sem jargão/);
  fs.writeFileSync(path.join(b.chats.folder, 'CLAUDE.md'), 'meu texto'); b.chats.prepareOpen();
  assert.equal(fs.readFileSync(path.join(b.chats.folder, 'CLAUDE.md'), 'utf8'), 'meu texto');
});

test('título automático: do resumo, senão da 1ª mensagem do .jsonl, senão a data', () => {
  const c = mk();
  const a = c.chats.create({}).chat; launch(c, a.id);
  assert.equal(c.chats.list()[0].title, 'quero um site para minha loja de');
  const b = c.chats.create({}).chat;
  assert.match(c.chats.list().find(x => x.id === b.id).title, /^Conversa de \d\d\/\d\d\/\d{4}$/);
  c.chats.toolResumo({ texto: 'Receita de bolo\nfarinha', vinculo: 'avulso', pertinencia: 'baixa' }, b.id);
  assert.equal(c.chats.list().find(x => x.id === b.id).title, 'Receita de bolo');
  assert.equal(firstUserText('{"type":"user","message":{"content":"<system-reminder>x</system-reminder>"}}\n{"type":"user","message":{"content":[{"type":"text","text":"oi tudo bem"}]}}'), 'oi tudo bem');
});

test('rotação: a 4ª conversa tira a mais antiga — resumo existe, apaga SÓ o .jsonl dela, fecha o terminal, tira da lista', async () => {
  const c = mk();
  const ids = []; const files = [];
  for (let i = 0; i < 3; i++) { const r = c.chats.create({}); ids.push(r.chat.id); files.push(launch(c, r.chat.id, { cwd: `/Users/teste/motor${i % 2}` })); c.store.updateChat(r.chat.id, { last_at: 1000 + i }); }
  c.memory.save({ chatId: ids[0], texto: 'Assunto antigo', vinculo: 'avulso', pertinencia: 'media' });
  // um arquivo qualquer de outra sessão na mesma pasta: nunca é tocado
  const alheio = path.join(path.dirname(files[0]), 'outra-sessao.jsonl'); fs.writeFileSync(alheio, 'x');
  const nova = c.chats.create({}).chat;
  assert.deepEqual(await c.chats.lastRotation, [ids[0]]);
  assert.equal(exists(files[0]), false, 'sessão da mais antiga apagada');
  assert.ok(exists(files[1]) && exists(files[2]) && exists(alheio), 'nada mais foi tocado');
  assert.deepEqual(c.closed, [ids[0]]); assert.equal(c.store.getChat(ids[0]), null);
  assert.deepEqual(c.chats.list().map(x => x.id).sort(), [ids[1], ids[2], nova.id].sort());
  assert.ok(c.memory.has(ids[0]), 'o resumo continua no backup');
});

test('rotação: sem resumo, pede ao próprio terminal e espera; chegando, apaga', async () => {
  const c = mk();
  const ids = [];
  for (let i = 0; i < 3; i++) { const r = c.chats.create({}); ids.push(r.chat.id); launch(c, r.chat.id); c.store.updateChat(r.chat.id, { last_at: 1000 + i }); }
  const f0 = c.chats.sessionFile(c.store.getChat(ids[0]));
  assert.ok(f0);
  const orig = c.chats.askTerminal;
  c.chats.askTerminal = (id, t) => { assert.equal(id, ids[0]); assert.match(t, /mcp__bancada__resumo/); setTimeout(() => c.chats.toolResumo({ texto: 'Resumo tardio', vinculo: 'avulso', pertinencia: 'baixa' }, id), 100); return true; };
  const nova = c.chats.create({}).chat;
  assert.deepEqual(await c.chats.lastRotation, [ids[0]]);
  assert.equal(exists(f0), false); assert.ok(c.memory.has(ids[0]));
  c.chats.askTerminal = orig;
});

test('rotação: resumo não vem em 60 s (aqui 0,4 s) → NÃO apaga, avisa e a conversa continua na lista', async () => {
  const c = mk({ canAsk: true });
  const ids = []; const files = [];
  for (let i = 0; i < 3; i++) { const r = c.chats.create({}); ids.push(r.chat.id); files.push(launch(c, r.chat.id)); c.store.updateChat(r.chat.id, { last_at: 1000 + i }); }
  const nova = c.chats.create({}).chat;
  assert.deepEqual(await c.chats.lastRotation, []);
  assert.ok(exists(files[0]), 'sessão intacta'); assert.ok(c.store.getChat(ids[0])); assert.equal(c.closed.length, 0);
  const warn = c.events.find(e => e[0] === 'chats:warn'); assert.ok(warn); assert.match(warn[1].message, /Não consegui guardar o resumo/);
  assert.equal(c.chats.list().length, 4, 'continua visível');
  // terminal que não está no Claude: nem tenta esperar
  const d = mk({ canAsk: false }); const i2 = [];
  for (let i = 0; i < 4; i++) { const r = d.chats.create({}); i2.push(r.chat.id); launch(d, r.chat.id); d.store.updateChat(r.chat.id, { last_at: 1000 + i }); }
  const t0 = Date.now(); await d.chats.lastRotation; assert.ok(Date.now() - t0 < 300); assert.equal(d.store.listChats().length, 4);
});

test('apagar sessão: caminho fora da pasta do Claude é recusado (link simbólico, id estranho, cwd forjado)', () => {
  const c = mk();
  const r = c.chats.create({}).chat; const cwd = '/Users/teste/motor';
  const f = launch(c, r.id, { cwd });
  const chat = () => c.store.getChat(r.id);
  assert.equal(c.chats.deleteSession(chat()), true, 'o caso normal apaga'); assert.equal(exists(f), false);
  // 1) o arquivo da sessão é um link simbólico para fora
  const outside = path.join(c.dir, 'fora.jsonl'); fs.writeFileSync(outside, 'segredo');
  fs.symlinkSync(outside, f);
  assert.equal(c.chats.deleteSession(chat()), false); assert.ok(exists(outside), 'o alvo do link não foi apagado');
  fs.unlinkSync(f);
  // 2) a pasta codificada é um link para fora da pasta do Claude
  const dirLink = path.join(c.claudeRoot, encodeCwd(cwd)); fs.rmSync(dirLink, { recursive: true });
  const evil = path.join(c.dir, 'evil'); fs.mkdirSync(evil); fs.writeFileSync(path.join(evil, `${chat().session_id}.jsonl`), 'x');
  fs.symlinkSync(evil, dirLink);
  assert.equal(c.chats.deleteSession(chat()), false); assert.ok(exists(path.join(evil, `${chat().session_id}.jsonl`)));
  // 3) session_id com cara de caminho
  c.store.updateChat(r.id, { session_id: '../../fora' });
  assert.equal(c.chats.sessionFile(chat()), null); assert.equal(c.chats.deleteSession(chat()), false);
  assert.equal(exists(outside), true);
});

test('apagar sessão: sessão alheia é recusada (arquivo mais velho que a conversa; sessão repartida; sem cwd; Codex)', () => {
  const c = mk();
  const a = c.chats.create({}).chat; const fa = launch(c, a.id);
  // arquivo antigo (anterior à conversa) com o mesmo id: não é nosso
  const old = new Date(Date.now() - 86400000 * 10); fs.utimesSync(fa, old, old);
  assert.equal(c.chats.deleteSession(c.store.getChat(a.id)), false); assert.ok(exists(fa));
  const now = new Date(); fs.utimesSync(fa, now, now);
  // outra conversa guarda a mesma sessão: não apaga
  const b = c.chats.create({}).chat; c.store.updateChat(b.id, { session_id: c.store.getChat(a.id).session_id });
  assert.equal(c.chats.deleteSession(c.store.getChat(a.id)), false); assert.ok(exists(fa));
  c.store.deleteChat(b.id);
  // sem cwd registrado (nunca abriu): nada a apagar
  const d = c.chats.create({}).chat; assert.equal(c.chats.deleteSession(c.store.getChat(d.id)), false);
  // Codex: nunca mexe em arquivo de sessão
  const cx = c.chats.create({ engine: 'codex' }).chat; c.store.updateChat(cx.id, { cwd: '/x', session_id: '11111111-1111-1111-1111-111111111111' });
  assert.equal(c.chats.sessionFile(c.store.getChat(cx.id)), null);
  assert.equal(c.chats.deleteSession(c.store.getChat(a.id)), true, 'o dono legítimo ainda apaga');
});

test('rotação: Codex e Google só saem da lista (sem resumo, sem arquivo apagado)', async () => {
  const c = mk();
  const ids = [];
  for (let i = 0; i < 3; i++) { const r = c.chats.create({ engine: i ? 'claude' : 'codex' }); ids.push(r.chat.id); if (i) launch(c, r.chat.id); c.store.updateChat(r.chat.id, { last_at: 1000 + i }); }
  c.memory.save({ chatId: ids[1], texto: 'a', pertinencia: 'baixa' }); c.memory.save({ chatId: ids[2], texto: 'b', pertinencia: 'baixa' });
  const nova = c.chats.create({}).chat;
  assert.deepEqual(await c.chats.lastRotation, [ids[0]]); assert.equal(c.asked.length, 0);
});

test('resumo: só vale dentro de uma conversa; atualiza o mesmo; teto tira o ponteiro da conversa que perdeu o resumo', () => {
  const c = mk();
  const a = c.chats.create({}).chat;
  assert.equal(c.chats.toolResumo({ texto: 'oi', vinculo: 'avulso', pertinencia: 'baixa' }, a.id).ok, true);
  c.chats.toolResumo({ texto: 'oi de novo', vinculo: 'avulso', pertinencia: 'baixa' }, a.id);
  assert.equal(c.memory.all().length, 1);
  assert.equal(c.chats.toolResumo({ texto: '  ', vinculo: 'x' }, a.id).ok, false);
});

// ---------- ferramentas MCP de ponta a ponta (servidor de verdade) ----------
function server(broker, termId, projectId) {
  const cfg = JSON.parse(fs.readFileSync(broker.configFor(termId, projectId), 'utf8')).mcpServers.bancada;
  const proc = spawn(cfg.command, cfg.args, { env: { ...process.env, ...cfg.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = ''; const waiting = new Map(); let n = 0;
  proc.stdout.on('data', (ch) => { buf += ch; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } } });
  const rpc = (method, params) => new Promise((res) => { const id = ++n; waiting.set(id, res); proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  return { proc, rpc, call: (name, args) => rpc('tools/call', { name, arguments: args }).then(r => r.result.content[0].text) };
}
const until = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 30)); } throw new Error('tempo esgotado'); };

function mkBroker(opts = {}) {
  const c = mk(opts);
  const proj = c.store.createProject({ name: 'Loja Aurora', paths: [fs.mkdtempSync(path.join(os.tmpdir(), 'proj dir-'))], status: 'focus' });
  const broker = new AskBroker({ dir: path.join(c.dir, 'ask'), store: c.store, chat: c.chats, onChange: () => {}, paste: () => true }).setup();
  broker.start();
  const chat = c.chats.create({}).chat;
  const s = server(broker, chat.id, CHAT_PROJECT);
  return { ...c, proj, broker, chat, s, stop: () => { s.proc.kill(); broker.stop(); } };
}

test('MCP: projetos e resumo respondem sem cartão; terminal que não é conversa é recusado', async () => {
  const k = mkBroker();
  try {
    assert.match(await k.s.call('projetos', {}), /Loja Aurora/);
    assert.match(await k.s.call('resumo', { texto: 'Flores\nsite', vinculo: 'Loja Aurora', pertinencia: 'alta', assuntos: ['site'] }), /Resumo guardado/);
    assert.equal(k.memory.get(k.chat.id).vinculo, 'Loja Aurora');
    assert.equal(k.broker.list().length, 0, 'nenhum cartão');
    // um terminal comum (projeto) não pode usar as ferramentas da conversa
    k.store.saveTerminal({ id: 'tcomum', project_id: k.proj.id, name: 'claude', startup: 'bancada:claude' });
    const s2 = server(k.broker, 'tcomum', k.proj.id);
    try { assert.match(await s2.call('resumo', { texto: 'x', vinculo: 'avulso', pertinencia: 'baixa' }), /só funciona dentro de uma Conversa Simples/);
      assert.match(await s2.call('criar_projeto', { nome_sugerido: 'x', pacote: {} }), /só funciona dentro de uma Conversa Simples/); } finally { s2.proc.kill(); }
    assert.equal(k.memory.has('tcomum'), false);
  } finally { k.stop(); }
});

test('MCP: criar_projeto abre CARTÃO e nada é criado até o clique; recusar não cria; confirmar cria, registra e tira o resumo do backup', async () => {
  const k = mkBroker({ level: 'iniciante' });
  try {
    await k.s.call('resumo', { texto: 'Loja de flores\nideia de site', vinculo: 'avulso', pertinencia: 'alta' });
    const call = k.s.call('criar_projeto', { nome_sugerido: 'Site da Loja', pacote: { objetivo: 'Vender flores', perguntas_abertas: ['qual domínio?'] } });
    const card = await until(() => k.broker.list().find(a => a.kind === 'acao'));
    assert.equal(card.acao, 'criar'); assert.equal(card.args.nome_sugerido, 'Site da Loja'); assert.equal(card.args._raizes, undefined, 'caminhos não vão para a tela');
    assert.deepEqual(card.args.raizes.map(r => r.label), ['Documentos/Bancada']);
    assert.equal(fs.existsSync(path.join(k.docs, 'Bancada', 'site-da-loja')), false, 'nada criado sem clique');
    assert.equal(k.store.listProjects().filter(p => !p.system).length, 1);
    // recusar
    await k.broker.answer(card.id, { acao: 'recusar' });
    assert.match(await call, /não aceitou/);
    assert.equal(fs.existsSync(path.join(k.docs, 'Bancada', 'site-da-loja')), false);
    // de novo, agora confirmando com outro nome e uma raiz fora das opções (recusada)
    const call2 = k.s.call('criar_projeto', { nome_sugerido: 'Site da Loja', pacote: { objetivo: 'Vender flores' } });
    const card2 = await until(() => k.broker.list().find(a => a.kind === 'acao'));
    const bad = await k.broker.answer(card2.id, { acao: 'confirmar', nome: 'x', raiz: 7 });
    assert.match(bad.text, /não é uma das opções/);
    const call3 = k.s.call('criar_projeto', { nome_sugerido: 'Site da Loja', pacote: { objetivo: 'Vender flores' } });
    await call2;
    const card3 = await until(() => k.broker.list().find(a => a.kind === 'acao'));
    // nome inválido: o cartão continua aberto para corrigir
    await assert.rejects(() => k.broker.answer(card3.id, { acao: 'confirmar', nome: '../..', raiz: 0 }), /nome/i);
    assert.ok(k.broker.list().find(a => a.id === card3.id), 'cartão segue aberto');
    const r = await k.broker.answer(card3.id, { acao: 'confirmar', nome: 'Loja de Flores', raiz: 0 }, { remote: true });
    assert.match(await call3, /criei o projeto "Loja de Flores"/);
    assert.equal(r.ok, true);
    const dir = path.join(k.docs, 'Bancada', 'loja-de-flores');
    assert.ok(fs.existsSync(path.join(dir, 'docs', 'CONTEXTO.md')));
    assert.match(fs.readFileSync(path.join(dir, 'docs', 'CONTEXTO.md'), 'utf8'), /Resumo da conversa[\s\S]*ideia de site/, 'o resumo foi para o CONTEXTO.md');
    assert.equal(k.memory.has(k.chat.id), false, 'saiu do backup');
    const p = k.store.listProjects().find(x => x.name === 'Loja de Flores');
    assert.ok(p && p.paths[0] === fs.realpathSync(dir));
    assert.equal(k.store.getChat(k.chat.id).levada_para, 'Loja de Flores');
    assert.ok(k.events.find(e => e[0] === 'chat:open' && e[1].projectId === p.id), 'terminal novo pedido para o projeto');
    const ev = k.events.find(e => e[0] === 'chat:open'); const term = k.store.getTerminal(ev[1].termId);
    assert.equal(term.project_id, p.id); assert.match(k.chats.takeContext(term.id), /docs\/CONTEXTO\.md/);
    assert.equal(k.chats.takeContext(term.id), null, 'contexto de abertura usado uma vez');
  } finally { k.stop(); }
});

test('MCP: levar_para_projeto só grava com o clique, dentro de docs/ do projeto, sem sobrescrever', async () => {
  const k = mkBroker();
  try {
    const dest = k.proj.paths[0];
    const call = k.s.call('levar_para_projeto', { projeto: 'loja aurora', pacote: { objetivo: 'Página de contato', proximo_passo: 'montar form' } });
    const card = await until(() => k.broker.list().find(a => a.kind === 'acao'));
    assert.equal(card.acao, 'levar'); assert.equal(card.args.projeto.nome, 'Loja Aurora');
    assert.equal(fs.existsSync(path.join(dest, 'docs')), false, 'nada gravado antes do clique');
    await k.broker.answer(card.id, { acao: 'confirmar' });
    assert.match(await call, /contexto foi para Loja Aurora/);
    const f = fs.readdirSync(path.join(dest, 'docs')); assert.equal(f.length, 1); assert.match(f[0], /^CONTEXTO-\d{4}-\d{2}-\d{2}-1\.md$/);
    assert.match(fs.readFileSync(path.join(dest, 'docs', f[0]), 'utf8'), /Página de contato/);
    // segunda vez no mesmo dia: -2, nunca sobrescreve
    const call2 = k.s.call('levar_para_projeto', { projeto: 'Loja Aurora', pacote: { objetivo: 'outro' } });
    const card2 = await until(() => k.broker.list().find(a => a.kind === 'acao'));
    await k.broker.answer(card2.id, { acao: 'confirmar' }); await call2;
    assert.equal(fs.readdirSync(path.join(dest, 'docs')).length, 2);
    assert.equal(k.store.getChat(k.chat.id).levada_para, 'Loja Aurora');
    // projeto que não existe: erro para a IA, sem cartão
    assert.match(await k.s.call('levar_para_projeto', { projeto: 'Nada Disso', pacote: {} }), /Não achei esse projeto/);
    assert.equal(k.broker.list().length, 0);
  } finally { k.stop(); }
});

test('MCP: levar não escreve em docs/ que aponta para fora do projeto', async () => {
  const k = mkBroker();
  try {
    const dest = k.proj.paths[0]; const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fora-'));
    fs.symlinkSync(out, path.join(dest, 'docs'));
    const call = k.s.call('levar_para_projeto', { projeto: 'Loja Aurora', pacote: { objetivo: 'x' } });
    const card = await until(() => k.broker.list().find(a => a.kind === 'acao'));
    await k.broker.answer(card.id, { acao: 'confirmar' });
    assert.match(await call, /aponta para fora/); assert.deepEqual(fs.readdirSync(out), []);
  } finally { k.stop(); }
});

test('MCP: GitHub — estado sem cartão; guardar e mandar com cartão; o celular NÃO confirma git (LOCAL_ONLY) mas o computador sim', async () => {
  const k = mkBroker();
  try {
    assert.match(await k.s.call('github_estado', { projeto: 'Loja Aurora' }), /3 mudanças só neste computador/);
    const call = k.s.call('github_guardar', { projeto: 'Loja Aurora', mensagem: 'primeira versão' });
    const card = await until(() => k.broker.list().find(a => a.acao === 'guardar'));
    assert.equal(card.args.mensagem, 'primeira versão'); assert.equal(k.ghubCalls.length, 0, 'nada guardado sem clique');
    await assert.rejects(() => k.broker.answer(card.id, { acao: 'confirmar' }, { remote: true }), /só se confirma no computador/);
    assert.equal(k.ghubCalls.length, 0); assert.ok(k.broker.list().find(a => a.id === card.id), 'cartão segue aberto');
    await k.broker.answer(card.id, { acao: 'confirmar', mensagem: 'versão editada' }, { remote: false });
    assert.match(await call, /Guardar versão: feito/); assert.deepEqual(k.ghubCalls[0], ['guardar', k.proj.id, 'versão editada']);
    const c2 = k.s.call('github_mandar', { projeto: 'Loja Aurora' });
    const card2 = await until(() => k.broker.list().find(a => a.acao === 'mandar'));
    await assert.rejects(() => k.broker.answer(card2.id, { acao: 'confirmar' }), /computador/, 'o padrão do canal comum é remoto');
    await k.broker.answer(card2.id, { acao: 'confirmar' }, { remote: false });
    assert.match(await c2, /Mandar para a nuvem: feito/); assert.deepEqual(k.ghubCalls[1], ['mandar', k.proj.id]);
  } finally { k.stop(); }
});

test('MCP: resposta tardia, id inválido e clique duplo não repetem a ação', async () => {
  const k = mkBroker();
  try {
    const call = k.s.call('levar_para_projeto', { projeto: 'Loja Aurora', pacote: { objetivo: 'x' } });
    const card = await until(() => k.broker.list().find(a => a.kind === 'acao'));
    assert.throws(() => k.broker.answer('nao-existe.1-1.json', { acao: 'confirmar' }), (e) => e.code === 'GONE');
    const [r1, r2] = await Promise.allSettled([k.broker.answer(card.id, { acao: 'confirmar' }), k.broker.answer(card.id, { acao: 'confirmar' })]);
    assert.equal([r1, r2].filter(r => r.status === 'fulfilled').length, 1, 'só um clique vale');
    await call;
    assert.equal(fs.readdirSync(path.join(k.proj.paths[0], 'docs')).length, 1);
    assert.throws(() => k.broker.answer(card.id, { acao: 'confirmar' }), (e) => e.code === 'GONE', 'resposta tardia');
    assert.equal(k.broker.dismiss(card.id), false);
  } finally { k.stop(); }
});

test('MCP: Claude cancela o pedido enquanto o cartão é montado → o cartão não aparece', async () => {
  const k = mkBroker();
  try {
    const askDir = path.join(k.broker.dir, 'asks');
    const name = `${k.chat.id}.${process.pid}-99.json`;
    fs.writeFileSync(path.join(askDir, name), JSON.stringify({ kind: 'criar_projeto', args: { nome_sugerido: 'x', pacote: {} }, term: k.chat.id, project: CHAT_PROJECT, pid: process.pid, at: Date.now() }));
    fs.unlinkSync(path.join(askDir, name));
    k.broker.scan(); await new Promise(r => setTimeout(r, 100)); k.broker.scan();
    assert.equal(k.broker.list().length, 0);
  } finally { k.stop(); }
});
