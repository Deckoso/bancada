'use strict';
// IA local (BP-2026-12-04-001): ajustes, cliente do servidor, "ocupado", instalação com hash fixo, montagem do terminal, guarda
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { LocalAI, validateConfig, privateHost, getJson, PI } = require('../../app/main/localai');

function memStore() { const kv = new Map(); return { kvGet: (k, d) => (kv.has(k) ? kv.get(k) : d), kvSet: (k, v) => kv.set(k, v) }; }
function fakeTunnel() { return { users: new Set(), configured: null, configure(c) { this.configured = c; }, async acquire(w) { this.users.add(w); return 45678; }, release(w) { this.users.delete(w); } }; }
function server(routes) {
  return new Promise((resolve) => {
    const hits = [];
    const s = http.createServer((req, res) => { hits.push(req.url); const r = routes[req.url]; if (!r) { res.statusCode = 404; return res.end('nao'); } r(req, res); });
    s.listen(0, '127.0.0.1', () => resolve({ s, hits, base: `http://127.0.0.1:${s.address().port}` }));
  });
}
const json = (o) => (req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };

test('ajustes: túnel com apelido do ssh, endereço direto só em rede privada, limites', () => {
  assert.deepEqual(validateConfig({ host: 'meu-servidor' }).remotePort, 8080);
  assert.throws(() => validateConfig({ host: '-oProxyCommand=x' }), /servidor inválido/);
  assert.throws(() => validateConfig({ mode: 'direct', url: 'http://8.8.8.8:8080' }), /rede local/);
  assert.equal(validateConfig({ mode: 'direct', url: 'http://192.168.0.50:8080' }).url, 'http://192.168.0.50:8080');
  assert.equal(validateConfig({ mode: 'direct', url: 'https://ia.exemplo.com' }).url, 'https://ia.exemplo.com');
  assert.throws(() => validateConfig({ mode: 'direct', url: 'http://u:s@10.0.0.2:8080' }), /usuário/);
  assert.throws(() => validateConfig({ mode: 'direct', url: 'http://10.0.0.2:8080/v1' }), /sem caminho/);
  assert.throws(() => validateConfig({ maxTurns: 500 }), /passos/);
  assert.throws(() => validateConfig({ model: 'a b' }), /modelo/);
  for (const h of ['10.1.2.3', '172.20.0.1', '192.168.1.1', 'srv.local', 'maquina.tail1234.ts.net', 'localhost']) assert.equal(privateHost(h), true, h);
  for (const h of ['172.32.0.1', '8.8.8.8', 'exemplo.com', '100.100.1.1']) assert.equal(privateHost(h), false, h);
});

test('cliente HTTP: não segue redirecionamento, corta resposta gigante, 404 vira null', async () => {
  const { s, base } = await server({ '/r': (q, r) => { r.statusCode = 302; r.setHeader('location', 'http://exemplo.com/'); r.end(); }, '/big': (q, r) => r.end('x'.repeat(2 * 1024 * 1024)), '/ok': json({ a: 1 }), '/txt': (q, r) => r.end('<html>') });
  try {
    await assert.rejects(getJson(base, '/r'), /redirecion/);
    await assert.rejects(getJson(base, '/big'), /grande demais/);
    assert.deepEqual((await getJson(base, '/ok')).json, { a: 1 });
    assert.equal((await getJson(base, '/nada')).json, null);
    await assert.rejects(getJson(base, '/txt'), /JSON/);
  } finally { s.close(); }
});

test('ocupado: só consulta /slots de modelo JÁ carregado (consultar um descarregado o carregaria)', async () => {
  const st = { running: [] };
  const { s, hits, base } = await server({ '/running': (q, r) => json(st)(q, r), '/upstream/qwen3.6-35b/slots': json([{ id: 0, is_processing: true }]) });
  try {
    const ai = new LocalAI({ store: memStore(), tunnel: fakeTunnel(), dataDir: os.tmpdir() });
    assert.deepEqual(await ai.busy(base, 'qwen3.6-35b'), { busy: false, loaded: [] });
    assert.equal(hits.filter(h => h.includes('slots')).length, 0);
    st.running = [{ model: 'qwen3.6-35b', state: 'ready' }];
    assert.equal((await ai.busy(base, 'qwen3.6-35b')).busy, true);
  } finally { s.close(); }
});

test('instalação: hash diferente é recusado e nada fica instalado', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-localai-'));
  const ai = new LocalAI({ store: memStore(), tunnel: fakeTunnel(), dataDir, downloadImpl: async (url, file) => { fs.writeFileSync(file, 'isca'); return 'hash-errado'; } });
  await assert.rejects(ai.install(), e => e.code === 'HASH');
  assert.equal(ai.piStatus().installed, false);
  assert.deepEqual(fs.readdirSync(dataDir), [], 'sem sobra de download nem pasta parcial');
  assert.match(PI.url, /^https:\/\/registry\.npmjs\.org\//);
});

test('terminal: avisa sem instalar/configurar; monta pi com --no-context-files, guarda, iniciante sem bash, túnel contado', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-localai-'));
  const store = memStore(); const tunnel = fakeTunnel();
  const ai = new LocalAI({ store, tunnel, dataDir, execPath: '/Apps/Bancada', getJsonImpl: async (b, p) => (p === '/v1/models' ? { status: 200, json: { data: [{ id: 'qwen3.6-35b' }, { id: 'x y' }] } } : { status: 404 }) });
  const project = { name: 'Meu projeto', paths: [fs.mkdtempSync(path.join(os.tmpdir(), 'proj-'))] };
  let r = await ai.launch({ terminal: { id: 't1' }, project });
  assert.match(r.warning, /não está instalada/);
  fs.mkdirSync(path.join(ai.piDir(), 'package', 'dist', 'bundle'), { recursive: true }); fs.writeFileSync(ai.piCli(), '');
  fs.mkdirSync(path.join(ai.piDir(), 'package', 'node_modules', 'jiti'), { recursive: true }); fs.writeFileSync(path.join(ai.piDir(), 'package', 'node_modules', 'jiti', 'package.json'), '{}');
  r = await ai.launch({ terminal: { id: 't1' }, project });
  assert.match(r.warning, /Configure o servidor/);
  ai.setConfig({ host: 'meu-servidor', maxTurns: 12 });
  r = await ai.launch({ terminal: { id: 't1' }, project, level: 'iniciante', eventsDir: '/tmp/ev', win: false });
  assert.equal(r.warning, undefined);
  assert.equal(r.model, 'qwen3.6-35b');
  assert.match(r.exec, /^ELECTRON_RUN_AS_NODE=1 '\/Apps\/Bancada' /);
  assert.match(r.exec, /--offline --no-approve --provider bancada-local --model 'qwen3\.6-35b' --no-context-files --append-system-prompt /);
  assert.match(r.exec, /--tools read,edit,write -e /);
  assert.equal(r.env.BANCADA_PI_MAX_TURNS, '12'); assert.equal(r.env.BANCADA_PI_ROOT, project.paths[0]);
  assert.ok(tunnel.users.has('t1'), 'terminal segura o túnel'); ai.done('t1'); assert.equal(tunnel.users.size, 0);
  const models = JSON.parse(fs.readFileSync(path.join(dataDir, 'pi', 'models.json'), 'utf8'));
  const prov = models.providers['bancada-local'];
  assert.equal(prov.baseUrl, 'http://127.0.0.1:45678/v1');
  assert.deepEqual(prov.models.map(m => m.id), ['qwen3.6-35b'], 'nome de modelo estranho do servidor não entra');
  for (const f of ['pi-guarda.js', 'checkpoint.js', 'git-safe.js', 'platform.js']) assert.ok(fs.existsSync(path.join(dataDir, 'guarda', f)), f);
  r = await ai.launch({ terminal: { id: 't2' }, project, level: 'intermediario', win: false });
  assert.match(r.exec, /--tools read,edit,write,bash /);
});

test('guarda: bloqueia gravar fora do projeto, limite de passos para, estados vão para a Bancada', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guarda-')));
  const ev = fs.mkdtempSync(path.join(os.tmpdir(), 'guarda-ev-'));
  Object.assign(process.env, { BANCADA_PI_ROOT: root, BANCADA_PI_MAX_TURNS: '2', BANCADA_EVENTS_DIR: ev, BANCADA_TERM_ID: 'term_1' });
  delete require.cache[require.resolve('../../app/main/pi-guarda')];
  const guarda = require('../../app/main/pi-guarda');
  const handlers = {}; const notes = []; let aborted = 0;
  guarda({ on: (n, f) => { handlers[n] = f; } });
  const ctx = { ui: { notify: (m) => notes.push(m) }, abort: () => { aborted++; } };
  fs.symlinkSync(os.tmpdir(), path.join(root, 'atalho'));
  assert.equal(guarda.inside('a/b.txt'), true);
  assert.equal(guarda.inside(path.join(root, 'x.txt')), true);
  assert.equal(guarda.inside('../fora.txt'), false);
  assert.equal(guarda.inside('atalho/fora.txt'), false, 'link para fora não vale');
  // revisão de segurança 07/12: formatos que o pi expande, link no último pedaço, .git e .pi
  for (const bad of ['~/.zshrc', '@/etc/x', 'file:///tmp/x', '//servidor/share/x', 'a\u00A0b.txt', '.git/hooks/post-checkout', '.GIT/config', '.pi/extensions/x.ts', 'sub/.pi/settings.json']) assert.equal(guarda.inside(bad), false, bad);
  fs.symlinkSync(path.join(os.tmpdir(), 'alvo-fora-' + Date.now()), path.join(root, 'quebrado'));
  fs.writeFileSync(path.join(os.tmpdir(), 'alvo-existente.txt'), 'x'); fs.symlinkSync(path.join(os.tmpdir(), 'alvo-existente.txt'), path.join(root, 'link-arquivo'));
  assert.equal(guarda.inside('quebrado'), false, 'link quebrado');
  assert.equal(guarda.inside('link-arquivo'), false, 'link no último pedaço para fora');
  assert.equal(guarda.inside('.gitignore'), true);
  const blocked = await handlers.tool_call({ toolName: 'write', input: { path: '../fora.txt' } });
  assert.equal(blocked.block, true); assert.match(blocked.reason, /dentro da pasta do projeto/);
  assert.equal((await handlers.tool_call({ toolName: 'edit', input: { path: '~/.zshrc' } })).block, true);
  assert.equal(await handlers.tool_call({ toolName: 'write', input: { path: 'ok.txt' } }), undefined);
  await handlers.before_agent_start({ messageType: 'user' }, ctx);
  assert.ok(notes.some(n => /não tem git/.test(n)), 'pasta sem git avisa');
  for (let i = 0; i < 3; i++) await handlers.turn_start({}, ctx);
  assert.equal(aborted, 1);
  await handlers.agent_settled({}, ctx);
  const lines = fs.readFileSync(path.join(ev, 'term_1.log'), 'utf8').trim().split('\n').map(l => l.split(' ')[0]);
  assert.deepEqual(lines, ['PreToolUse', 'PreToolUse', 'PreToolUse', 'UserPromptSubmit', 'Stop', 'Stop']);
});
