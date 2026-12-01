'use strict';
// v1.0 cel (E10/T0.5, T10.1): Checagem do computador com execFile injetado (nada roda de verdade).
const test = require('node:test');
const assert = require('node:assert');
const { systemCheckup } = require('../../app/main/checkup');

const fake = (script) => { const calls = []; const run = async (cmd, args) => { calls.push([cmd, args]); return script(cmd, args); }; run.calls = calls; return run; };

test('macOS 12 ou mais antigo: recusa com mensagem clara e nem confere as ferramentas', async () => {
  const run = fake(() => 'x');
  const r = await systemCheckup({ platform: 'darwin', release: '21.6.0', run });
  assert.equal(r.ready, false); assert.equal(r.unsupported, true);
  assert.match(r.steps[0].text, /macOS 12 \(Monterey\).*macOS 13/); assert.match(r.steps[0].hint, /Atualização de Software/);
  assert.equal(run.calls.length, 0);
  assert.match((await systemCheckup({ platform: 'darwin', release: '19.6.0', run })).steps[0].text, /10\.15/);
});

test('macOS 13+ com ferramentas da Apple: tudo ok, usa execFile com array', async () => {
  const run = fake(() => '/Library/Developer/CommandLineTools\n');
  const r = await systemCheckup({ platform: 'darwin', release: '22.1.0', run });
  assert.equal(r.ready, true); assert.deepEqual(r.steps.map(s => [s.key, s.ok]), [['macos', true], ['tools', true]]);
  assert.deepEqual(run.calls, [['xcode-select', ['-p']]]);
  assert.equal((await systemCheckup({ platform: 'darwin', release: '25.5.0', run })).ready, true, 'Tahoe (Darwin 25)');
});

test('sem as ferramentas: não pronto, com explicação e o botão (fix xcode)', async () => {
  const run = fake(() => { throw Object.assign(new Error('unable to get active developer directory'), { code: 2 }); });
  const r = await systemCheckup({ platform: 'darwin', release: '24.0.0', run });
  assert.equal(r.ready, false);
  const s = r.steps.find(x => x.key === 'tools');
  assert.equal(s.ok, false); assert.equal(s.fix, 'xcode'); assert.match(s.text, /git/); assert.match(s.hint, /Instalar ferramentas da Apple/);
});

test('xcode-select ausente (ENOENT): não acusa, só diz que não deu para conferir', async () => {
  const run = fake(() => { throw Object.assign(new Error('spawn'), { code: 'ENOENT' }); });
  const s = (await systemCheckup({ platform: 'darwin', release: '24.0.0', run })).steps.find(x => x.key === 'tools');
  assert.equal(s.ok, null); assert.ok(!s.fix);
});

test('Windows: nada a conferir', async () => {
  const r = await systemCheckup({ platform: 'win32', release: '10.0.26100', run: fake(() => { throw new Error('não deveria rodar'); }) });
  assert.equal(r.na, true); assert.equal(r.ready, true);
});

test('o instalador usa execFile com array, nunca shell', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../../app/main/index.js'), 'utf8');
  assert.match(src, /runCmd\('\/usr\/bin\/xcode-select', \['--install'\]\)/);
  assert.ok(!/exec\(['"`]xcode-select/.test(src));
});
