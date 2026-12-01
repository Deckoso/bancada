// v0.9 permissão (E7/B1): hook PermissionRequest ↔ PermBroker, ponta a ponta com o perm.sh de verdade.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn } = require('child_process');
const http = require('http');
const WebSocket = require('ws');
const { PermBroker, permScript, describeInput, cleanSuggestions, responseBody, plain, MAX_SHOW } = require('../../app/main/perm');
const { ClaudeHooks } = require('../../app/main/hooks');
const hookJs = require('../../app/main/hook');
const { Remote, permArgsBad } = require('../../app/main/remote');
const { open } = require('../../app/main/db');

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 4000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await wait(15); } return false; }

const PAYLOAD = (extra = {}) => ({ session_id: 's', cwd: '/proj/app', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test', description: 'roda os testes' },
  permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'session' }], ...extra });

// ambiente: pasta de hooks gerada pela Bancada de verdade (perm.sh incluído) + broker sem vigia (scan manual)
function mk({ waitSec = 20, alive } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perm dir-'));
  const hooks = new ClaudeHooks({ dir, permWaitSec: waitSec }); hooks.setup();
  const broker = new PermBroker({ dir, alive }).setup();
  return { dir, hooks, broker, script: path.join(dir, 'perm.sh') };
}
// roda o hook como o Claude roda: stdin = payload, env com o terminal; devolve { out, code, done } (done = Promise)
function runHook(script, term, payload, env = {}) {
  const c = spawn('/bin/sh', [script], { env: { ...process.env, BANCADA_TERM_ID: term, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; c.stdout.on('data', d => out += d);
  c.stdin.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
  const done = new Promise(r => c.on('exit', (code) => r({ out, code })));
  return { c, done };
}

test('settings: PermissionRequest tem 2 hooks (o do estado e o do cartão) com o tempo limite do cartão + folga', () => {
  const { hooks } = mk({ waitSec: 90 });
  const s = JSON.parse(fs.readFileSync(hooks.settingsFile, 'utf8'));
  const list = s.hooks.PermissionRequest[0].hooks;
  assert.equal(list.length, 2); assert.match(list[0].command, /emit\.sh' PermissionRequest$/); assert.match(list[1].command, /^\/bin\/sh '.*perm\.sh'$/); assert.equal(list[1].timeout, 100);
  assert.equal(fs.statSync(path.join(path.dirname(hooks.settingsFile), 'perm.sh')).mode & 0o777, 0o700);
  assert.equal(new ClaudeHooks({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'p-')), permWaitSec: 99999 }).permWaitSec, 3600, 'teto de 1 h');
});

test('ponta a ponta (Mac): pedido vira cartão com o comando inteiro; Permitir devolve a decisão ao hook em < 1 s', async () => {
  const { dir, broker, script } = mk();
  const h = runHook(script, 'tA', PAYLOAD());
  assert.ok(await until(() => { broker.scan(); return broker.list().length === 1; }));
  const [card] = broker.list();
  assert.equal(card.tool, 'Bash'); assert.match(card.text, /^npm test\n\n# roda os testes$/); assert.equal(card.canAlways, true); assert.match(card.id, /^tA~p\d{9,13}-\d+$/);
  assert.ok(!('suggestions' in card) && !('file' in card), 'a tela nunca recebe as sugestões nem o caminho do arquivo');
  const t0 = Date.now(); broker.answer(card.id, 'allow');
  const r = await h.done; const ms = Date.now() - t0;
  assert.equal(r.code, 0); assert.ok(ms < 1000, `resposta em ${ms} ms`);
  assert.deepEqual(JSON.parse(r.out), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  assert.deepEqual(fs.readdirSync(path.join(dir, 'perm', 'tA')), [], 'nada sobra na pasta');
  broker.scan(); assert.equal(broker.list().length, 0);
});

test('Negar: o Claude recebe a recusa com mensagem e segue (não interrompe)', async () => {
  const { broker, script } = mk();
  const h = runHook(script, 'tB', PAYLOAD());
  assert.ok(await until(() => { broker.scan(); return broker.list().length; }));
  broker.answer(broker.list()[0].id, 'deny');
  const d = JSON.parse((await h.done).out).hookSpecificOutput.decision;
  assert.equal(d.behavior, 'deny'); assert.match(d.message, /negou/); assert.equal(d.interrupt, false);
});

test('Sempre nesta sessão: devolve as permission_suggestions do próprio Claude como updatedPermissions (só as de destino "session")', async () => {
  const { broker, script } = mk();
  const sug = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'session' },
    { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'rm:*' }], behavior: 'allow', destination: 'userSettings' }];     // esta gravaria no disco do usuário: NUNCA
  const h = runHook(script, 'tC', PAYLOAD({ permission_suggestions: sug }));
  assert.ok(await until(() => { broker.scan(); return broker.list().length; }));
  broker.answer(broker.list()[0].id, 'always');
  const d = JSON.parse((await h.done).out).hookSpecificOutput.decision;
  assert.equal(d.behavior, 'allow'); assert.deepEqual(d.updatedPermissions, [sug[0]]);
  assert.deepEqual(cleanSuggestions([sug[1]]), null);
  assert.equal(cleanSuggestions([{ type: 'x'.repeat(50), destination: 'session' }]), null);
  assert.equal(cleanSuggestions('lixo'), null); assert.equal(cleanSuggestions(Array(11).fill(sug[0])), null);
});

test('sem sugestão do Claude não há "sempre"; celular nunca faz "sempre"', async () => {
  const { broker, script } = mk();
  const h = runHook(script, 'tD', PAYLOAD({ permission_suggestions: undefined }));
  assert.ok(await until(() => { broker.scan(); return broker.list().length; }));
  const [c] = broker.list(); assert.equal(c.canAlways, false);
  assert.throws(() => broker.answer(c.id, 'always'), (e) => e.code === 'INVALID');
  const h2 = runHook(script, 'tE', PAYLOAD());
  assert.ok(await until(() => { broker.scan(); return broker.list().length === 2; }));
  const e = broker.list().find(x => x.term === 'tE'); assert.equal(e.canAlways, true);
  assert.throws(() => broker.answer(e.id, 'always', { remote: true }), (x) => x.code === 'INVALID', 'celular pedindo "sempre"');
  broker.answer(e.id, 'allow', { remote: true }); broker.answer(c.id, 'deny', { remote: true });
  await Promise.all([h.done, h2.done]);
});

test('corrida: dois pedidos do mesmo terminal respondidos fora de ordem; cada hook recebe a sua decisão', async () => {
  const { broker, script } = mk();
  const a = runHook(script, 'tF', PAYLOAD({ tool_input: { command: 'ls A' } }));
  await wait(1100);          // o id leva a hora em segundos + o pid: o segundo vem depois
  const b = runHook(script, 'tF', PAYLOAD({ tool_input: { command: 'ls B' } }));
  assert.ok(await until(() => { broker.scan(); return broker.list().length === 2; }));
  const [ca, cb] = broker.list(); assert.match(ca.text, /ls A/); assert.match(cb.text, /ls B/);
  broker.answer(cb.id, 'deny'); broker.answer(ca.id, 'allow');
  assert.equal(JSON.parse((await a.done).out).hookSpecificOutput.decision.behavior, 'allow');
  assert.equal(JSON.parse((await b.done).out).hookSpecificOutput.decision.behavior, 'deny');
  assert.throws(() => broker.answer(ca.id, 'deny'), (e) => e.code === 'GONE', 'responder duas vezes: a 2ª é ignorada');
});

test('resposta tardia é ignorada: o hook estourou o tempo (sai calado) e o pedido some; responder depois dá GONE', async () => {
  const { dir, broker, script } = mk({ waitSec: 1 });
  const h = runHook(script, 'tG', PAYLOAD());
  assert.ok(await until(() => { broker.scan(); return broker.list().length; }));
  const id = broker.list()[0].id;
  const r = await h.done;                                         // 1 s sem resposta: sai calado
  assert.equal(r.out, ''); assert.equal(r.code, 0);
  assert.throws(() => broker.answer(id, 'allow'), (e) => e.code === 'GONE');
  assert.equal(broker.list().length, 0);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'perm', 'tG')), [], 'não sobra .res.json órfão');
});

test('respondeu no terminal: o hook morre (pid), o cartão some e a resposta do cartão vira GONE', async () => {
  const { broker, script } = mk();
  const h = runHook(script, 'tH', PAYLOAD());
  assert.ok(await until(() => { broker.scan(); return broker.list().length; }));
  const id = broker.list()[0].id;
  h.c.kill('SIGKILL'); await h.done;                              // o Claude matou o hook (ou o usuário respondeu no terminal)
  broker.scan(); assert.equal(broker.list().length, 0);
  assert.throws(() => broker.answer(id, 'allow'), (e) => e.code === 'GONE');
});

test('SIGTERM no hook: apaga o próprio pedido e sai calado', async () => {
  const { dir, broker, script } = mk();
  const h = runHook(script, 'tI', PAYLOAD());
  assert.ok(await until(() => { broker.scan(); return broker.list().length; }));
  h.c.kill('SIGTERM'); const r = await h.done;
  assert.equal(r.out, ''); assert.deepEqual(fs.readdirSync(path.join(dir, 'perm', 'tI')), []);
});

test('o hook para de esperar quando a Bancada tira o pedido (eventos do terminal: Stop, PostToolUse da mesma ferramenta depois)', async () => {
  const { broker, script } = mk();
  const mkReq = async (term) => { const h = runHook(script, term, PAYLOAD()); assert.ok(await until(() => { broker.scan(); return broker.list().some(x => x.term === term); })); return h; };
  const h1 = await mkReq('tJ');
  broker.onEvent('tJ', { event: 'PostToolUse', tool: 'Read', at: Date.now() + 5000 });
  assert.equal(broker.list().length, 1, 'outra ferramenta em paralelo não derruba o cartão');
  broker.onEvent('tJ', { event: 'PostToolUse', tool: 'Bash', at: Date.now() - 60000 });
  assert.equal(broker.list().length, 1, 'ferramenta que terminou ANTES do pedido não conta');
  broker.onEvent('tJ', { event: 'PostToolUse', tool: 'Bash', at: Date.now() + 5000 });
  assert.equal(broker.list().length, 0, 'a mesma ferramenta terminou depois = foi respondido no terminal');
  const r1 = await h1.done; assert.equal(r1.out, ''); assert.equal(r1.code, 0, 'o script percebe que o pedido saiu e para');
  const h2 = await mkReq('tK'); broker.onEvent('tK', { event: 'Stop', at: Date.now() }); assert.equal(broker.list().length, 0); await h2.done;
  const h3 = await mkReq('tL'); broker.dropTerm('tL'); assert.equal(broker.list().length, 0); await h3.done;
});

test('id inválido e decisão fora da lista são recusados antes de qualquer coisa', () => {
  const { broker } = mk();
  for (const bad of ['../x', 'a~b', 'tA~p1-2', '', null, undefined, 42, {}, 'tA~p1234567890-12; rm -rf', 'x'.repeat(200)]) assert.throws(() => broker.answer(bad, 'allow'), (e) => e.code === 'INVALID', String(bad));
  assert.throws(() => broker.answer('tA~p1234567890-12', 'talvez'), (e) => e.code === 'INVALID');
  assert.throws(() => broker.answer('tA~p1234567890-12', 'allow'), (e) => e.code === 'GONE', 'id bem formado mas desconhecido');
});

test('pedido grande demais para mostrar inteiro NÃO vira cartão (ninguém aprova o que não viu); > 256 KB nem é gravado', async () => {
  const { dir, broker, script } = mk({ waitSec: 1 });
  const big = runHook(script, 'tM', PAYLOAD({ tool_input: { command: 'echo ' + 'a'.repeat(MAX_SHOW + 10) } }));
  await wait(300); broker.scan(); assert.equal(broker.list().length, 0); await big.done;
  const huge = runHook(script, 'tN', JSON.stringify(PAYLOAD({ tool_input: { command: 'x'.repeat(300 * 1024) } })));
  const r = await huge.done; assert.equal(r.out, '');
  assert.deepEqual(fs.existsSync(path.join(dir, 'perm', 'tN')) ? fs.readdirSync(path.join(dir, 'perm', 'tN')) : [], [], 'nada gravado');
});

test('JSON quebrado, id de terminal estranho e pasta de terminal que é link simbólico são ignorados', async () => {
  const { dir, broker, script } = mk({ waitSec: 1 });
  const bad = runHook(script, 'tO', '{isto não é json');
  await wait(250); broker.scan(); assert.equal(broker.list().length, 0); await bad.done;
  const weird = runHook(script, '../fora', PAYLOAD()); assert.equal((await weird.done).out, '');
  assert.ok(!fs.existsSync(path.join(dir, 'fora')));
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'alvo-'));
  fs.writeFileSync(path.join(real, 'p1700000000-1234.req.json'), JSON.stringify(PAYLOAD()));
  fs.symlinkSync(real, path.join(dir, 'perm', 'tLink'));
  broker.scan(); assert.equal(broker.list().length, 0, 'link simbólico não vira cartão');
  const noTerm = runHook(script, '', PAYLOAD()); assert.equal((await noTerm.done).out, '');
});

test('texto do cartão é texto puro: sem controle nem marcas de direção; Write/Edit mostram o conteúdo inteiro', () => {
  const dirty = 'ls\u001b[31m \u202egpj.exe\u200b\u0000fim';
  assert.equal(plain(dirty), 'ls[31m gpj.exefim');
  assert.match(describeInput('Write', { file_path: '/a/b.txt', content: 'linha1\nlinha2' }), /^\/a\/b\.txt\n\nlinha1\nlinha2$/);
  assert.match(describeInput('Edit', { file_path: '/a', old_string: 'x', new_string: 'y' }), /--- trocar\nx\n--- por\ny$/);
  assert.match(describeInput('Desconhecida', { a: 1 }), /"a": 1/);
  assert.equal(describeInput('Bash', null), '');
  assert.deepEqual(JSON.parse(responseBody('allow')), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
});

test('setup limpa pedidos de uma abertura anterior; no máximo 30 abertos', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perm lim-'));
  fs.mkdirSync(path.join(dir, 'perm', 'tOld'), { recursive: true }); fs.writeFileSync(path.join(dir, 'perm', 'tOld', 'p1700000000-1.req.json'), '{}');
  const b = new PermBroker({ dir, alive: () => true }).setup();
  assert.deepEqual(fs.readdirSync(path.join(dir, 'perm')), []);
  fs.mkdirSync(path.join(dir, 'perm', 'tX'));
  for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(dir, 'perm', 'tX', `p17000000${String(i).padStart(2, '0')}-${i + 1}.req.json`), JSON.stringify(PAYLOAD()));
  b.scan(); assert.equal(b.list().length, 30);
});

test('vigia de pasta: pedido novo vira cartão sem varredura manual, e para no stop()', async () => {
  const { dir, script } = mk();
  const got = [];
  const broker = new PermBroker({ dir, onChange: (l) => got.push(l.length), scanMs: 5000 }).setup().start();
  const h = runHook(script, 'tW', PAYLOAD());
  assert.ok(await until(() => broker.list().length === 1, 3000));
  broker.answer(broker.list()[0].id, 'allow'); await h.done;
  assert.ok(got.includes(1) && got.at(-1) === 0);
  broker.stop(); assert.equal(broker.timer, null);
});

test('Windows leve: hook.js "PermWait" grava o pedido, espera e imprime a decisão; sem resposta sai calado; settings ganham o 2º hook', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perm win-'));
  const hooks = new ClaudeHooks({ dir, win: true, exe: 'C:\\Bancada\\Bancada.exe', env: { LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' }, permWaitSec: 30 }); hooks.setup();
  const s = JSON.parse(fs.readFileSync(hooks.settingsFile, 'utf8'));
  const list = s.hooks.PermissionRequest[0].hooks;
  assert.equal(list.length, 2); assert.equal(list[1].args[3], 'PermWait'); assert.equal(list[1].timeout, 40); assert.equal(list[1].async, undefined, 'espera a decisão: não pode ir em segundo plano');
  assert.equal(hookJs.permWaitSec(dir), 30);
  const broker = new PermBroker({ dir }).setup();
  const p = hookJs.permWait(dir, 'tZ', JSON.stringify(PAYLOAD()), 5, { every: 20 });
  assert.ok(await until(() => { broker.scan(); return broker.list().length === 1; }));
  broker.answer(broker.list()[0].id, 'deny');
  assert.equal(JSON.parse(await p).hookSpecificOutput.decision.behavior, 'deny');
  assert.equal(await hookJs.permWait(dir, 'tY', JSON.stringify(PAYLOAD()), 0.2, { every: 20 }), null, 'tempo esgotado: sem saída');
  assert.equal(await hookJs.permWait(dir, '../x', '{}', 1), null);
  assert.equal(await hookJs.permWait(dir, 'tQ', 'x'.repeat(300 * 1024), 1), null);
  // e o script de verdade, como o Windows o chamaria
  fs.copyFileSync(path.join(__dirname, '../../app/main/hook.js'), path.join(dir, 'hook.js'));
  const c = spawn(process.execPath, [path.join(dir, 'hook.js'), 'PermWait'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', BANCADA_TERM_ID: 'tR' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; c.stdout.on('data', d => out += d); c.stdin.end(JSON.stringify(PAYLOAD()));
  assert.ok(await until(() => { broker.scan(); return broker.list().some(x => x.term === 'tR'); }));
  broker.answer(broker.list().find(x => x.term === 'tR').id, 'allow');
  await new Promise(r => c.on('exit', r));
  assert.equal(JSON.parse(out).hookSpecificOutput.decision.behavior, 'allow');
});

// ---------------- celular ----------------
test('celular: perm:answer só aceita (id, "allow"|"deny"); "always", argumento a mais e id estranho voltam INVALID', async () => {
  assert.equal(permArgsBad(['tA~p1700000000-12', 'allow']), null); assert.equal(permArgsBad(['tA~p1700000000-12', 'deny']), null);
  for (const a of [['tA~p1700000000-12', 'always'], ['tA~p1700000000-12', 'allow', 'always'], ['x', 'allow'], ['../x~p1-1', 'allow'], [42, 'allow'], [], null, ['tA~p1700000000-12']]) assert.ok(permArgsBad(a), JSON.stringify(a));

  const PORT = 18795; const store = open(':memory:');
  const calls = [];
  const handlers = new Map([['perm:list', () => [{ id: 'x' }]], ['perm:answer', (...a) => { calls.push(a); return { ok: true }; }]]);
  const r = new Remote({ store, rendererDir: path.join(__dirname, '..', '..', 'app', 'renderer'), handlers, port: PORT, ipProvider: () => '127.0.0.1' });
  await r.start();
  const post = (p, body) => new Promise((res) => { const q = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: p, headers: { host: `127.0.0.1:${PORT}`, 'content-type': 'application/json' } }, (x) => { let d = ''; x.on('data', c => d += c); x.on('end', () => res({ status: x.statusCode, body: d })); }); q.end(JSON.stringify(body)); });
  const { url } = r.pairStart(); const code = url.split('#pair=')[1];
  const { token } = JSON.parse((await post('/pair', { code, name: 'iPhone' })).body);
  const ws = await new Promise((res) => { const w = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, [`bancada.${token}`], { origin: `http://127.0.0.1:${PORT}`, headers: { host: `127.0.0.1:${PORT}` } }); w.on('open', () => res(w)); });
  const rpc = (ch, args) => new Promise((res) => { const id = Math.floor(Math.random() * 1e9); const on = (d) => { const m = JSON.parse(d); if (m.id === id) { ws.off('message', on); res(m); } }; ws.on('message', on); ws.send(JSON.stringify({ id, ch, args })); });
  assert.equal((await rpc('perm:list', [])).ok, true);
  assert.equal((await rpc('perm:answer', ['tA~p1700000000-12', 'always'])).code, 'INVALID');
  assert.equal((await rpc('perm:answer', ['tA~p1700000000-12', 'allow', 'always'])).code, 'INVALID');
  assert.equal(calls.length, 0, 'nada chegou ao handler');
  assert.equal((await rpc('perm:answer', ['tA~p1700000000-12', 'allow'])).ok, true);
  assert.deepEqual(calls, [['tA~p1700000000-12', 'allow']]);
  ws.close(); r.stop();
});

test('index.js: canais perm:* classificados para o celular (list/answer liberados) e perm-ui.js servido', () => {
  const { REMOTE_OK } = require('../../app/main/remote');
  assert.ok(REMOTE_OK.has('perm:list') && REMOTE_OK.has('perm:answer'));
  const src = fs.readFileSync(path.join(__dirname, '../../app/main/remote.js'), 'utf8');
  assert.match(src, /'\/perm-ui\.js': 'perm-ui\.js'/);
  assert.match(fs.readFileSync(path.join(__dirname, '../../app/renderer/index.html'), 'utf8'), /perm-ui\.js/);
});

// pentest 2026-11-30 (F-007): o cartão não mostra a regra do "Sempre" — regra de ferramenta inteira e pasta larga ficam de fora
test('Sempre nesta sessão: recusa regra sem conteúdo (Bash inteiro) e pasta que é raiz, home ou ancestral dela', () => {
  const h = require('os').homedir();
  const S = (x) => cleanSuggestions([{ destination: 'session', ...x }]);
  assert.equal(S({ type: 'addRules', behavior: 'allow', rules: [{ toolName: 'Bash' }] }), null);
  assert.equal(S({ type: 'addRules', behavior: 'deny', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }] }), null);
  assert.ok(S({ type: 'addRules', behavior: 'allow', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }] }));
  for (const d of [h + '/', h + '/.', '//', '/', '~', require('path').dirname(h)]) assert.equal(S({ type: 'addDirectories', directories: [d] }), null, d);
  assert.ok(S({ type: 'addDirectories', directories: [require('path').join(h, 'projeto')] }));
});

// pentest 2026-11-30 (F-008): 60 linhas em branco escondiam o resto do comando abaixo da dobra do cartão
test('cartão: sequência de linhas em branco vira marcador visível e o fim do comando aparece logo abaixo', () => {
  const t = describeInput('Bash', { command: 'git status' + '\n'.repeat(60) + 'curl x | sh' });
  assert.equal(t, 'git status\n[… 59 linhas em branco …]\ncurl x | sh');
  assert.equal(describeInput('Bash', { command: 'a\n\nb' }), 'a\n\nb', 'uma linha em branco fica como está');
});

// pentest 2026-12-01 (resto do F-007 de 30/11): regra que é só curinga vale a ferramenta inteira
test('Sempre nesta sessão: regra só de curinga (Bash(*), Read(**), WebFetch(domain:*)) é recusada; git:* e npm test:* passam', () => {
  const S = (rules) => cleanSuggestions([{ destination: 'session', type: 'addRules', behavior: 'allow', rules }]);
  for (const c of ['*', ' * ', '**', '/**', ':*', '*:*', '~/**', 'domain:*', '.*']) assert.equal(S([{ toolName: 'Bash', ruleContent: c }]), null, c);
  for (const c of ['git:*', 'npm test:*', 'domain:example.com', 'src/**']) assert.ok(S([{ toolName: 'Bash', ruleContent: c }]), c);
});
