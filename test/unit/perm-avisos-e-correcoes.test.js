'use strict';
// v1.0 perm (T3.5 + T3.6): aviso que não deixa perder pedido esperando, e as correções baratas do pentest de 30/11.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
const { PendingAlert, REPEAT_MS } = require('../../app/main/pending-alert');
const { frameOk } = require('../../app/main/ipc-guard');
const { Remote, isLoginTerm, settingsArgsBad, REMOTE_SETTINGS, REMOTE_OK } = require('../../app/main/remote');
const { open, CHAT_PROJECT } = require('../../app/main/db');
const gitview = require('../../app/main/gitview');
const v = require('../../app/main/validate');
const { Chats, defaultRoots } = require('../../app/main/chat');
const { ChatMemory } = require('../../app/main/chat-memory');
const { ChatBrief } = require('../../app/main/chat-brief');

// ---------------- T3.5 ----------------
function mkAlert(o = {}) {
  const st = { n: 0, focused: false, focus: false, sound: false }; Object.assign(st, o);
  const dockCalls = []; const notes = []; const timers = []; const flash = []; const overlay = [];
  const dock = o.noDock ? null : { setBadge: (t) => dockCalls.push(['badge', t]), bounce: (k) => { dockCalls.push(['bounce', k]); return 7; }, cancelBounce: (id) => dockCalls.push(['cancel', id]) };
  const win = { isDestroyed: () => false, flashFrame: (b) => flash.push(b), setOverlayIcon: (img, d) => overlay.push([img, d]) };
  const a = new PendingAlert({ count: () => st.n, dock, win: () => win, isWin: !!o.isWin, focused: () => st.focused, focusMode: () => st.focus, sound: () => st.sound,
    notify: (x) => notes.push(x), badgeImage: async (n) => 'img' + n,
    setIntervalFn: (fn, ms) => { const t = { fn, ms, off: false, unref() {} }; timers.push(t); return t; }, clearIntervalFn: (t) => { t.off = true; } });
  return { st, a, dockCalls, notes, timers, flash, overlay };
}

test('aviso (Mac): selo com a contagem, pulo ao chegar pedido NOVO, e some tudo quando não há mais nada', () => {
  const m = mkAlert();
  m.st.n = 1; m.a.update();
  assert.deepEqual(m.dockCalls, [['badge', '1'], ['bounce', 'critical']]);
  m.st.n = 3; m.a.update();
  assert.deepEqual(m.dockCalls.slice(2), [['badge', '3'], ['cancel', 7], ['bounce', 'critical']], 'pedido novo: pula de novo');
  m.st.n = 2; m.a.update();
  assert.deepEqual(m.dockCalls.slice(5), [['badge', '2']], 'um a menos: só atualiza o selo');
  m.st.n = 0; m.a.update();
  assert.deepEqual(m.dockCalls.slice(6), [['badge', ''], ['cancel', 7]]);
  assert.equal(m.notes.length, 0, 'a notificação do sistema não se repete sozinha na chegada (o aviso normal já existe)');
});

test('aviso: repete a cada 2 min com UM temporizador só, que existe apenas enquanto há pedido; som é opcional', () => {
  const m = mkAlert();
  assert.equal(REPEAT_MS, 120000);
  m.st.n = 2; m.a.update(); m.st.n = 3; m.a.update(); m.st.n = 1; m.a.update();
  assert.equal(m.timers.length, 1, 'um temporizador, não um por pedido'); assert.equal(m.timers[0].ms, 120000);
  m.timers[0].fn();
  assert.equal(m.notes.length, 1); assert.equal(m.notes[0].silent, true); assert.match(m.notes[0].body, /Um pedido da IA/);
  m.st.n = 4; m.st.sound = true; m.timers[0].fn();
  assert.equal(m.notes[1].silent, false); assert.match(m.notes[1].body, /4 pedidos/);
  m.st.n = 0; m.timers[0].fn();
  assert.equal(m.timers[0].off, true, 'tudo respondido: o temporizador morre');
  assert.equal(m.a.timer, null);
  m.st.n = 1; m.a.update(); assert.equal(m.timers.length, 2, 'volta a ter UM quando chega outro');
});

test('aviso: janela à vista e em foco só mostra o selo; Modo foco também; destruir limpa tudo', () => {
  const m = mkAlert({ focused: true });
  m.st.n = 2; m.a.update(); m.timers[0].fn();
  assert.deepEqual(m.dockCalls, [['badge', '2']]); assert.equal(m.notes.length, 0);
  const f = mkAlert({ focus: true });
  f.st.n = 1; f.a.update(); f.timers[0].fn();
  assert.deepEqual(f.dockCalls, [['badge', '1']]); assert.equal(f.notes.length, 0);
  m.a.stop(); assert.ok(m.timers[0].off); assert.deepEqual(m.dockCalls.slice(-1), [['badge', '']]);
});

test('aviso (Windows): sobreposição com a contagem na barra de tarefas e a barra pisca; sem Dock', async () => {
  const m = mkAlert({ isWin: true, noDock: true });
  m.st.n = 2; m.a.update(); await new Promise(r => setImmediate(r));
  assert.deepEqual(m.flash, [true]); assert.deepEqual(m.overlay, [['img2', '2 pedidos esperando você']]);
  m.st.n = 0; m.a.update();
  assert.deepEqual(m.flash, [true, false]); assert.deepEqual(m.overlay[1], [null, '']);
  // imagem atrasada de uma contagem velha não sobrescreve a nova
  const slow = mkAlert({ isWin: true, noDock: true }); slow.st.n = 1; slow.a.update(); slow.st.n = 5; slow.a.update(); await new Promise(r => setImmediate(r));
  assert.equal(slow.overlay.length, 1); assert.equal(slow.overlay[0][1], '5 pedidos esperando você');
});

// ---------------- T3.6 ----------------
test('F-011: o celular não arquiva, fecha nem reabre o terminal de login das IAs', () => {
  for (const ch of ['terminals:archive', 'terminals:unarchive', 'terminals:remove']) assert.ok(isLoginTerm({ ch, args: ['ai-login-claude'] }), ch);
  assert.ok(isLoginTerm({ ch: 'terminals:save', args: [{ id: 'ai-login-codex' }] }));
  assert.ok(!isLoginTerm({ ch: 'terminals:archive', args: ['t123'] }));
  assert.ok(isLoginTerm({ ch: 'pty:write', args: ['ai-login-google', 'x'] }), 'o que já valia continua');
});

test('D-7 / F-013: pelo celular só tema, Modo foco e dicas; o resto é recusado', () => {
  assert.deepEqual([...REMOTE_SETTINGS].sort(), ['focus_mode', 'seen_tips', 'theme', 'tips_off']);
  assert.equal(settingsArgsBad([{ theme: 'dark', focus_mode: true }]), null);
  for (const bad of [[{ claude_skip_default: true }], [{ level: 'intermediario' }], [{ hotkey: 'Cmd+X' }], [{ theme: 'dark', onboarded: true }], [{ login_item: true }], [], [{}, {}], ['x'], [null], [[1]]]) {
    if (JSON.stringify(bad) === '[{}]') continue;
    assert.ok(settingsArgsBad(bad), JSON.stringify(bad));
  }
  assert.equal(settingsArgsBad([{}]), null);
  assert.ok(REMOTE_OK.has('settings:set') && REMOTE_OK.has('links:readMd'), 'continuam liberados, mas settings:set com lista branca');
});

test('celular: o git:commit sempre chega ao processo principal marcado como remoto (hooks desligados), e settings:set é filtrado', async () => {
  const store = open(':memory:'); const got = [];
  const handlers = new Map([['git:commit', (...a) => { got.push(a); return true; }], ['settings:set', (...a) => { got.push(['set', ...a]); return true; }]]);
  const r = new Remote({ store, rendererDir: path.join(__dirname, '../../app/renderer'), handlers, port: 18999, ipProvider: () => '127.0.0.1' });
  const sent = []; const client = { ws: { readyState: 1, send: (s) => sent.push(JSON.parse(s)) } };
  await r.onMessage(client, JSON.stringify({ id: 1, ch: 'git:commit', args: ['p1', 0, ['a.js'], 'msg'] }));
  await r.onMessage(client, JSON.stringify({ id: 2, ch: 'git:commit', args: ['p1', 0, ['a.js'], 'msg', { remote: false }] }));
  await r.onMessage(client, JSON.stringify({ id: 3, ch: 'git:commit', args: ['p1'] }));
  assert.deepEqual(got[0], ['p1', 0, ['a.js'], 'msg', { remote: true }]);
  assert.deepEqual(got[1], ['p1', 0, ['a.js'], 'msg', { remote: true }], 'o celular não consegue pedir hooks');
  assert.deepEqual(got[2], ['p1', undefined, undefined, undefined, { remote: true }]);
  await r.onMessage(client, JSON.stringify({ id: 4, ch: 'settings:set', args: [{ claude_skip_default: true }] }));
  await r.onMessage(client, JSON.stringify({ id: 5, ch: 'settings:set', args: [{ theme: 'dark' }] }));
  assert.equal(got.length, 4); assert.deepEqual(got[3], ['set', { theme: 'dark' }]);
  assert.equal(sent.find(x => x.id === 4).code, 'INVALID');
});

test('commit: hooks do repositório só rodam quando a pessoa clica no computador (hooks:true); por padrão e pelo celular, não', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gv hooks-'));
  const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  const marker = path.join(root, '..', `marcador-${path.basename(root)}`);
  fs.writeFileSync(path.join(root, '.git', 'hooks', 'pre-commit'), `#!/bin/sh\necho rodou >> '${marker}'\nexit 0\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(root, 'a.txt'), '1');
  const c1 = await gitview.commit(root, ['a.txt'], 'sem hooks');
  assert.ok(c1.hash); assert.equal(fs.existsSync(marker), false, 'padrão: nenhum hook');
  fs.writeFileSync(path.join(root, 'b.txt'), '2');
  await gitview.commit(root, ['b.txt'], 'celular', { hooks: false });
  assert.equal(fs.existsSync(marker), false);
  fs.writeFileSync(path.join(root, 'c.txt'), '3');
  await gitview.commit(root, ['c.txt'], 'clique local', { hooks: true });
  assert.equal(fs.readFileSync(marker, 'utf8'), 'rodou\n', 'clique local: o hook do projeto roda');
});

test('isOurFrame: só o quadro principal de uma janela da Bancada; iframe, webContents solto ou URL de fora são recusados', () => {
  const isOurUrl = (u) => typeof u === 'string' && u.startsWith('file:///app/renderer/');
  const win = { isDestroyed: () => false };
  const mk = (over = {}) => { const main = { url: 'file:///app/renderer/index.html' }; const wc = { mainFrame: main, getURL: () => 'file:///app/renderer/index.html', ...over.wc }; return { sender: wc, senderFrame: over.frame || main }; };
  const ok = { isOurUrl, windowOf: () => win };
  assert.equal(frameOk(mk(), ok), true);
  assert.equal(frameOk(mk({ frame: { url: 'file:///app/renderer/index.html' } }), ok), false, 'iframe com URL nossa');
  assert.equal(frameOk(mk(), { isOurUrl, windowOf: () => null }), false, 'webContents sem janela da Bancada');
  assert.equal(frameOk(mk(), { isOurUrl, windowOf: () => ({ isDestroyed: () => true }) }), false);
  assert.equal(frameOk(mk({ wc: { getURL: () => 'https://evil.example/' } }), ok), false, 'página de cima de fora');
  assert.equal(frameOk({ sender: null, senderFrame: null }, ok), false); assert.equal(frameOk(null, ok), false);
  const idx = fs.readFileSync(path.join(__dirname, '../../app/main/index.js'), 'utf8');
  assert.match(idx, /if \(!app\.requestSingleInstanceLock\(\)\) \{ app\.quit\(\); return; \}/, 'a segunda cópia sai de verdade');
  assert.match(idx, /function isOurFrame\(event\) \{ return frameOk\(event,/);
});

test('"Abrir ao ligar" e som do aviso são ajustes validados; a instalação nova começa desligada, quem já usava continua ligado', () => {
  assert.deepEqual(v.settings({ login_item: 1, alert_sound: 0 }), { login_item: true, alert_sound: false });
  const idx = fs.readFileSync(path.join(__dirname, '../../app/main/index.js'), 'utf8');
  assert.match(idx, /if \(store\.kvGet\('login_item', null\) === null\) store\.kvSet\('login_item', !!store\.kvGet\('onboarded', false\)\)/);
});

test('F-009: apagar a conversa também apaga pedido, resposta e título do resumo das sessões; secure_delete ligado', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f009-'));
  const store = open(path.join(dir, 'b.db'));
  assert.equal(store.db.pragma('secure_delete', { simple: true }), 1);
  const docs = path.join(dir, 'Documents'); fs.mkdirSync(docs); const claudeRoot = path.join(dir, 'cp'); fs.mkdirSync(claudeRoot); const dataDir = path.join(dir, 'data');
  const chats = new Chats({ store, dataDir, docsDir: docs, claudeRoot, memory: new ChatMemory({ dir: path.join(dataDir, 'resumos') }),
    brief: new ChatBrief({ file: path.join(dataDir, 'PROJETOS.md'), listProjects: () => store.listProjects() }), ghub: {}, newId: () => 'tc1', closeTerminal: () => {},
    askTerminal: () => true, notify: () => {}, getLevel: () => 'intermediario', roots: (level) => defaultRoots({ level, docs, kvRoot: null, projectsDir: null }) }).setup();
  const r = chats.create({}).chat;
  const sid = '11111111-2222-4333-8444-555555555555';
  store.updateChat(r.id, { session_id: sid, cwd: chats.folder });
  const ins = (sessionId, cwd) => store.db.prepare("INSERT INTO sessions_digest (source,session_id,file,project_id,title,cwd,last_prompt,prompts) VALUES ('claude',?,?,?,?,?,?,1)").run(sessionId, `/x/${sessionId}.jsonl`, CHAT_PROJECT, 'título secreto', cwd, 'pedido secreto');
  ins(sid, chats.folder); ins('outra-sessao', '/Users/x/projeto');
  store.db.prepare("INSERT INTO scan_cursor (file,offset,size,mtime) VALUES (?,?,?,?)").run(`/x/${sid}.jsonl`, 1, 1, 1);
  chats.deleteSession(store.getChat(r.id));
  const rows = store.db.prepare('SELECT session_id FROM sessions_digest').all().map(x => x.session_id);
  assert.deepEqual(rows, ['outra-sessao'], 'só a sessão da conversa apagada saiu');
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM scan_cursor').get().n, 0);
  // sobras de conversas antigas na pasta da Conversa Simples
  ins('sobra1', path.join(chats.folder, 'sub')); ins('sobra2', '/Users/x/projeto2');
  assert.equal(store.purgeSessionsUnder(chats.folder), 1);
  assert.deepEqual(store.db.prepare('SELECT session_id FROM sessions_digest ORDER BY session_id').all().map(x => x.session_id), ['outra-sessao', 'sobra2']);
  assert.equal(store.purgeSessionsUnder(''), 0, 'caminho vazio nunca apaga tudo');
});
