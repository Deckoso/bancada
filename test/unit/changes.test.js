'use strict';
// v1.0 diff: resumo "o que mudou" (local, IA com teto, debounce, cache) + retrato real do git num repositório temporário.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
const gitview = require('../../app/main/gitview');
const { ChangesSummary, localSummary, parseLines, signature } = require('../../app/main/changes');

function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-diff-'));
  const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'pipe' });
  g('init', '-q'); fs.writeFileSync(path.join(d, 'a.js'), 'const a = 1;\nconst b = 2;\n'); fs.writeFileSync(path.join(d, 'b.txt'), 'x\n');
  g('add', '.'); g('commit', '-q', '-m', 'início');
  return { d, g };
}

test('snapshot de repositório real: modificado, novo, apagado, com números por arquivo', async () => {
  const { d } = repo();
  fs.writeFileSync(path.join(d, 'a.js'), 'const a = 10;\nconst b = 2;\nconst c = 3;\n');
  fs.writeFileSync(path.join(d, 'novo.md'), '# oi\n'); fs.unlinkSync(path.join(d, 'b.txt'));
  const s = await gitview.snapshot(d);
  assert.equal(s.git, true);
  const by = Object.fromEntries(s.files.map(f => [f.path, f]));
  assert.equal(by['a.js'].code, 'M'); assert.equal(by['a.js'].add, 2); assert.equal(by['a.js'].del, 1);
  assert.equal(by['b.txt'].code, 'D'); assert.equal(by['novo.md'].code, '?');
  assert.match(s.diffText, /const a = 10/);
  assert.equal(signature(s), signature(await gitview.snapshot(d)), 'assinatura estável');
});

test('pasta que não é git devolve git:false (sem lançar)', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-nogit-'));
  assert.equal((await gitview.snapshot(d)).git, false);
});

test('resumo local em português, até 5 linhas, com "e mais N arquivos"', () => {
  const files = Array.from({ length: 9 }, (_, i) => ({ path: `src/f${i}.js`, code: i === 0 ? '?' : 'M', add: i + 1, del: 0 }));
  const l = localSummary({ files });
  assert.ok(l.length <= 5); assert.match(l[0], /9 arquivos mudados/); assert.match(l[l.length - 1], /e mais \d+ arquivos/);
  assert.match(localSummary({ files }, 'simples')[0], /^A IA mexeu em 9 arquivos/);
  assert.deepEqual(localSummary({ files: [] }).length, 1);
});

test('parseLines: JSON válido, corta em 5, recusa lixo', () => {
  assert.deepEqual(parseLines('x {"linhas":["a","b"]} y'), ['a', 'b']);
  assert.equal(parseLines('{"linhas":[1,2]}'), null); assert.equal(parseLines('nada'), null);
  assert.equal(parseLines(JSON.stringify({ linhas: Array(9).fill('ok') })).length, 5);
});

function fake(files, extra = {}) {
  const snap = { git: true, files, diffText: 'diff', branch: 'main' };
  return { snapshot: async () => ({ ...snap, ...extra, files }) };
}
const F = [{ path: 'a.js', code: 'M', add: 1, del: 0 }];

test('IA só quando há diff novo: mesma assinatura = cache, sem nova chamada', async () => {
  let calls = 0;
  const cs = new ChangesSummary({ gitview: fake(F), aiOn: () => true, runner: async () => { calls++; return '{"linhas":["mudou a.js"]}'; } });
  const a = await cs.summary('/r', { ai: 'manual' }); const b = await cs.summary('/r', { ai: 'manual' });
  assert.equal(a.source, 'ia'); assert.equal(b.source, 'ia'); assert.equal(calls, 1);
});

test('sem IA ligada, sem Claude ou com o teto estourado: cai para o resumo local com o motivo', async () => {
  let calls = 0;
  const off = new ChangesSummary({ gitview: fake(F), aiOn: () => false, runner: async () => { calls++; return ''; } });
  const r = await off.summary('/r', { ai: 'auto' }); assert.equal(r.source, 'local'); assert.equal(r.reason, 'sem-ia'); assert.equal(calls, 0);
  let t = 0; const files = () => [{ path: 'a.js', code: 'M', add: ++t, del: 0 }];
  const cs = new ChangesSummary({ gitview: { snapshot: async () => ({ git: true, files: files(), diffText: 'd' }) }, aiOn: () => true, runner: async () => { calls++; return '{"linhas":["x"]}'; } });
  for (let i = 0; i < 6; i++) assert.equal((await cs.summary('/r', { ai: 'auto' })).source, 'ia');
  const over = await cs.summary('/r', { ai: 'auto' });
  assert.equal(over.source, 'local'); assert.equal(over.reason, 'limite'); assert.equal(calls, 6);
  assert.equal((await cs.summary('/r', { ai: 'manual' })).source, 'ia', 'clique manual tem teto maior');
});

test('erro da IA → resumo local, e o erro fica no status', async () => {
  const cs = new ChangesSummary({ gitview: fake(F), aiOn: () => true, runner: async () => { throw new Error('claude saiu com 1'); } });
  const r = await cs.summary('/r', { ai: 'manual' }); assert.equal(r.source, 'local'); assert.equal(r.reason, 'erro'); assert.match(cs.status().last_error, /claude saiu/);
});

test('ai:false nunca chama a IA; sem arquivos mudados não gera cartão', async () => {
  let calls = 0; const sent = [];
  const cs = new ChangesSummary({ gitview: fake(F), aiOn: () => true, runner: async () => { calls++; return ''; }, onSummary: x => sent.push(x), rootOfTerm: () => '/r', debounceMs: 5 });
  assert.equal((await cs.summary('/r', { ai: false })).source, 'local'); assert.equal(calls, 0);
  const vazio = new ChangesSummary({ gitview: fake([]), aiOn: () => true, runner: async () => '', onSummary: x => sent.push(x), rootOfTerm: () => '/r', debounceMs: 5 });
  vazio.onStop('t1'); await new Promise(r => setTimeout(r, 60)); assert.equal(sent.length, 0);
});

test('Stop: debounce (vários Stop = um aviso) e não repete o mesmo diff', async () => {
  const sent = [];
  const cs = new ChangesSummary({ gitview: fake(F), aiOn: () => false, runner: async () => '', onSummary: x => sent.push(x), rootOfTerm: () => '/r', debounceMs: 20 });
  cs.onStop('t1'); cs.onStop('t1'); cs.onStop('t1');
  await new Promise(r => setTimeout(r, 120));
  assert.equal(sent.length, 1); assert.equal(sent[0].termId, 't1'); assert.ok(sent[0].lines.length <= 5);
  cs.onStop('t1'); await new Promise(r => setTimeout(r, 120));
  assert.equal(sent.length, 1, 'mesmo diff: nada novo');
  cs.stop(); assert.equal(cs.timers.size, 0);
});

test('chamadas iguais ao mesmo tempo viram uma só (inflight) e o cache tem teto', async () => {
  let calls = 0; const cs = new ChangesSummary({ gitview: fake(F), aiOn: () => true, runner: async () => { calls++; await new Promise(r => setTimeout(r, 20)); return '{"linhas":["x"]}'; } });
  await Promise.all([cs.summary('/r', { ai: 'manual' }), cs.summary('/r', { ai: 'manual' })]); assert.equal(calls, 1);
  for (let i = 0; i < 60; i++) await cs.summary('/r' + i, { ai: false });
  assert.ok(cs.cache.size <= 40);
});
