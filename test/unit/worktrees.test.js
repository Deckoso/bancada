'use strict';
// v0.9 tarefa isolada (D1): repositório git temporário de verdade, sem rede e sem a config global do usuário.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
process.env.GIT_CONFIG_GLOBAL = os.devNull; process.env.GIT_CONFIG_NOSYSTEM = '1';
const { open } = require('../../app/main/db');
const { Worktrees, validName } = require('../../app/main/worktrees');

const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-wt-')));

function setup({ identity = true } = {}) {
  const root = tmp(); const repo = path.join(root, 'repo'); const data = path.join(root, 'dados');
  fs.mkdirSync(repo); fs.mkdirSync(data);
  sh(repo, 'init', '-q', '-b', 'main');
  if (identity) { sh(repo, 'config', 'user.email', 't@t.t'); sh(repo, 'config', 'user.name', 'T'); }
  sh(repo, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'um\ndois\ntres\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env*\nnode_modules/\n');
  sh(repo, 'add', '-A'); sh(repo, '-c', 'user.email=t@t.t', '-c', 'user.name=T', 'commit', '-q', '-m', 'inicio');
  const store = open(':memory:');
  const project = store.createProject({ name: 'Meu App', paths: [repo] });
  const wt = new Worktrees({ store, dir: path.join(data, 'worktrees') });
  return { root, repo, data, store, project, wt, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const commitIn = (dir, file, text, msg = 'mudou') => { fs.writeFileSync(path.join(dir, file), text); sh(dir, 'add', '-A'); sh(dir, '-c', 'user.email=t@t.t', '-c', 'user.name=T', 'commit', '-q', '-m', msg); };

test('nome da tarefa: só letras minúsculas, números e hífen', () => {
  for (const ok of ['a', 'login-novo', '1x', 'a'.repeat(40)]) assert.equal(validName(ok), ok);
  for (const bad of ['', 'A', '-x', 'a b', '../x', 'a/b', 'a'.repeat(41), 'ação', 'x;rm', null, 7, 'a\n']) assert.throws(() => validName(bad), e => e.code === 'INVALID', String(bad));
});

test('criar: branch tarefa/<nome>, worktree dentro da pasta da Bancada, .env copiado, PORT 3100+n', async () => {
  const c = setup();
  try {
    fs.writeFileSync(path.join(c.repo, '.env'), 'A=1\n');
    fs.writeFileSync(path.join(c.repo, '.env.local'), 'B=2\n');
    fs.writeFileSync(path.join(c.repo, '.env.grande'), Buffer.alloc(1024 * 1024 + 1));
    fs.writeFileSync(path.join(c.repo, 'segredo.txt'), 'não é .env');
    fs.mkdirSync(path.join(c.repo, 'node_modules', 'x'), { recursive: true });
    fs.writeFileSync(path.join(c.repo, 'node_modules', 'x', '.env'), 'NAO');
    fs.symlinkSync(path.join(c.repo, '.env'), path.join(c.repo, '.env.link'));
    const r = await c.wt.create(c.project, { name: 'login' });
    assert.equal(r.task.branch, 'tarefa/login'); assert.equal(r.task.base_branch, 'main'); assert.equal(r.task.port, 3100); assert.equal(r.task.status, 'active');
    assert.ok(r.task.path.startsWith(path.join(c.data, 'worktrees') + path.sep));
    assert.equal(sh(r.task.path, 'branch', '--show-current'), 'tarefa/login');
    assert.deepEqual(r.copied.sort(), ['.env', '.env.local']);
    assert.equal(fs.readFileSync(path.join(r.task.path, '.env'), 'utf8'), 'A=1\n');
    assert.ok(!fs.existsSync(path.join(r.task.path, '.env.grande')));
    assert.ok(!fs.existsSync(path.join(r.task.path, '.env.link')), 'link simbólico não é copiado');
    assert.ok(!fs.existsSync(path.join(r.task.path, 'segredo.txt')));
    assert.ok(!fs.existsSync(path.join(r.task.path, 'node_modules')));
    assert.equal(sh(r.task.path, 'status', '--porcelain'), '', 'os .env copiados continuam ignorados');
    const r2 = await c.wt.create(c.project, { name: 'outra' });
    assert.equal(r2.task.port, 3101);
    await assert.rejects(c.wt.create(c.project, { name: 'login' }), e => e.code === 'EXISTS');
    await assert.rejects(c.wt.create(c.project, { name: '../fora' }), e => e.code === 'INVALID');
    await c.wt.discard(r.task.id);
    assert.equal((await c.wt.create(c.project, { name: 'nova' })).task.port, 3100, 'porta liberada volta a ser usada');
  } finally { c.done(); }
});

test('criar recusa: pasta sem git, sem commit, branch solta, git com programa na config', async () => {
  const c = setup();
  try {
    const plain = path.join(c.root, 'plain'); fs.mkdirSync(plain);
    const p2 = c.store.createProject({ name: 'Sem git', paths: [plain] });
    await assert.rejects(c.wt.create(p2, { name: 'x' }), e => e.code === 'NOT_GIT');
    const empty = path.join(c.root, 'empty'); fs.mkdirSync(empty); sh(empty, 'init', '-q');
    await assert.rejects(c.wt.create(c.store.createProject({ name: 'Vazio', paths: [empty] }), { name: 'x' }), e => e.code === 'NO_COMMIT');
    await assert.rejects(c.wt.create(c.store.createProject({ name: 'Sem pasta', paths: [] }), { name: 'x' }), e => e.code === 'NO_DIR');
    sh(c.repo, 'checkout', '-q', '--detach');
    await assert.rejects(c.wt.create(c.project, { name: 'x' }), e => e.code === 'DETACHED');
    sh(c.repo, 'checkout', '-q', 'main');
    sh(c.repo, 'config', 'core.fsmonitor', 'touch /tmp/pwned');
    await assert.rejects(c.wt.create(c.project, { name: 'x' }), e => e.code === 'GIT_PAUSED');
  } finally { c.done(); }
});

test('hooks do repositório não rodam (criar nem juntar)', async () => {
  const c = setup();
  try {
    const marker = path.join(c.root, 'hook-rodou');
    for (const h of ['post-checkout', 'post-merge', 'pre-merge-commit', 'pre-commit', 'commit-msg']) {
      const f = path.join(c.repo, '.git', 'hooks', h); fs.writeFileSync(f, `#!/bin/sh\necho ${h} >> "${marker}"\n`, { mode: 0o755 });
    }
    const { task } = await c.wt.create(c.project, { name: 'h' });
    fs.writeFileSync(path.join(task.path, 'n.txt'), 'novo');
    const r = await c.wt.conclude(task.id, { commitMessage: 'salva' });
    assert.equal(r.merged, true);
    assert.ok(!fs.existsSync(marker), 'nenhum hook rodou');
  } finally { c.done(); }
});

test('concluir sem conflito: merge --no-ff local, limpa cópia e branch, nunca push', async () => {
  const c = setup();
  try {
    const { task } = await c.wt.create(c.project, { name: 'login' });
    fs.mkdirSync(path.join(task.path, 'node_modules'));                      // ignorado: não atrapalha a limpeza
    fs.writeFileSync(path.join(task.path, 'node_modules', 'm.js'), 'x');
    commitIn(task.path, 'b.txt', 'novo\n', 'feito na tarefa');
    commitIn(c.repo, 'c.txt', 'da principal\n', 'principal andou');           // a principal também andou (sem tocar nos mesmos arquivos)
    const sum = await c.wt.summary(task.id);
    assert.equal(sum.ahead, 1); assert.deepEqual(sum.files, [{ code: 'A', path: 'b.txt' }]); assert.deepEqual(sum.dirty, []); assert.match(sum.shortstat, /1 file changed/);
    const r = await c.wt.conclude(task.id);
    assert.equal(r.merged, true); assert.equal(r.base, 'main'); assert.equal(r.cleaned, true);
    assert.equal(sh(c.repo, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ').length, 3, 'commit de junção com 2 pais (--no-ff)');
    assert.equal(fs.readFileSync(path.join(c.repo, 'b.txt'), 'utf8'), 'novo\n');
    assert.ok(!fs.existsSync(task.path)); assert.equal(sh(c.repo, 'branch', '--list', 'tarefa/*'), '');
    assert.equal(c.store.getTask(task.id).status, 'done'); assert.deepEqual(c.store.listTasks(c.project.id), []);
    assert.equal(sh(c.repo, 'remote'), '', 'sem remoto: nada foi enviado');
  } finally { c.done(); }
});

test('concluir com mudanças não salvas: pede mensagem e salva antes de juntar; sem identidade no git usa a neutra', async () => {
  const c = setup({ identity: false });
  try {
    const { task } = await c.wt.create(c.project, { name: 'sujo' });
    fs.writeFileSync(path.join(task.path, 'novo.txt'), 'sem commit');
    fs.writeFileSync(path.join(task.path, 'a.txt'), 'um\nDOIS\ntres\n');
    const s = await c.wt.summary(task.id);
    assert.deepEqual(s.dirty.map(f => f.path).sort(), ['a.txt', 'novo.txt']);
    await assert.rejects(c.wt.conclude(task.id), e => e.code === 'DIRTY');
    assert.equal(c.store.getTask(task.id).status, 'active');
    const r = await c.wt.conclude(task.id, { commitMessage: 'Tarefa sujo' });
    assert.equal(r.merged, true);
    assert.equal(fs.readFileSync(path.join(c.repo, 'novo.txt'), 'utf8'), 'sem commit');
    assert.equal(fs.readFileSync(path.join(c.repo, 'a.txt'), 'utf8'), 'um\nDOIS\ntres\n');
  } finally { c.done(); }
});

test('concluir com conflito: avisa, desfaz o merge e não mexe em nada', async () => {
  const c = setup();
  try {
    const { task } = await c.wt.create(c.project, { name: 'briga' });
    commitIn(task.path, 'a.txt', 'um\nDA TAREFA\ntres\n', 'tarefa');
    commitIn(c.repo, 'a.txt', 'um\nDA PRINCIPAL\ntres\n', 'principal');
    const headBefore = sh(c.repo, 'rev-parse', 'HEAD');
    const r = await c.wt.conclude(task.id);
    assert.equal(r.merged, false); assert.equal(r.conflict, true); assert.deepEqual(r.files, ['a.txt']);
    assert.equal(sh(c.repo, 'rev-parse', 'HEAD'), headBefore);
    assert.equal(sh(c.repo, 'status', '--porcelain'), '', 'árvore principal limpa');
    assert.ok(!fs.existsSync(path.join(c.repo, '.git', 'MERGE_HEAD')));
    assert.equal(fs.readFileSync(path.join(c.repo, 'a.txt'), 'utf8'), 'um\nDA PRINCIPAL\ntres\n');
    assert.ok(fs.existsSync(task.path)); assert.equal(c.store.getTask(task.id).status, 'active');
    assert.equal(sh(c.repo, 'branch', '--list', 'tarefa/briga').includes('tarefa/briga'), true, 'a branch continua');
  } finally { c.done(); }
});

test('concluir recusa: principal em outra branch; sem mudança nenhuma', async () => {
  const c = setup();
  try {
    const { task } = await c.wt.create(c.project, { name: 'vazia' });
    const r0 = await c.wt.conclude(task.id);
    assert.equal(r0.merged, false); assert.equal(r0.empty, true);
    commitIn(task.path, 'b.txt', 'x');
    sh(c.repo, 'checkout', '-q', '-b', 'outra');
    await assert.rejects(c.wt.conclude(task.id), e => e.code === 'WRONG_BRANCH');
    assert.equal(c.store.getTask(task.id).status, 'active');
  } finally { c.done(); }
});

test('mudança local da principal que bloqueia o merge: erro claro, nada alterado', async () => {
  const c = setup();
  try {
    const { task } = await c.wt.create(c.project, { name: 'bloq' });
    commitIn(task.path, 'a.txt', 'um\ndois\nTAREFA\n');
    fs.writeFileSync(path.join(c.repo, 'a.txt'), 'edição não salva na principal\n');
    await assert.rejects(c.wt.conclude(task.id), e => e.code === 'MERGE_BLOCKED');
    assert.equal(fs.readFileSync(path.join(c.repo, 'a.txt'), 'utf8'), 'edição não salva na principal\n');
    assert.ok(!fs.existsSync(path.join(c.repo, '.git', 'MERGE_HEAD')));
  } finally { c.done(); }
});

test('descartar remove a cópia e a branch', async () => {
  const c = setup();
  try {
    const { task } = await c.wt.create(c.project, { name: 'lixo' });
    commitIn(task.path, 'b.txt', 'x');
    const r = await c.wt.discard(task.id);
    assert.equal(r.discarded, true);
    assert.ok(!fs.existsSync(task.path)); assert.equal(sh(c.repo, 'branch', '--list', 'tarefa/*'), '');
    assert.ok(!fs.existsSync(path.join(c.repo, 'b.txt')));
    assert.equal(c.store.getTask(task.id).status, 'discarded');
    await assert.rejects(c.wt.discard(task.id), e => e.code === 'NOT_FOUND');
  } finally { c.done(); }
});

test('órfã: pasta apagada à mão é detectada ao abrir (prune) e dá para descartar o registro', async () => {
  const c = setup();
  try {
    const a = (await c.wt.create(c.project, { name: 'some' })).task;
    const b = (await c.wt.create(c.project, { name: 'fica' })).task;
    fs.rmSync(a.path, { recursive: true, force: true });
    const orphans = await c.wt.prune();
    assert.deepEqual(orphans.map(t => t.name), ['some']);
    assert.equal(c.store.getTask(a.id).status, 'orphan'); assert.equal(c.store.getTask(b.id).status, 'active');
    assert.equal(sh(c.repo, 'worktree', 'list', '--porcelain').includes(a.path), false, 'git worktree prune rodou');
    await assert.rejects(c.wt.conclude(a.id), e => e.code === 'ORPHAN');
    await c.wt.discard(a.id);
    assert.equal(sh(c.repo, 'branch', '--list', 'tarefa/some'), '');
    assert.deepEqual(await c.wt.prune(), []);
  } finally { c.done(); }
});

test('caminho fora da pasta da Bancada é recusado (registro adulterado e link simbólico)', async () => {
  const c = setup();
  try {
    const fora = path.join(c.root, 'fora'); fs.mkdirSync(fora);
    const t = c.store.createTask({ project_id: c.project.id, name: 'ruim', branch: 'tarefa/ruim', path: fora, base_branch: 'main', port: 3100 });
    for (const op of ['summary', 'conclude', 'discard']) await assert.rejects(c.wt[op](t.id), e => e.code === 'PATH_DENIED', op);
    assert.ok(fs.existsSync(fora));
    // link simbólico dentro da pasta da Bancada apontando para fora
    fs.mkdirSync(path.join(c.data, 'worktrees'), { recursive: true });
    fs.symlinkSync(fora, path.join(c.data, 'worktrees', 'link'));
    const t2 = c.store.createTask({ project_id: c.project.id, name: 'link', branch: 'tarefa/link', path: path.join(c.data, 'worktrees', 'link'), base_branch: 'main', port: 3101 });
    await assert.rejects(c.wt.discard(t2.id), e => e.code === 'PATH_DENIED');
    // a própria pasta da Bancada também não vale
    const t3 = c.store.createTask({ project_id: c.project.id, name: 'raiz', branch: 'tarefa/raiz', path: path.join(c.data, 'worktrees'), base_branch: 'main', port: 3102 });
    await assert.rejects(c.wt.discard(t3.id), e => e.code === 'PATH_DENIED');
    // branch adulterada no registro
    const t4 = c.store.createTask({ project_id: c.project.id, name: 'br', branch: 'main', path: path.join(c.data, 'worktrees', 'p', 'br'), base_branch: 'main', port: 3103 });
    await assert.rejects(c.wt.discard(t4.id), e => e.code === 'INVALID');
    assert.equal(sh(c.repo, 'branch', '--list', 'main').includes('main'), true);
  } finally { c.done(); }
});

test('db: tarefas, porta livre e terminais da tarefa', () => {
  const s = open(':memory:');
  const p = s.createProject({ name: 'P' });
  const mk = (n, port) => s.createTask({ project_id: p.id, name: n, branch: 'tarefa/' + n, path: '/x/' + n, base_branch: 'main', port });
  assert.equal(s.nextTaskPort(), 3100);
  const a = mk('a', s.nextTaskPort()); const b = mk('b', s.nextTaskPort());
  assert.deepEqual([a.port, b.port], [3100, 3101]);
  s.setTaskStatus(a.id, 'done'); assert.equal(s.nextTaskPort(), 3100);
  assert.deepEqual(s.listTasks(p.id).map(t => t.name), ['b']);
  assert.equal(s.taskByPath('/x/b').id, b.id); assert.equal(s.taskByPath('/x/a'), null);
  s.saveTerminal({ id: 't1', project_id: p.id, name: 'claude', cwd: '/x/b', startup: 'bancada:claude' });
  assert.deepEqual(s.terminalsByCwd('/x/b').map(t => t.id), ['t1']);
});

test('instalar dependências: só diz qual comando (o terminal da tarefa roda); sem package.json, nada', async () => {
  const { depsCommand } = require('../../app/main/worktrees');
  const c = setup();
  try {
    const r0 = await c.wt.create(c.project, { name: 'sem-node', installDeps: true });
    assert.equal(r0.installCommand, null);
    commitIn(c.repo, 'package.json', '{}'); 
    const r1 = await c.wt.create(c.project, { name: 'com-node', installDeps: true });
    assert.equal(r1.installCommand, 'npm install');
    assert.equal((await c.wt.create(c.project, { name: 'nao-pediu' })).installCommand, null);
    const d = tmp(); fs.writeFileSync(path.join(d, 'package.json'), '{}');
    assert.equal(depsCommand(d), 'npm install');
    fs.writeFileSync(path.join(d, 'yarn.lock'), ''); assert.equal(depsCommand(d), 'yarn install');
    fs.writeFileSync(path.join(d, 'pnpm-lock.yaml'), ''); assert.equal(depsCommand(d), 'pnpm install');
    fs.rmSync(d, { recursive: true, force: true });
  } finally { c.done(); }
});
