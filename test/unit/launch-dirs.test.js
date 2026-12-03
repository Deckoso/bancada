'use strict';
// v1.0.1: pastas extras do Claude por additionalDirectories (sem o diálogo "Adding a new directory" a cada --resume)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { open } = require('../../app/main/db');
const { launchSpec, q } = require('../../app/main/engines');
const { claudeTrustsDir, settingsWithDirs } = require('../../app/main/launch-dirs');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
function setup({ motor = false } = {}) {
  const s = open(':memory:');
  const proj = tmp('ld-proj-');
  let eng = null;
  if (motor) { eng = tmp('ld-motor-'); fs.mkdirSync(path.join(eng, '.claude'), { recursive: true }); fs.writeFileSync(path.join(eng, '.claude', 'CLAUDE.md'), '#'); s.addEngine({ name: 'athena', path: eng }); }
  const p = s.createProject({ name: 'p', paths: [proj] });
  s.saveTerminal({ id: 'tLD', project_id: p.id, name: 'claude', cwd: null, startup: 'bancada:claude' });
  const base = path.join(tmp('ld-hooks-'), 'settings.json');
  fs.writeFileSync(base, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'x' }] }] }, permissions: { allow: ['mcp__bancada__lista'] } }));
  return { s, p, proj, eng, base, outDir: path.join(path.dirname(base), 'launch') };
}
const spec = (c, o = {}) => launchSpec({ store: c.s, terminal: c.s.getTerminal('tLD'), project: c.p, hooksSettings: c.base, launchSettingsDir: c.outDir, extraDirs: ['/x/anexos'], ...o });
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

test('anexos vão em additionalDirectories do --settings, sem --add-dir (nada de diálogo no resume)', () => {
  const c = setup(); const r = spec(c);
  assert.doesNotMatch(r.exec, /--add-dir/);
  const own = path.join(c.outDir, 'tLD.json');
  assert.ok(r.exec.includes(`--settings ${q(own)}`));
  const j = read(own);
  assert.deepEqual(j.permissions.additionalDirectories, ['/x/anexos']);
  assert.deepEqual(j.permissions.allow, ['mcp__bancada__lista'], 'as permissões e os hooks do arquivo base continuam');
  assert.ok(j.hooks.Stop);
  assert.deepEqual(read(c.base).permissions.additionalDirectories, undefined, 'o arquivo base (compartilhado) não é alterado');
});

test('motor: pasta do projeto NÃO confiada vai por additionalDirectories; confiada continua em --add-dir (skills seguem carregando)', () => {
  const c = setup({ motor: true });
  const r1 = spec(c, { trusts: () => false });
  assert.doesNotMatch(r1.exec, /--add-dir/);
  assert.deepEqual(read(path.join(c.outDir, 'tLD.json')).permissions.additionalDirectories, [c.proj, '/x/anexos']);
  const r2 = spec(c, { trusts: () => true });
  assert.ok(r2.exec.includes(`--add-dir ${q(c.proj)}`)); assert.doesNotMatch(r2.exec, /--add-dir '?\/x\/anexos/);
  assert.deepEqual(read(path.join(c.outDir, 'tLD.json')).permissions.additionalDirectories, ['/x/anexos']);
});

test('sem pasta de ajustes (legado/testes) ou se não der para gravar: volta ao --add-dir', () => {
  const c = setup();
  assert.ok(launchSpec({ store: c.s, terminal: c.s.getTerminal('tLD'), project: c.p, hooksSettings: c.base, extraDirs: ['/x/anexos'] }).exec.includes(`--add-dir ${q('/x/anexos')}`));
  const bad = spec(c, { hooksSettings: path.join(c.outDir, 'nao-existe.json') });
  assert.ok(bad.exec.includes(`--add-dir ${q('/x/anexos')}`));
});

test('settingsWithDirs: soma sem duplicar, ignora caminho relativo, devolve null sem pastas', () => {
  const c = setup(); const out = path.join(c.outDir, 'o.json');
  assert.equal(settingsWithDirs(c.base, [], out), null);
  assert.equal(settingsWithDirs(c.base, ['rel/x', ''], out), null);
  assert.equal(settingsWithDirs(c.base, ['/a', '/a', '/b'], out), out);
  assert.deepEqual(read(out).permissions.additionalDirectories, ['/a', '/b']);
  assert.equal(fs.statSync(out).mode & 0o777, 0o600);
});

test('claudeTrustsDir: lê ~/.claude.json, só a pasta exata (1.0.3), ignora a home e erro vira false', () => {
  const home = tmp('ld-home-'); const f = path.join(home, '.claude.json');
  fs.writeFileSync(f, JSON.stringify({ projects: { [home]: { hasTrustDialogAccepted: true }, '/w/a': { hasTrustDialogAccepted: true }, '/w/b': { hasTrustDialogAccepted: false } } }));
  const o = { file: f, home };
  assert.equal(claudeTrustsDir('/w/a', o), true);
  assert.equal(claudeTrustsDir('/w/a/sub/deep', o), false, '1.0.3: ancestral confiado não evita o diálogo do --add-dir');
  assert.equal(claudeTrustsDir('/w/b', o), false);
  assert.equal(claudeTrustsDir(path.join(home, 'x'), o), false, 'confiar na home não vale para tudo abaixo');
  assert.equal(claudeTrustsDir('/w/a', { file: path.join(home, 'nao.json'), home }), false);
});

test('claudeTrustsDir: Windows compara com barra normal e sem diferenciar maiúsculas (formato do ~/.claude.json no Windows)', () => {
  const home = tmp('ld-win-'); const f = path.join(home, '.claude.json');
  fs.writeFileSync(f, JSON.stringify({ projects: { '/w/Proj/App': { hasTrustDialogAccepted: true } } }));
  assert.equal(claudeTrustsDir('/w/proj/app/', { file: f, home, win: true }), true);
  assert.equal(claudeTrustsDir('/w/proj/app', { file: f, home, win: false }), false, 'no Mac/Linux maiúsculas contam');
  assert.equal(claudeTrustsDir('/w/Proj/App/sub', { file: f, home, win: true }), false);
});
