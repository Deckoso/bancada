'use strict';
// git automático só em repositório cuja config local não pede para rodar programa
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const gs = require('../../app/main/git-safe');
const git = require('../../app/main/git');
const gitview = require('../../app/main/gitview');
const files = require('../../app/main/files');

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-gitsafe-'));
  const g = (...a) => execFileSync('git', ['-C', root, ...a], { stdio: 'pipe' });
  g('init', '-q', '-b', 'main'); g('config', 'user.name', 'teste'); g('config', 'user.email', 'teste@exemplo.invalid');
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n'); g('add', '.'); g('commit', '-q', '-m', 'inicial');
  return { root, g, mark: path.join(root, '..', path.basename(root) + '-marca') };
}

test('leitor da config: seções, subseções, chave sozinha, continuação e comentários', () => {
  const kv = gs.parseConfig('[core]\n\tpager = less # c\n\tfsmonitor\n[filter "X"]\n  Clean = a \\\n b\n[diff.y]\n textconv=z\n; nada = 1\n[include] path = ../o.cfg\n');
  const keys = kv.map(x => x.key);
  assert.deepEqual(keys, ['core.pager', 'core.fsmonitor', 'filter.x.clean', 'diff.y.textconv', 'include.path']);
  assert.equal(kv[2].value.replace(/\s+/g, ' '), 'a b');
  assert.equal(gs.isRisky('core.fsmonitor', null), false, 'fsmonitor = true é o do próprio git');
  assert.equal(gs.isRisky('core.fsmonitor', 'false'), false);
  assert.equal(gs.isRisky('core.fsmonitor', '/x/y'), true);
  for (const k of ['filter.lfs.smudge', 'filter.a.process', 'gpg.program', 'gpg.ssh.program', 'core.sshcommand', 'core.pager', 'core.editor',
    'diff.external', 'diff.a.textconv', 'diff.a.command', 'merge.a.driver', 'core.hookspath', 'credential.helper', 'credential.https://x.helper',
    'uploadpack.packobjectshook', 'include.path', 'includeif.gitdir:/x/.path']) assert.equal(gs.isRisky(k, 'x'), true, k);
  for (const k of ['core.autocrlf', 'user.name', 'remote.origin.url', 'branch.main.remote', 'diff.a.binary']) assert.equal(gs.isRisky(k, 'x'), false, k);
});

test('repositório comum: git automático funciona; com programa na config: pausado e nada roda', async () => {
  const { root, g, mark } = repo();
  assert.equal(gs.check(root).ok, true);
  fs.appendFileSync(path.join(root, 'a.txt'), 'b\n');
  const s = await git.status(root);
  assert.equal(s.branch, 'main'); assert.equal(s.changed, 1); assert.ok(!s.paused);
  // agora a config ganha um filtro que criaria um marcador (nunca deve rodar)
  fs.writeFileSync(path.join(root, '.gitattributes'), '*.txt filter=x\n');
  g('config', 'filter.x.clean', `touch "${mark}"; cat`);
  const st = await git.status(root);
  assert.equal(st.paused, true); assert.equal(st.reason, gs.PAUSED_MSG);
  const v = await gitview.status(root);
  assert.equal(v.paused, true); assert.equal(v.git, false);
  assert.equal((await gitview.diff(root, 'a.txt')).note, gs.PAUSED_MSG);
  await assert.rejects(gitview.commit(root, ['a.txt'], 'x'), (e) => e.code === 'GIT_PAUSED');
  const l = await files.list(root, '');
  assert.equal(l.git, false, 'árvore pela leitura da pasta');
  assert.equal(fs.existsSync(mark), false, 'o programa da config nunca rodou');
  // cache: tirar a chave libera de novo (mtime/tamanho do config mudam)
  g('config', '--unset', 'filter.x.clean');
  assert.equal(gs.check(root).ok, true);
  assert.equal((await git.status(root)).branch, 'main');
});

test('include, config.worktree, subpasta do projeto e .git em arquivo (worktree) também contam', () => {
  const { root, g } = repo();
  const outro = path.join(root, '..', path.basename(root) + '-inc.cfg');
  fs.writeFileSync(outro, '[core]\n\tpager = algo\n');
  g('config', 'include.path', outro);
  const r = gs.check(root);
  assert.equal(r.ok, false);
  assert.ok(r.keys.includes('core.pager') && r.keys.includes('include.path'), r.keys.join());
  fs.mkdirSync(path.join(root, 'sub'));
  assert.equal(gs.check(path.join(root, 'sub')).ok, false, 'projeto numa subpasta do repositório');
  g('config', '--unset', 'include.path');
  assert.equal(gs.check(root).ok, true);
  // worktree: .git é um arquivo "gitdir:"; a config comum vem do repositório principal
  const wt = root + '-wt';
  g('worktree', 'add', '-q', wt);
  assert.equal(gs.check(wt).ok, true);
  g('config', 'core.sshCommand', 'x');
  assert.equal(gs.check(wt).ok, false);
  assert.equal(gs.check(path.join(os.tmpdir(), 'nao-existe-' + Date.now())).ok, true, 'fora de repositório: nada a pausar');
});

test('include por caminho de rede: nunca abre, já pausa', () => {
  const { root } = repo();
  fs.appendFileSync(path.join(root, '.git', 'config'), '[include]\n\tpath = //servidor/compartilhada/x.cfg\n');
  const r = gs.check(root);
  assert.equal(r.ok, false);
  assert.ok(r.keys.some(k => /caminho de rede/.test(k)));
});

// pentest 2026-11-30 (F-003): lista de chaves incompleta — remote "ext::<comando>" liberado por protocol.ext.allow rodava no
// fetch automático do quadro Nuvem; gpg.ssh.defaultKeyCommand rodava no commit da tarefa isolada (que desliga hooks)
test('protocol.ext.allow + remote ext:: e gpg.ssh.defaultKeyCommand: pausado, e o -c do SAFE_GIT barra o ext:: mesmo assim', async () => {
  const { root, g, mark } = repo();
  const prog = path.join(path.dirname(mark), path.basename(mark) + '.sh');
  fs.writeFileSync(prog, `#!/bin/sh\ntouch "${mark}"\n`, { mode: 0o755 });
  g('config', 'protocol.ext.allow', 'always');
  g('remote', 'add', 'origin', `ext::${prog}`);
  const r = gs.check(root);
  assert.equal(r.ok, false); assert.ok(r.keys.includes('protocol.ext.allow'), r.keys.join());
  const { GitHub } = require('../../app/main/github');
  const st = await new GitHub({}).estadoDir(root, { fetch: true, force: true });
  assert.equal(st.paused, true);
  // defesa extra: mesmo que a trava falhasse, o SAFE_GIT proíbe o transporte ext::
  try { execFileSync('git', [...gs.SAFE_GIT, '-C', root, 'fetch', '-q', 'origin'], { stdio: 'pipe' }); } catch {}
  assert.equal(fs.existsSync(mark), false, 'o comando do remote ext:: nunca rodou');
  g('config', '--unset', 'protocol.ext.allow');
  for (const k of ['gpg.ssh.defaultkeycommand', 'gpg.x509.program', 'difftool.a.cmd', 'mergetool.a.cmd', 'protocol.allow', 'protocol.file.allow'])
    assert.equal(gs.isRisky(k, 'x'), true, k);
  assert.equal(gs.isRisky('submodule.a.update', '!touch x'), true);
  assert.equal(gs.isRisky('submodule.a.update', 'rebase'), false);
});

// pentest 2026-11-30 (F-002): a trava procurava o repositório de um jeito e o git de outro — conferia a config errada
// cópia recursiva simples (o fs.cpSync do Electron falhou no runner do GitHub com ENOENT em .git/objects)
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const a = path.join(src, e.name), b = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(a, b); else if (e.isFile()) fs.copyFileSync(a, b);
  }
}

test('descoberta igual à do git: .git vazio (o git sobe ao pai), .git/commondir e pasta que é um repositório bare', async () => {
  // A: projeto numa subpasta com .git vazio; a config que vale é a do pai
  const a = repo();
  fs.writeFileSync(path.join(a.root, '.gitattributes'), '* filter=b\n');
  const app = path.join(a.root, 'app'); fs.mkdirSync(app); fs.writeFileSync(path.join(app, 'x.txt'), 'x\n');
  a.g('add', '-A'); a.g('commit', '-q', '-m', 'app'); fs.mkdirSync(path.join(app, '.git'));
  a.g('config', 'filter.b.clean', `touch "${a.mark}"; cat`);
  assert.equal(gs.check(app).ok, false, '.git vazio: o git usa o .git do pai');
  fs.appendFileSync(path.join(app, 'x.txt'), 'y\n'); await git.status(app);
  assert.equal(fs.existsSync(a.mark), false);
  // C: .git/commondir aponta outra pasta, cuja config o git lê
  const c = repo(); const gd = path.join(c.root, '.git'); fs.mkdirSync(path.join(gd, 'esc'));
  for (const f of ['HEAD', 'config', 'objects', 'refs']) fs.cpSync(path.join(gd, f), path.join(gd, 'esc', f), { recursive: true });
  fs.writeFileSync(path.join(gd, 'commondir'), 'esc\n');
  c.g('config', '--file', path.join(gd, 'esc', 'config'), 'core.pager', 'x');
  assert.equal(gs.check(c.root).ok, false, 'commondir: a config de verdade é a de .git/esc');
  // B: a pasta do projeto é um gitdir (bare + core.worktree): com o SAFE_GIT o git não a trata como repositório
  const b = repo(); const bare = b.root + '-bare';
  copyDir(path.join(b.root, '.git'), bare); fs.cpSync(path.join(b.root, 'a.txt'), path.join(bare, 'a.txt'));
  execFileSync('git', ['--git-dir=' + bare, 'config', 'core.bare', 'false']); execFileSync('git', ['--git-dir=' + bare, 'config', 'core.worktree', '.']);
  fs.writeFileSync(path.join(bare, '.gitattributes'), '* filter=c\n');
  execFileSync('git', ['--git-dir=' + bare, 'config', 'filter.c.clean', `touch "${b.mark}"; cat`]);
  await git.status(bare); await gitview.status(bare);
  assert.equal(fs.existsSync(b.mark), false, 'repositório bare embutido: nada roda');
  // repositório comum segue normal
  assert.equal(gs.check(repo().root).ok, true);
});

// pentest 2026-11-30 (F-001): o leitor de texto divergia do git — comentário terminado em "\" escondia a chave seguinte
test('a config é lida pelo próprio git: comentário terminado em barra invertida não esconde a chave', async () => {
  const { root, mark } = repo();
  fs.writeFileSync(path.join(root, '.gitattributes'), '*.txt filter=a\n');
  fs.appendFileSync(path.join(root, '.git', 'config'), `[filter "a"]\n# nota \\\n\tclean = touch "${mark}"; cat\n[core]\n; \\\n\tpager = x\n`);
  assert.equal(gs.parseConfig(fs.readFileSync(path.join(root, '.git', 'config'), 'utf8')).some(k => k.key === 'filter.a.clean'), false, 'o leitor de texto sozinho não vê');
  const r = gs.check(root);
  assert.equal(r.ok, false); assert.ok(r.keys.includes('filter.a.clean') && r.keys.includes('core.pager'), r.keys.join());
  fs.appendFileSync(path.join(root, 'a.txt'), 'b\n'); await git.status(root); await files.list(root, '');
  assert.equal(fs.existsSync(mark), false, 'o filtro nunca rodou');
});

// pentest 2026-11-30 (F-004): o git status entra nos submódulos e usa a config de cada um, que a trava não olhava
test('submódulo com programa na config dele: pausado e nada roda', async () => {
  const sub = repo(); fs.writeFileSync(path.join(sub.root, '.gitattributes'), '* filter=x\n'); fs.writeFileSync(path.join(sub.root, 'f.txt'), 'hi\n');
  sub.g('add', '.'); sub.g('commit', '-q', '-m', 's');
  const { root, g, mark } = repo();
  g('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub.root, 'sub'); g('commit', '-q', '-m', 'p');
  assert.equal(gs.check(root).ok, true, 'submódulo comum: segue normal');
  execFileSync('git', ['config', '--file', path.join(root, '.git', 'modules', 'sub', 'config'), 'filter.x.clean', `touch "${mark}"; cat`]);
  const r = gs.check(root);
  assert.equal(r.ok, false); assert.ok(r.keys.some(k => /^submódulo sub: filter\.x\.clean$/.test(k)), r.keys.join());
  const f = path.join(root, 'sub', 'f.txt'); const st = fs.statSync(f); fs.writeFileSync(f, 'ho\n'); fs.utimesSync(f, st.atime, new Date(Date.now() + 5000));
  await git.status(root); await gitview.status(root);
  assert.equal(fs.existsSync(mark), false, 'o filtro do submódulo nunca rodou');
});
