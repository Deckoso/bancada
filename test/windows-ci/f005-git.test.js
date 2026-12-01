'use strict';
// v1.0 win (T0.3 / F-005), SÓ no Windows (CI: windows-latest). No Windows, um nome solto ("git") é procurado PRIMEIRO na pasta
// atual do processo filho: um git.com / git.exe na raiz de um projeto baixado rodaria sozinho no "estado" da nuvem. A
// Bancada roda o git com a pasta atual = pasta do executável dela. Isca: cópia do whoami.exe do sistema, que imprime o
// usuário e não é git; se a Bancada a executasse, o estado do projeto sairia quebrado.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const WIN = process.platform === 'win32';
const opts = { skip: !WIN, timeout: 120000 };

function repoWithLure() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-f005-'));
  const dir = path.join(base, 'Projeto João');
  const git = (args, cwd = base) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  git(['init', '-q', dir]);
  git(['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'raiz']);
  fs.writeFileSync(path.join(dir, 'novo.txt'), 'arquivo novo\n');
  const whoami = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe');
  for (const n of ['git.com', 'git.exe']) { const f = path.join(dir, n); fs.copyFileSync(whoami, f); fs.chmodSync(f, 0o666); }   // a cópia herda "somente leitura": sem isso o rmSync dá EPERM
  return { base, dir };
}
// limpeza que nunca reprova o teste (o CI mostrou EPERM no rmSync, que escondia a asserção)
const cleanup = (base) => { try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.log('limpeza ignorada:', e.code); } };

test('controle: com a isca na pasta atual, "git" solto roda a isca (o ataque existe neste Windows)', opts, (t) => {
  const { base, dir } = repoWithLure();
  try {
    // a isca (whoami) recusa o argumento --version e sai com erro: é a PROVA de que ela rodou no lugar do git
    const r = spawnSync('git', ['--version'], { cwd: dir, encoding: 'utf8', windowsHide: true });
    t.diagnostic('status ' + r.status + ' stdout ' + JSON.stringify(r.stdout) + ' stderr ' + JSON.stringify(String(r.stderr).trim().slice(0, 120)));
    assert.doesNotMatch(String(r.stdout), /git version/, 'a isca rodou no lugar do git: é o que o F-005 descreve');
    const ok = spawnSync('git', ['--version'], { cwd: base, encoding: 'utf8', windowsHide: true });
    assert.match(String(ok.stdout), /git version/, 'controle do controle: fora da pasta da isca o git é o de verdade');
  } finally { cleanup(base); }
});

test('F-005: o estado do projeto com git.com/git.exe na raiz usa o git de verdade, não a isca', opts, async (t) => {
  const { base, dir } = repoWithLure();
  try {
    const { GitHub } = require('../../app/main/github');
    const gh = new GitHub({ win: true });
    const st = await gh.estadoDir(dir);
    t.diagnostic('estado: ' + JSON.stringify({ kind: st.kind, git: st.git, changed: st.changed, branch: st.branch }));
    assert.equal(st.ok, true);
    assert.equal(st.git, true, 'reconheceu o repositório');
    assert.notEqual(st.kind, 'erro'); assert.notEqual(st.kind, 'sem-git');
    assert.equal(st.changed, 3, 'viu os 3 arquivos novos (novo.txt e as duas iscas, que o git lista como não rastreados): quem respondeu foi o git de verdade');
    assert.ok(st.branch, 'sabe a branch');
  } finally { cleanup(base); }
});

test('F-005: o winget só roda pelo caminho absoluto (nunca "winget" solto com a pasta atual do projeto)', opts, () => {
  const { wingetPath } = require('../../app/main/win-health');
  const p = wingetPath();
  assert.ok(p === null || path.win32.isAbsolute(p), 'null ou absoluto: ' + p);
});

test('F-004: gitview, files e worktrees (outros módulos que rodam git) também não executam a isca', opts, async (t) => {
  const { base, dir } = repoWithLure();
  try {
    const gitview = require('../../app/main/gitview');
    const files = require('../../app/main/files');
    const st = await gitview.status(dir);
    t.diagnostic('gitview.status: ' + JSON.stringify({ git: st.git, files: st.files.map(f => f.path) }));
    assert.equal(st.git, true);
    assert.ok(st.files.some(f => f.path === 'novo.txt'), 'gitview viu o arquivo novo pelo git de verdade');
    const out = await files.git(dir, ['rev-parse', '--is-inside-work-tree']);
    assert.equal(String(out).trim(), 'true', 'files.git recebeu a resposta do git de verdade');
  } finally { cleanup(base); }
});
