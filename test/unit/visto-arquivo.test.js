// v0.9 permissão (E7/B3): "já vi" + arquivar/desarquivar, e as fontes da fila "Quem precisa de mim".
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const Database = require('better-sqlite3');
const { open } = require('../../app/main/db');
const { AttentionSources, waitingReason } = require('../../app/main/attention-sources');

function mkStore() {
  const s = open(':memory:');
  const p = s.createProject({ name: 'Proj' });
  return { s, p };
}

test('migração: aditiva — banco da versão anterior ganha seen e archived_at sem perder terminais', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mig-')), 'b.db');
  const first = open(file);
  const p = first.createProject({ name: 'Antigo' });
  first.saveTerminal({ id: 'tOld', project_id: p.id, name: 'claude', cwd: null, startup: 'bancada:claude' });
  first.db.pragma('user_version = 4');                      // como estava antes da v0.9 (4 migrações)
  first.db.exec('DROP TABLE seen; DROP TABLE tasks; DROP TABLE chats; DROP TABLE decisions; DROP TABLE reminders; DROP TABLE approvals; DROP TABLE split_parts; DROP TABLE splits; ALTER TABLE terminals_layout DROP COLUMN archived_at;');
  first.close();
  const again = open(file);
  assert.equal(again.db.pragma('user_version', { simple: true }) >= 5, true);
  assert.equal(again.getTerminal('tOld').archived_at, null); assert.equal(again.listTerminals(p.id).length, 1);
  assert.equal(again.lastSeen('tOld'), 0);
  again.close();
});

test('já vi: guarda a última vez e nunca anda para trás', () => {
  const { s } = mkStore();
  assert.equal(s.lastSeen('t1'), 0);
  s.markSeen('t1', 1000); assert.equal(s.lastSeen('t1'), 1000);
  s.markSeen('t1', 500); assert.equal(s.lastSeen('t1'), 1000, 'relógio atrasado não apaga o já visto');
  s.markSeen('t1', 2000); assert.equal(s.lastSeen('t1'), 2000);
});

test('arquivar: some das abas sem apagar; desarquivar volta ao fim; arquivar duas vezes não muda a hora', () => {
  const { s, p } = mkStore();
  for (const id of ['tA', 'tB', 'tC']) s.saveTerminal({ id, project_id: p.id, name: id, cwd: null, startup: 'bancada:claude' });
  s.setTerminalSession('tB', 'sess-b');
  assert.equal(s.archiveTerminal('tB', 111), true); assert.equal(s.archiveTerminal('tB', 999), false);
  assert.deepEqual(s.listTerminals(p.id).map(t => t.id), ['tA', 'tC']);
  const arch = s.listArchivedTerminals(p.id); assert.equal(arch.length, 1); assert.equal(arch[0].archived_at, 111); assert.equal(arch[0].session_id, 'sess-b', 'a conversa continua presa ao terminal');
  const back = s.unarchiveTerminal('tB'); assert.equal(back.archived_at, null); assert.equal(back.session_id, 'sess-b');
  assert.deepEqual(s.listTerminals(p.id).map(t => t.id), ['tA', 'tC', 'tB'], 'volta para o fim');
  assert.equal(s.unarchiveTerminal('tB'), null, 'já está ativo'); assert.equal(s.unarchiveTerminal('nao-existe'), null);
  // salvar de novo (ajustes do terminal) não desarquiva
  s.archiveTerminal('tA'); s.saveTerminal({ id: 'tA', project_id: p.id, name: 'renomeado', cwd: null, startup: 'bancada:claude' });
  assert.notEqual(s.getTerminal('tA').archived_at, null);
  // remover limpa também o "já vi"
  s.markSeen('tC', 5); s.removeTerminal('tC'); assert.equal(s.lastSeen('tC'), 0);
});

// ---- fontes da fila ----
const fakeHooks = (list, extra = {}) => ({ list: () => list, get: (id) => extra[id] || null });
test('fontes da fila: junta permissão, cartões, esperando, erros e terminou-não-visto; sem repetir e sem arquivados', () => {
  const { s, p } = mkStore();
  for (const id of ['tP', 'tQ', 'tW', 'tL', 'tD', 'tV', 'tX']) s.saveTerminal({ id, project_id: p.id, name: id, cwd: null, startup: 'bancada:claude' });
  s.archiveTerminal('tX');
  s.markSeen('tV', 5000);
  const hooks = fakeHooks([
    { id: 'tP', state: 'waiting', since: 1, message: 'quer permissão para usar Bash' },
    { id: 'tW', state: 'waiting', since: 2, message: 'plano para aprovar' },
    { id: 'tL', state: 'limit', since: 3, message: 'limite de uso atingido', reset: '17:40' },
    { id: 'tD', state: 'done', since: 6000 },                  // depois do último "já vi" (nunca visto)
    { id: 'tV', state: 'done', since: 4000 },                  // visto depois de terminar
    { id: 'tX', state: 'done', since: 6000 },                  // arquivado
    { id: 'tQ', state: 'working', since: 1 },
  ], { tL: { resetsAt: 1800000000 } });
  const perm = { list: () => [{ id: 'tP~p1700000000-1', term: 'tP', project: p.id, at: 10, tool: 'Bash', text: 'npm test', canAlways: true }, { id: 'tX~p1700000000-2', term: 'tX', project: p.id, at: 11, tool: 'Bash', text: 'x' }] };
  const asks = { list: () => [{ id: 'tQ.1-2.json', term: 'tQ', project: p.id, at: 20, kind: 'perguntar', orphan: false, args: { pergunta: 'Qual?', opcoes: [{}, {}] } },
    { id: 'tQ.1-3.json', term: 'tQ', project: p.id, at: 21, kind: 'lista', args: { titulo: 'O que resta' } }] };
  const snap = new AttentionSources({ perm, asks, hooks, store: s, now: () => 7000 }).snapshot();
  assert.deepEqual(snap.permissions.map(x => [x.term, x.tool, x.kind]), [['tP', 'Bash', 'permission']]);
  assert.deepEqual(snap.asks.map(x => [x.kind, x.title, x.options]), [['question', 'Qual?', 2], ['list', 'O que resta', 0]]);
  assert.deepEqual(snap.waiting.map(x => [x.term, x.reason, x.hasCard]), [['tP', 'permission', true], ['tW', 'plan', false]]);
  assert.deepEqual(snap.errors.map(x => [x.term, x.kind, x.reset, x.resetsAt]), [['tL', 'limit', '17:40', 1800000000]]);
  assert.deepEqual(snap.unseen.map(x => x.term), ['tD']);
  assert.equal(snap.at, 7000); assert.equal(snap.permissions[0].project, p.id);
});

test('waitingReason e assinantes (junção de mudanças, teto, cancelar)', async () => {
  assert.equal(waitingReason('plano para aprovar'), 'plan'); assert.equal(waitingReason('quer permissão para usar X'), 'permission');
  assert.equal(waitingReason('tem uma pergunta para você'), 'question'); assert.equal(waitingReason('tem uma lista para você marcar'), 'question'); assert.equal(waitingReason(null), 'other');
  const a = new AttentionSources({ hooks: fakeHooks([]) });
  const got = []; const off = a.subscribe((s) => got.push(s));
  a.touch(); a.touch(); a.touch();
  await new Promise(r => setTimeout(r, 200));
  assert.equal(got.length, 1, 'três mudanças seguidas = um aviso');
  off(); a.touch(); await new Promise(r => setTimeout(r, 150)); assert.equal(got.length, 1);
  for (let i = 0; i < 40; i++) a.subscribe(() => {});
  assert.ok(a.subs.size <= 20); a.stop();
  assert.deepEqual(new AttentionSources().snapshot().permissions, [], 'sem fontes: tudo vazio, sem estourar');
});

test('index.js: "já vi" ao abrir/olhar o terminal, arquivar fecha o processo; canais classificados', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../app/main/index.js'), 'utf8');
  assert.match(src, /seenTerm\(row\.id\);\s*\/\/ v0\.9 permissão: abrir o terminal = ver/);
  assert.match(src, /handle\('claude:seen', \(id\) => \{ seenTerm/); assert.match(src, /if \(focusedTerm\) seenTerm\(focusedTerm\)/);
  assert.match(src, /handle\('terminals:archive', \(id\) => \{ const i = v\.id\(id\); hooks\.reset\(i\); ptys\.kill\(i\)/);
  const { REMOTE_OK } = require('../../app/main/remote');
  for (const c of ['terminals:archive', 'terminals:unarchive', 'terminals:archived', 'attention:sources']) assert.ok(REMOTE_OK.has(c), c);
});
