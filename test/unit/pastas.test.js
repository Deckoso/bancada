'use strict';
// v0.9: várias pastas por projeto (D3) e como o terminal abre na pasta escolhida / dentro da tarefa isolada (D1)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { open } = require('../../app/main/db');
const { launchSpec, q } = require('../../app/main/engines');
const v = require('../../app/main/validate');

const mk = (n) => fs.mkdtempSync(path.join(os.tmpdir(), n));
function engineDir() {
  const d = mk('motor-'); fs.mkdirSync(path.join(d, '.claude'), { recursive: true }); fs.writeFileSync(path.join(d, '.claude', 'CLAUDE.md'), '# motor'); return d;
}

test('várias pastas, sem motor: o terminal Claude abre na pasta ESCOLHIDA (e a 1ª continua sendo o padrão)', () => {
  const s = open(':memory:');
  const a = mk('pa-'); const b = mk('pb-');
  const p = s.createProject({ name: 'dupla', paths: [a, b] });
  s.saveTerminal({ id: 't1', project_id: p.id, name: 'claude', cwd: b, startup: 'bancada:claude' });
  s.saveTerminal({ id: 't2', project_id: p.id, name: 'claude', cwd: null, startup: 'bancada:claude' });
  const sb = launchSpec({ store: s, terminal: s.getTerminal('t1'), project: p });
  assert.equal(sb.cwd, b); assert.match(sb.exec, new RegExp(`pasta: ${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), 'o texto de foco cita a pasta escolhida');
  assert.equal(launchSpec({ store: s, terminal: s.getTerminal('t2'), project: p }).cwd, a);
  // Codex também
  s.saveTerminal({ id: 't3', project_id: p.id, name: 'codex', cwd: b, startup: 'bancada:codex' });
  assert.equal(launchSpec({ store: s, terminal: s.getTerminal('t3'), project: p, bins: { codex: '/bin/codex' } }).cwd, b);
});

test('várias pastas, com motor: o motor continua sendo a pasta de trabalho e a escolhida entra por --add-dir', () => {
  const s = open(':memory:');
  const eng = engineDir(); s.addEngine({ name: 'athena', path: eng });
  const a = mk('pa-'); const b = mk('pb-');
  const p = s.createProject({ name: 'dupla', paths: [a, b] });
  s.saveTerminal({ id: 't1', project_id: p.id, name: 'claude', cwd: b, startup: 'bancada:claude' });
  const spec = launchSpec({ store: s, terminal: s.getTerminal('t1'), project: p });
  assert.equal(spec.cwd, eng); assert.ok(spec.exec.includes(`--add-dir ${q(b)}`)); assert.ok(!spec.exec.includes(`--add-dir ${q(a)}`));
});

test('cwd que não é pasta do projeto não vira pasta de trabalho (volta para a 1ª)', () => {
  const s = open(':memory:');
  const a = mk('pa-'); const fora = mk('fora-');
  const p = s.createProject({ name: 'um', paths: [a] });
  s.saveTerminal({ id: 't1', project_id: p.id, name: 'claude', cwd: fora, startup: 'bancada:claude' });
  assert.equal(launchSpec({ store: s, terminal: s.getTerminal('t1'), project: p }).cwd, a);
  // pasta tirada do projeto depois: o terminal antigo cai na 1ª
  const b = mk('pb-'); const p2 = s.createProject({ name: 'dois', paths: [a, b] });
  s.saveTerminal({ id: 't2', project_id: p2.id, name: 'claude', cwd: b, startup: 'bancada:claude' });
  assert.equal(launchSpec({ store: s, terminal: s.getTerminal('t2'), project: s.updateProject(p2.id, { paths: [a] }) }).cwd, a);
});

test('tarefa isolada: Claude roda DENTRO da cópia, sem motor, com o aviso da tarefa', () => {
  const s = open(':memory:');
  const eng = engineDir(); s.addEngine({ name: 'athena', path: eng });
  const a = mk('pa-'); const wt = mk('wt-');
  const p = s.createProject({ name: 'app', paths: [a] });
  const task = s.createTask({ project_id: p.id, name: 'login', branch: 'tarefa/login', path: wt, base_branch: 'main', port: 3101 });
  s.saveTerminal({ id: 't1', project_id: p.id, name: 'claude', cwd: wt, startup: 'bancada:claude' });
  const spec = launchSpec({ store: s, terminal: s.getTerminal('t1'), project: p, workDir: task.path, isolated: true, task });
  assert.equal(spec.cwd, wt); assert.equal(spec.engine, null);
  assert.ok(!spec.exec.includes(eng), 'o motor não entra');
  assert.match(spec.exec, /TAREFA ISOLADA \("login"\)/); assert.match(spec.exec, /tarefa\/login/); assert.match(spec.exec, /porta 3101/);
  assert.match(spec.exec, new RegExp(`pasta: ${wt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  // sem os parâmetros o comportamento é o de sempre
  assert.equal(launchSpec({ store: s, terminal: s.getTerminal('t1'), project: p }).cwd, eng);
});

test('editor de pastas: só pasta local que existe, sem rede, sem repetir, até 10', () => {
  const a = mk('pa-'); const b = mk('pb-');
  assert.deepEqual(v.projectPatch({ paths: [a, b, a] }).paths, [a, b]);
  assert.deepEqual(v.projectPatch({ paths: [] }).paths, []);
  const bad = (x) => assert.throws(() => v.projectPatch({ paths: x }), e => e.code === 'INVALID');
  bad(['//servidor/compartilhada']); bad(['\\\\servidor\\x']); bad(['relativo/x']); bad([path.join(a, 'nao-existe')]); bad([path.join(a, '..', '..', 'nada-aqui')]);
  bad('texto'); bad(Array.from({ length: 11 }, () => a).map((x, i) => x + i));
  const arq = path.join(a, 'arquivo.txt'); fs.writeFileSync(arq, 'x'); bad([arq]);
  assert.throws(() => v.terminal({ id: 't1', project_id: 'p', name: 'x', cwd: '//servidor/x' }), e => e.code === 'INVALID');
});

test('tarefa isolada: validação do pedido de criar', () => {
  assert.deepEqual(v.taskCreate({ projectId: 'p1', name: 'login' }), { projectId: 'p1', name: 'login', copyEnv: true, installDeps: false, repoIdx: 0 });
  assert.equal(v.taskCreate({ projectId: 'p1', name: 'x', copyEnv: false, installDeps: true, repoIdx: 2 }).repoIdx, 2);
  for (const o of [null, {}, { projectId: 'p1', name: 'Ruim Nome' }, { projectId: '../x', name: 'ok' }, { projectId: 'p1', name: 'ok', repoIdx: 99 }]) assert.throws(() => v.taskCreate(o), e => e.code === 'INVALID');
  assert.equal(v.taskConclude({ commitMessage: 'oi' }).commitMessage, 'oi'); assert.equal(v.taskConclude(undefined).commitMessage, null);
  assert.throws(() => v.taskConclude({ commitMessage: 'x'.repeat(2001) }), e => e.code === 'INVALID');
});
