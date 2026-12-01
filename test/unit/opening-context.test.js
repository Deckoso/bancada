// v0.9 sinais (E6/A3): contexto de abertura do Claude (SessionStart).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
const oc = require('../../app/main/opening-context');
const { ClaudeHooks } = require('../../app/main/hooks');
const hookJs = require('../../app/main/hook');

const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `${n} `));
const fakeStore = (kv = {}, items = []) => ({ kvGet: (k, d) => (k in kv ? kv[k] : d), kvSet: (k, v) => { kv[k] = v; }, listItems: () => items });

test('cleanContext: sem controle, sem invisíveis, teto de 2.000 e sem partir par substituto', () => {
  const dirty = 'a\u0000b\u0007c\td\r\ne‮f​g\u0085h\u001b[31mx\n\n\n\nfim';
  assert.equal(oc.cleanContext(dirty), 'abc d\nefgh[31mx\n\nfim');
  const big = oc.cleanContext('x'.repeat(5000));
  assert.equal(big.length, oc.MAX_CHARS); assert.ok(big.endsWith('…'));
  const emoji = oc.cleanContext('😀'.repeat(1500));        // cada um ocupa 2 unidades
  assert.ok(emoji.length <= oc.MAX_CHARS); assert.doesNotMatch(emoji.slice(0, -1), /[\ud800-\udbff]$/);
  assert.equal(oc.cleanContext(null), '');
});

test('buildOpeningText: onde parei + próximo passo + no máximo 5 pendências; nada a contar = vazio', () => {
  const pend = Array.from({ length: 9 }, (_, i) => ({ text: `pendência ${i + 1}\nlinha dois` }));
  const t = oc.buildOpeningText({ name: 'Meu app', where_stopped: 'parei no login', where_stopped_src: 'user', next_step: 'ligar o banco', next_step_src: 'approved' }, pend);
  assert.match(t, /Onde parou: parei no login/); assert.match(t, /Próximo passo combinado: ligar o banco/);
  assert.equal((t.match(/^- /gm) || []).length, 5); assert.doesNotMatch(t, /pendência 6/);
  assert.match(t, /pendência 1 linha dois/, 'cada pendência numa linha só');
  assert.ok(t.length <= oc.MAX_CHARS);
  assert.equal(oc.buildOpeningText({ name: 'Vazio' }, []), '');
  const huge = oc.buildOpeningText({ name: 'N', where_stopped: 'y'.repeat(9000), where_stopped_src: 'user', next_step: 'z'.repeat(9000), next_step_src: 'user' }, pend);
  assert.ok(huge.length <= oc.MAX_CHARS);
});

test('writeOpeningContext: atômico, 0600/0700, id inválido recusado, texto vazio apaga o antigo', () => {
  const dir = tmp('ctx');
  oc.configure(dir);
  assert.equal(oc.writeOpeningContext('tA', 'olá'), true);
  const f = path.join(dir, 'context', 'tA.txt');
  assert.equal(fs.readFileSync(f, 'utf8'), 'olá');
  assert.equal(fs.statSync(f).mode & 0o777, 0o600); assert.equal(fs.statSync(path.join(dir, 'context')).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'context')), ['tA.txt'], 'nenhum .tmp sobra');
  for (const bad of ['../x', 'a/b', '', 'a b', 'x'.repeat(81)]) assert.equal(oc.writeOpeningContext(bad, 'x'), false, bad);
  assert.equal(oc.writeOpeningContext('tA', '\u0000\u0001'), false); assert.ok(!fs.existsSync(f), 'contexto velho some');
});

test('opção por projeto: padrão ligado; desligado limpa o arquivo do terminal', () => {
  const dir = tmp('ctx2'); oc.configure(dir);
  const kv = {}; const items = [{ type: 'pending', state: 'active', text: 'p1', src: 'user' }, { type: 'note', state: 'active', text: 'nota' }, { type: 'pending', state: 'done', text: 'feita' }];
  const store = fakeStore(kv, items);
  const proj = { id: 'p1', name: 'P', where_stopped: 'aqui' };
  assert.equal(oc.isEnabled(store, 'p1'), true);
  const text = oc.prepareForTerminal(store, proj, 'tB');
  assert.match(text, /p1/); assert.doesNotMatch(text, /nota|feita/);
  assert.ok(fs.existsSync(path.join(dir, 'context', 'tB.txt')));
  oc.setEnabled(store, 'p1', false);
  assert.equal(oc.prepareForTerminal(store, proj, 'tB'), '');
  assert.ok(!fs.existsSync(path.join(dir, 'context', 'tB.txt')), 'desligado: não sobra contexto antigo');
});

test('context.sh: imprime JSON válido com aspas, barra, acento e quebras; sem arquivo ou id estranho não imprime nada', () => {
  const dir = tmp('ctx sh');
  const h = new ClaudeHooks({ dir }); h.setup();
  const sh = path.join(dir, 'context.sh');
  const texto = 'Onde parou: "login" com \\ barra\nPendências:\n- ação ✓ 😀';
  oc.writeOpeningContext('tC', texto);
  const run = (id) => String(execFileSync('/bin/sh', [sh], { input: '{"hook_event_name":"SessionStart"}', env: { ...process.env, BANCADA_TERM_ID: id } }));
  const out = JSON.parse(run('tC'));
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.equal(out.hookSpecificOutput.additionalContext, texto);
  assert.equal(run('semarquivo'), ''); assert.equal(run('../tC'), ''); assert.equal(run(''), '');
  const s = JSON.parse(fs.readFileSync(h.settingsFile, 'utf8'));
  assert.match(s.hooks.SessionStart[0].hooks[0].command, /^\/bin\/sh '.*context\.sh'$/);
});

test('hook.js (Windows leve): SessionStart imprime o mesmo JSON; id inválido ou sem texto = nada', () => {
  const dir = tmp('ctx win');
  fs.mkdirSync(path.join(dir, 'context'));
  fs.writeFileSync(path.join(dir, 'context', 'tW.txt'), 'oi "mundo"\n\u0001segunda');
  const j = JSON.parse(hookJs.contextJson(dir, 'tW'));
  assert.equal(j.hookSpecificOutput.additionalContext, 'oi "mundo"\nsegunda');
  assert.equal(hookJs.contextJson(dir, '../tW'), null); assert.equal(hookJs.contextJson(dir, 'nao'), null);
  fs.writeFileSync(path.join(dir, 'context', 'tV.txt'), '   \n');
  assert.equal(hookJs.contextJson(dir, 'tV'), null);
  // e o script real, como o Windows o chamaria
  fs.copyFileSync(path.join(__dirname, '../../app/main/hook.js'), path.join(dir, 'hook.js'));
  const out = String(execFileSync(process.execPath, [path.join(dir, 'hook.js'), 'SessionStart'], { input: '{}', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', BANCADA_TERM_ID: 'tW' } }));
  assert.equal(JSON.parse(out).hookSpecificOutput.hookEventName, 'SessionStart');
});

test('sweep: arquivo de contexto com mais de 7 dias sai', () => {
  const dir = tmp('ctx3'); oc.configure(dir);
  oc.writeOpeningContext('velho', 'a'); oc.writeOpeningContext('novo', 'b');
  const old = new Date(Date.now() - 8 * 86400e3); fs.utimesSync(path.join(dir, 'context', 'velho.txt'), old, old);
  assert.equal(oc.sweep(), 1);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'context')), ['novo.txt']);
});
