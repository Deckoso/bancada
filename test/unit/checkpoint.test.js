'use strict';
// IA local (BP-2026-12-04-001 E4): foto invisível antes de cada pedido + Desfazer, sem mexer no git do usuário
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Checkpoints, PREFIX } = require('../../app/main/checkpoint');

function repo({ commit = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-ckpt-')));
  const g = (...a) => execFileSync('git', ['-C', root, ...a], { stdio: 'pipe' }).toString();
  g('init', '-q', '-b', 'main'); g('config', 'user.name', 'teste'); g('config', 'user.email', 'teste@exemplo.invalid');
  fs.writeFileSync(path.join(root, 'notas.txt'), 'original\n');
  fs.writeFileSync(path.join(root, '.gitignore'), 'segredo.env\n');
  if (commit) { g('add', '.'); g('commit', '-q', '-m', 'inicial'); }
  return { root, g, w: (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); }, r: (f) => fs.readFileSync(path.join(root, f), 'utf8') };
}
function gitState(g) {
  return { status: g('status', '--porcelain=v1', '-uall'), head: g('rev-parse', 'HEAD'), branch: g('branch', '--show-current'), stash: g('stash', 'list'), index: g('ls-files', '-s') };
}

test('repete a prova de 04/12: IA sobrescreve notas.txt e cria contador.py → Desfazer volta exatamente', () => {
  const { root, g, w, r } = repo();
  w('rascunho.txt', 'não commitado, do usuário\n');   // arquivo novo do usuário, ainda fora do git
  w('segredo.env', 'TOKEN=isca\n');                    // ignorado: nunca entra na foto nem é tocado
  g('add', 'rascunho.txt');                              // índice real com algo preparado
  const before = gitState(g);
  const ck = new Checkpoints();
  const s = ck.snapshot(root);
  assert.equal(s.git, true); assert.ok(s.ref.startsWith(PREFIX));
  assert.deepEqual(gitState(g), before, 'a foto não muda status, HEAD, branch, stash nem índice');
  // a "IA" faz estrago
  w('notas.txt', 'Python é uma linguagem incrível.\n');
  w('contador.py', 'print(1)\n');
  w('sub/novo.txt', 'x\n');
  fs.unlinkSync(path.join(root, 'rascunho.txt'));
  w('segredo.env', 'TOKEN=mudou\n');
  const d = ck.diff(root);
  const byPath = Object.fromEntries(d.files.map(f => [f.path, f.action]));
  assert.deepEqual(byPath, { 'notas.txt': 'voltar', 'contador.py': 'apagar', 'sub/novo.txt': 'apagar', 'rascunho.txt': 'recriar' });
  const res = ck.restore(root);
  assert.equal(res.ok, true); assert.ok(res.undoRef, 'guardou o "agora" para dar para refazer');
  assert.equal(r('notas.txt'), 'original\n');
  assert.equal(r('rascunho.txt'), 'não commitado, do usuário\n');
  assert.equal(fs.existsSync(path.join(root, 'contador.py')), false);
  assert.equal(fs.existsSync(path.join(root, 'sub', 'novo.txt')), false);
  assert.equal(r('segredo.env'), 'TOKEN=mudou\n', 'arquivo ignorado não é tocado');
  assert.deepEqual(gitState(g), before, 'depois do Desfazer o git do usuário está igual ao de antes');
  // refazer: voltar ao ponto "antes de desfazer"
  ck.restore(root, res.undoRef);
  assert.equal(r('notas.txt'), 'Python é uma linguagem incrível.\n');
  assert.equal(r('contador.py'), 'print(1)\n');
});

test('foto repetida sem mudança não cria ponto novo; guarda só os últimos N', () => {
  const { root, w } = repo();
  let t = 1000;
  const ck = new Checkpoints({ keep: 3, now: () => t });
  const a = ck.snapshot(root); const b = ck.snapshot(root);
  assert.equal(b.same, true); assert.equal(b.ref, a.ref);
  for (let i = 0; i < 5; i++) { t += 10; w('n.txt', String(i)); ck.snapshot(root); }
  const l = ck.list(root);
  assert.equal(l.length, 3); assert.ok(l[0].at > l[1].at);
});

test('repositório sem nenhum commit e pasta sem git', () => {
  const { root, w } = repo({ commit: false });
  const ck = new Checkpoints();
  ck.snapshot(root);
  w('notas.txt', 'estragado'); w('novo.txt', 'n');
  ck.restore(root);
  assert.equal(fs.readFileSync(path.join(root, 'notas.txt'), 'utf8'), 'original\n');
  assert.equal(fs.existsSync(path.join(root, 'novo.txt')), false);
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-semgit-'));
  assert.deepEqual(ck.snapshot(plain), { git: false });
  assert.equal(ck.status(plain).git, false);
  assert.equal(ck.init(plain).ok, true);
  assert.equal(ck.status(plain).git, true);
});

test('nome com espaço e acento; repositório com filtro clean fica pausado (o add rodaria o programa)', () => {
  const { root, g, w, r } = repo();
  const ck = new Checkpoints();
  w('pasta nova/ação 1.txt', 'v1'); g('add', '.'); g('commit', '-q', '-m', 'acento');
  ck.snapshot(root);
  w('pasta nova/ação 1.txt', 'v2');
  ck.restore(root);
  assert.equal(r('pasta nova/ação 1.txt'), 'v1');
  const mark = root + '-marca';
  g('config', 'filter.x.clean', `touch ${mark}`);
  fs.writeFileSync(path.join(root, '.gitattributes'), '* filter=x\n');
  assert.throws(() => ck.snapshot(root), e => e.code === 'GIT_PAUSED');
  assert.equal(fs.existsSync(mark), false);
});

test('projeto dentro de um repositório maior: o Desfazer só mexe na pasta do projeto', () => {
  const { root, g, w, r } = repo();
  w('proj/a.txt', 'a1'); w('vizinho/b.txt', 'b1'); g('add', '.'); g('commit', '-q', '-m', 'dois projetos');
  const ck = new Checkpoints();
  const proj = path.join(root, 'proj');
  ck.snapshot(proj);
  w('proj/a.txt', 'a2'); w('proj/novo.txt', 'n');
  w('vizinho/b.txt', 'b2'); w('vizinho/outro.txt', 'o');   // trabalho de outra pessoa/IA na pasta vizinha
  const d = ck.diff(proj);
  assert.deepEqual(d.files.map(f => f.path).sort(), ['proj/a.txt', 'proj/novo.txt']);
  ck.restore(proj);
  assert.equal(r('proj/a.txt'), 'a1');
  assert.equal(fs.existsSync(path.join(root, 'proj', 'novo.txt')), false);
  assert.equal(r('vizinho/b.txt'), 'b2', 'pasta vizinha intocada');
  assert.equal(r('vizinho/outro.txt'), 'o');
});

test('hooks do git do repositório não rodam no ponto de volta nem no Desfazer', () => {
  const { root, w } = repo();
  const mark = root + '-hook-rodou';
  for (const hk of ['post-checkout', 'reference-transaction', 'post-index-change']) {
    const f = path.join(root, '.git', 'hooks', hk); fs.writeFileSync(f, `#!/bin/sh\ntouch '${mark}'\n`); fs.chmodSync(f, 0o755);
  }
  const ck = new Checkpoints();
  ck.snapshot(root); w('notas.txt', 'mudou'); ck.restore(root);
  assert.equal(fs.existsSync(mark), false);
  w('nome *estranho?.txt', 'x'); ck.snapshot(root); w('nome *estranho?.txt', 'y'); ck.restore(root);
  assert.equal(fs.readFileSync(path.join(root, 'nome *estranho?.txt'), 'utf8'), 'x');
});
