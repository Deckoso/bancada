'use strict';
// v1.0 cel (E9): "Pedir tarefa" do celular — validação estrita, Enter só no intermediário, terminal certo, página remota com os canais.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const WebSocket = require('ws');
const { open } = require('../../app/main/db');
const { Remote, isTailnetIp, REMOTE_OK, BLOCKED } = require('../../app/main/remote');
const { validateTask, createPedirTarefa, MAX_TASK } = require('../../app/main/cel');

test('validateTask: tamanho, controles e vazio', () => {
  assert.equal(validateTask('  arruma o botão  '), 'arruma o botão');
  for (const bad of ['', '   ', null, 42, {}, 'a'.repeat(MAX_TASK + 1), 'linha1\nlinha2', 'a\rb', 'a\x1b[201~b', 'a\tb', 'a\x00b', 'a\x7fb', 'a b', 'a‮b', 'a\x9bb']) {
    assert.throws(() => validateTask(bad), (e) => e.code === 'INVALID', JSON.stringify(bad));
  }
  assert.equal(validateTask('a'.repeat(MAX_TASK)).length, MAX_TASK);
  assert.equal(validateTask('ação — é ñ 😀 "aspas" $(rm -rf)').length > 0, true, 'texto comum e emoji passam (vai como colagem, nunca como comando)');
});

function fixture({ level = 'iniciante', live = [], chatLive = false, mainAi } = {}) {
  const store = open(':memory:');
  const p = store.createProject({ name: 'Proj' });
  const pasted = []; const written = []; const started = [];
  const livePtys = live.map(id => ({ id }));
  const ptys = { list: () => livePtys, paste: (i, t) => { pasted.push([i, t]); return true; }, write: (i, d) => { written.push([i, d]); return true; }, lastOutput: () => 1 };
  let t = 0;
  const fn = createPedirTarefa({
    store, ptys, level: () => level, newId: () => 'tnew' + (++t), mainAi,
    chatTerminals: () => (chatLive ? [{ id: 'tchat', project_id: 'chat' }] : []),
    createChat: () => { const row = { id: 'tchatnovo', project_id: 'chat', name: 'claude' }; livePtys.push({ id: row.id }); return row; },
    startPty: async (row) => { started.push(row.id); livePtys.push({ id: row.id }); },
    sleep: async () => {}, now: (() => { let n = 0; return () => (n += 2000); })(),
  });
  return { store, p, fn, pasted, written, started, livePtys };
}

test('iniciante: cola sem Enter, mesmo pedindo enter:true', async () => {
  const f = fixture({ level: 'iniciante' });
  f.store.saveTerminal({ id: 'tp1', project_id: f.p.id, name: 'claude', cwd: null, startup: 'bancada:claude' });
  f.livePtys.push({ id: 'tp1' });
  const r = await f.fn({ text: 'faz X', projectId: f.p.id, enter: true });
  assert.deepEqual(f.pasted, [['tp1', 'faz X']]); assert.deepEqual(f.written, []); assert.equal(r.enter, false); assert.equal(r.created, false);
});

test('nível ainda não escolhido (null) também não manda Enter', async () => {
  const f = fixture({ level: null });
  f.store.saveTerminal({ id: 'tp1', project_id: f.p.id, name: 'claude', cwd: null, startup: 'bancada:claude' }); f.livePtys.push({ id: 'tp1' });
  await f.fn({ text: 'x', projectId: f.p.id, enter: true });
  assert.deepEqual(f.written, []);
});

test('intermediário: Enter só quando pedido', async () => {
  const f = fixture({ level: 'intermediario' });
  f.store.saveTerminal({ id: 'tp1', project_id: f.p.id, name: 'claude', cwd: null, startup: 'bancada:claude' }); f.livePtys.push({ id: 'tp1' });
  await f.fn({ text: 'a', projectId: f.p.id });
  assert.deepEqual(f.written, [], 'sem enter:true não manda');
  await f.fn({ text: 'b', projectId: f.p.id, enter: 'true' });
  assert.deepEqual(f.written, [], 'só o booleano true vale');
  const r = await f.fn({ text: 'c', projectId: f.p.id, enter: true });
  assert.deepEqual(f.written, [['tp1', '\r']]); assert.equal(r.enter, true);
});

test('sem terminal aberto no projeto: abre um (Claude, sem pular permissões) e cola depois', async () => {
  const f = fixture();
  const r = await f.fn({ text: 'nova tarefa', projectId: f.p.id });
  assert.equal(r.created, true); assert.deepEqual(f.started, [r.termId]);
  const row = f.store.getTerminal(r.termId);
  assert.equal(row.startup, 'bancada:claude'); assert.equal(row.skip_perms, 0);
  assert.deepEqual(f.pasted, [[r.termId, 'nova tarefa']]);
});

test('1.0.5: sem terminal aberto, abre com a IA principal (Codex/Google)', async () => {
  for (const [ai, tok] of [['codex', 'bancada:codex'], ['google', 'bancada:agy']]) {
    const f = fixture({ mainAi: () => ai });
    const r = await f.fn({ text: 'x', projectId: f.p.id });
    const row = f.store.getTerminal(r.termId);
    assert.equal(row.startup, tok); assert.equal(row.name, ai); assert.equal(row.skip_perms, 0);
  }
});

test('terminal de login e terminal fora do ar nunca são o alvo', async () => {
  const f = fixture();
  f.store.saveTerminal({ id: 'ai-login-claude', project_id: f.p.id, name: 'login', cwd: null, startup: null }); f.livePtys.push({ id: 'ai-login-claude' });
  f.store.saveTerminal({ id: 'tmorto', project_id: f.p.id, name: 'claude', cwd: null, startup: 'bancada:claude' });   // sem pty vivo
  const r = await f.fn({ text: 'x', projectId: f.p.id });
  assert.equal(r.created, true); assert.ok(!['ai-login-claude', 'tmorto'].includes(r.termId));
});

test('"A Conversa Simples decide": usa a conversa aberta, ou cria uma', async () => {
  const a = fixture({ chatLive: true }); a.livePtys.push({ id: 'tchat' });
  assert.equal((await a.fn({ text: 'x', projectId: null })).termId, 'tchat');
  const b = fixture();
  const r = await b.fn({ text: 'x' + '', projectId: 'chat' });
  assert.equal(r.termId, 'tchatnovo'); assert.equal(r.created, true);
});

test('argumentos inválidos: projeto estranho, projeto inexistente, formato errado, campos a mais ignorados', async () => {
  const f = fixture();
  await assert.rejects(f.fn({ text: 'x', projectId: '../etc' }), { code: 'INVALID' });
  await assert.rejects(f.fn({ text: 'x', projectId: 'nao-existe' }), { code: 'INVALID' });
  await assert.rejects(f.fn('x'), { code: 'INVALID' });
  await assert.rejects(f.fn({ text: 'x' }, 'extra'), { code: 'INVALID' });
  await assert.rejects(f.fn({ text: 'a\nb' }), { code: 'INVALID' });
  assert.deepEqual(f.pasted, []);
});

test('não colou (pty sumiu): erro claro, sem Enter', async () => {
  const f = fixture({ level: 'intermediario' });
  f.store.saveTerminal({ id: 'tp1', project_id: f.p.id, name: 'claude', cwd: null, startup: 'bancada:claude' }); f.livePtys.push({ id: 'tp1' });
  const g = createPedirTarefa({ store: f.store, ptys: { list: () => [{ id: 'tp1' }], paste: () => false, write: () => { throw new Error('não podia'); }, lastOutput: () => 0 }, level: () => 'intermediario', newId: () => 'x', chatTerminals: () => [], createChat: () => null, startPty: async () => {} });
  await assert.rejects(g({ text: 'x', projectId: f.p.id, enter: true }), { code: 'INVALID' });
});

test('isTailnetIp: só 100.64.0.0/10', () => {
  for (const ip of ['100.64.0.1', '100.100.1.2', '100.127.255.254']) assert.equal(isTailnetIp(ip), true, ip);
  for (const ip of ['100.63.0.1', '100.128.0.1', '192.168.0.2', '10.0.0.1', '127.0.0.1', '', null, '100.64.0', '100.64.0.999', 'a.b.c.d']) assert.equal(isTailnetIp(ip), false, String(ip));
});

test('canal cel:pedirTarefa é do celular (REMOTE_OK), não bloqueado', () => {
  assert.ok(REMOTE_OK.has('cel:pedirTarefa')); assert.ok(!BLOCKED.has('cel:pedirTarefa'));
});

// ---- página remota de verdade (HTTP + WebSocket) ----
const PORT = 18890;
const RENDERER = path.join(__dirname, '..', '..', 'app', 'renderer');
const get = (p) => new Promise((resolve) => http.get({ host: '127.0.0.1', port: PORT, path: p, headers: { host: `127.0.0.1:${PORT}` } }, (res) => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ status: res.statusCode, body: d })); }));

test('página remota: carrega cel-ui.js antes do app.js, serve o script, e o canal passa pelo WebSocket com a validação', async () => {
  const store = open(':memory:');
  const calls = [];
  const handlers = new Map([['cel:pedirTarefa', (...a) => { calls.push(a); return createPedirTarefaStub(a); }]]);
  function createPedirTarefaStub(a) { validateTask(a[0] && a[0].text); return { ok: 1 }; }
  const r = new Remote({ store, rendererDir: RENDERER, handlers, port: PORT, ipProvider: () => '127.0.0.1' });
  const st = await r.start();
  try {
    assert.equal(st.viaTailscale, false, '127.0.0.1 não é Tailscale');
    const page = await get('/');
    assert.equal(page.status, 200);
    assert.ok(page.body.indexOf('cel-ui.js') > 0 && page.body.indexOf('cel-ui.js') < page.body.indexOf('src="app.js"'), 'cel-ui.js entra antes do app.js');
    const js = await get('/cel-ui.js'); assert.equal(js.status, 200); assert.match(js.body, /Pedir tarefa/);
    for (const f of ['/mobile.css', '/asks-ui.js', '/perm-ui.js', '/retomar-ui.js', '/remote-bridge.js', '/app.js']) assert.equal((await get(f)).status, 200, f);
    const bridge = (await get('/remote-bridge.js')).body; assert.match(bridge, /cel:pedirTarefa/);

    const { url } = r.pairStart();
    const pr = await new Promise((resolve) => { const q = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/pair', headers: { host: `127.0.0.1:${PORT}`, 'content-type': 'application/json' } }, (res) => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(JSON.parse(d))); }); q.end(JSON.stringify({ code: url.split('#pair=')[1], name: 't' })); });
    const ws = await new Promise((resolve) => { const w = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, [`bancada.${pr.token}`], { origin: `http://127.0.0.1:${PORT}`, headers: { host: `127.0.0.1:${PORT}` } }); w.on('open', () => resolve(w)); });
    const rpc = (ch, args) => new Promise((resolve) => { const id = Math.floor(Math.random() * 1e9); const on = (d) => { const m = JSON.parse(d); if (m.id === id) { ws.off('message', on); resolve(m); } }; ws.on('message', on); ws.send(JSON.stringify({ id, ch, args })); });
    assert.equal((await rpc('cel:pedirTarefa', [{ text: 'ok' }])).ok, true);
    const bad = await rpc('cel:pedirTarefa', [{ text: 'a\nb' }]);
    assert.equal(bad.ok, false); assert.equal(bad.code, 'INVALID');
    ws.close();
  } finally { r.stop(); }
});
