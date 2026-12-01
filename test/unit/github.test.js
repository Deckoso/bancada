'use strict';
// E11 — GitHub sem confusão. Repositório "remoto" bare em pasta temporária; o `gh` é um executável FALSO no PATH de teste
// (nunca a conta real, nunca rede, nunca ~/.gitconfig do computador).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
const G = require('../../app/main/github');

const tmp = (p = 'gh-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, env: { ...GITENV }, encoding: 'utf8' });
const GITENV = { PATH: '/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin', HOME: os.tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t.t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t.t' };

// gh falso: guarda os argumentos recebidos em $FAKE_LOG e responde o que o teste preparou em $FAKE_DIR
function fakeGh(binDir) {
  fs.mkdirSync(binDir, { recursive: true });
  const f = path.join(binDir, 'gh');
  fs.writeFileSync(f, `#!/bin/sh
echo "$*" >> "$FAKE_LOG"
case "$1 $2" in
  "--version "*) echo "gh version 9.9.9 (2026-01-01)";;
  "auth status") if [ -f "$FAKE_DIR/auth" ]; then cat "$FAKE_DIR/auth"; grep -q "Logged in" "$FAKE_DIR/auth" && exit 0; fi; echo "You are not logged into any GitHub hosts. To log in, run: gh auth login" >&2; exit 1;;
  "auth switch") exit 0;;
  "auth setup-git") exit 0;;
  "api user") printf '123\\nbob\\n';;
  "repo list") cat "$FAKE_DIR/repos.json";;
  "repo clone") git clone -q "$FAKE_REMOTE" "$4";;
  "repo create") shift; src=""; while [ $# -gt 0 ]; do [ "$1" = "--source" ] && src="$2"; shift; done
     git -C "$src" remote add origin "$FAKE_REMOTE" && git -C "$src" push -q -u origin HEAD;;
  *) echo "gh falso: comando nao previsto: $*" >&2; exit 2;;
esac
`, { mode: 0o755 });
}
const AUTH_TWO = `github.com
  ✓ Logged in to github.com account bob (keyring)
  - Active account: true
  - Git operations protocol: https
  - Token: gho_************************************
  - Token scopes: 'repo', 'read:org'

  ✓ Logged in to github.com account empresa-x (keyring)
  - Active account: false
  - Git operations protocol: https
  - Token: gho_************************************
`;

function lab({ logged = true } = {}) {
  const root = tmp(); const bin = path.join(root, 'bin'); const fake = path.join(root, 'fake'); const home = path.join(root, 'home');
  fs.mkdirSync(fake); fs.mkdirSync(home); fakeGh(bin);
  const bare = path.join(root, 'nuvem.git'); sh(root, 'init', '-q', '--bare', '-b', 'main', bare);
  if (logged) fs.writeFileSync(path.join(fake, 'auth'), AUTH_TWO);
  const log = path.join(root, 'gh.log'); fs.writeFileSync(log, '');
  const projects = new Map();
  const store = { getProject: (id) => projects.get(id) || null };
  const env = () => ({ ...GITENV, PATH: `${bin}:/usr/bin:/bin`, HOME: home, GH_CONFIG_DIR: path.join(root, 'ghcfg'), FAKE_DIR: fake, FAKE_LOG: log, FAKE_REMOTE: bare });
  const gh = new G.GitHub({ store, env, home, win: false, brew: null, projectsRoot: () => path.join(root, 'Bancada') });
  const work = (name = 'proj') => { const d = path.join(root, name); fs.mkdirSync(d); sh(d, 'init', '-q', '-b', 'main'); projects.set(name, { id: name, paths: [d] }); return d; };
  const add = (d, name, text = 'x') => { fs.mkdirSync(path.dirname(path.join(d, name)), { recursive: true }); fs.writeFileSync(path.join(d, name), text); };
  const commit = (d, msg = 'm') => { sh(d, 'add', '-A'); sh(d, 'commit', '-q', '-m', msg); };
  // um projeto já ligado à nuvem, com 1 versão mandada
  const linked = (name = 'proj') => { const d = work(name); add(d, 'index.html', 'a'); commit(d, 'primeira'); sh(d, 'remote', 'add', 'origin', bare); sh(d, 'push', '-q', '-u', 'origin', 'main'); return d; };
  // outra pessoa/computador manda uma versão para a nuvem
  const outro = (file = 'outro.txt', text = 'o') => { const o = path.join(root, 'outro-' + Math.random().toString(36).slice(2)); sh(root, 'clone', '-q', bare, o); add(o, file, text); commit(o, 'do outro'); sh(o, 'push', '-q'); return o; };
  return { root, bare, gh, work, add, commit, linked, outro, fake, log, projects, env, home, calls: () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) };
}

// ---------- funções puras ----------
test('sugerirMensagem: simples, só pelos nomes dos arquivos', () => {
  assert.equal(G.sugerirMensagem([]), '');
  assert.equal(G.sugerirMensagem([{ path: 'src/a.js', code: 'M' }]), 'Atualiza a.js');
  assert.equal(G.sugerirMensagem([{ path: 'a.js', code: '?' }, { path: 'b.css', code: '?' }]), 'Adiciona a.js e b.css');
  assert.equal(G.sugerirMensagem([{ path: 'a', code: 'D' }]), 'Remove a');
  assert.match(G.sugerirMensagem([{ path: 'a', code: 'M' }, { path: 'b', code: 'M' }, { path: 'c', code: 'D' }]), /^Atualiza 3 arquivos/);
  assert.ok(G.sugerirMensagem([{ path: 'x'.repeat(200), code: 'M' }]).length <= 72);
});

test('redact e parseRemoteUrl: nunca devolve senha/token de URL', () => {
  assert.equal(G.redact('fatal: https://bob:ghp_abcdefghijklmnopqrstuv@github.com/a/b'), 'fatal: https://github.com/a/b');
  assert.equal(G.redact('token gho_abcdefghijklmnopqrstuvwxyz'), 'token [removido]');
  const r = G.parseRemoteUrl('https://bob:segredo@github.com/bob/meu-site.git');
  assert.deepEqual([r.url, r.isGithub, r.slug], ['https://github.com/bob/meu-site.git', true, 'bob/meu-site']);
  assert.equal(G.parseRemoteUrl('git@github.com:bob/x.git').slug, 'bob/x');
  assert.equal(G.parseRemoteUrl('https://gitlab.com/a/b').isGithub, false);
  assert.equal(G.parseRemoteUrl(''), null);
});

test('parseGhAuth: contas e ativa; a linha do token nunca passa', () => {
  const a = G.parseGhAuth(AUTH_TWO);
  assert.deepEqual(a, [{ login: 'bob', active: true, ok: true }, { login: 'empresa-x', active: false, ok: true }]);
  assert.ok(!JSON.stringify(a).includes('gho_'));
  assert.deepEqual(G.parseGhAuth('github.com\n  X Failed to log in to github.com account zed (keyring)\n  - Active account: true\n'), [{ login: 'zed', active: true, ok: false }]);
  assert.deepEqual(G.parseGhAuth('Logged in to github.com as ana (oauth_token)'), [{ login: 'ana', active: true, ok: true }]);
  assert.deepEqual(G.parseGhAuth('You are not logged into any GitHub hosts.'), []);
});

test('nomes: repositório e slug validados; segredos reconhecidos', () => {
  for (const ok of ['meu-site', 'a.b_c', 'A1']) assert.ok(G.nomeRepoValido(ok), ok);
  for (const bad of ['', '..', '.', 'a b', 'a/b', '-x', 'x.git', 'ação', 'a'.repeat(101), '$(x)', 'a;b']) assert.ok(!G.nomeRepoValido(bad), bad);
  assert.ok(G.slugValido('bob/meu-site')); assert.ok(!G.slugValido('bob/../x')); assert.ok(!G.slugValido('bob')); assert.ok(!G.slugValido('b/o/b'));
  assert.deepEqual(G.arquivosSecretos([{ path: '.env' }, { path: 'a/.env.local' }, { path: '.env.example' }, { path: 'x/id_rsa' }, { path: 'k.pem' }, { path: 'index.html' }]), ['.env', 'a/.env.local', 'x/id_rsa', 'k.pem']);
});

test('release fixo do gh: HTTPS do cli/cli e SHA-256 de 64 hex', () => {
  assert.match(G.GH_RELEASE.base, /^https:\/\/github\.com\/cli\/cli\/releases\/download\/v\d/);
  for (const k of ['arm64', 'x64']) { assert.match(G.GH_RELEASE.mac[k].sha256, /^[0-9a-f]{64}$/); assert.ok(G.GH_RELEASE.mac[k].file.includes(G.GH_RELEASE.version)); }
});

// ---------- estado ----------
test('estado: sem git · sem nuvem · tudo guardado · mudanças · falta mandar · novidade · divergiu', async () => {
  const L = lab();
  const d = path.join(L.root, 'solto'); fs.mkdirSync(d); L.projects.set('solto', { id: 'solto', paths: [d] });
  assert.equal((await L.gh.estado('solto')).kind, 'sem-git');
  assert.equal((await L.gh.estado('solto')).canCriar, true);

  const w = L.work('w'); L.add(w, 'a.txt'); L.commit(w);
  let s = await L.gh.estado('w'); assert.equal(s.kind, 'sem-nuvem'); assert.equal(s.remote, null); assert.equal(s.label, 'Sem nuvem ainda');

  const p = L.linked('p');
  s = await L.gh.estado('p'); assert.equal(s.kind, 'tudo-guardado'); assert.equal(s.label, 'Tudo guardado na nuvem'); assert.equal(s.branch, 'main'); assert.match(s.hash, /^[0-9a-f]{7}$/);
  assert.equal(s.remote.name, 'origin'); assert.equal(s.canGuardar, false); assert.equal(s.canMandar, false);

  L.add(p, 'novo.txt'); L.add(p, 'index.html', 'b');
  s = await L.gh.estado('p'); assert.equal(s.kind, 'mudancas'); assert.equal(s.label, '2 mudanças só neste computador'); assert.equal(s.changed, 2); assert.equal(s.canGuardar, true);
  assert.ok(s.mensagemSugerida.length > 0);

  L.commit(p);
  s = await L.gh.estado('p'); assert.equal(s.kind, 'para-mandar'); assert.equal(s.ahead, 1); assert.equal(s.canMandar, true);

  sh(p, 'push', '-q'); L.outro();
  s = await L.gh.estado('p'); assert.equal(s.kind, 'tudo-guardado', 'sem fetch não enxerga a novidade (só lê o local)');
  s = await L.gh.estado('p', { fetch: true }); assert.equal(s.kind, 'novidade'); assert.equal(s.behind, 1); assert.equal(s.label, 'Tem novidade na nuvem'); assert.equal(s.canTrazer, true);

  L.add(p, 'meu.txt'); L.commit(p);
  s = await L.gh.estado('p'); assert.equal(s.kind, 'divergiu');
});

test('estado: branch nunca mandado (sem upstream) conta como "falta mandar"', async () => {
  const L = lab(); const w = L.work('w'); L.add(w, 'a'); L.commit(w); sh(w, 'remote', 'add', 'origin', L.bare);
  const s = await L.gh.estado('w'); assert.equal(s.kind, 'para-mandar'); assert.equal(s.canMandar, true); assert.equal(s.upstream, null);
});

test('fetch: no máximo 1x por minuto e nunca dois ao mesmo tempo; offline não vira erro', async () => {
  const L = lab(); const p = L.linked('p'); L.outro();
  const [a, b] = await Promise.all([L.gh.estado('p', { fetch: true }), L.gh.estado('p', { fetch: true })]);
  assert.equal(a.behind, 1); assert.equal(b.ok, true);
  L.outro('o2.txt');
  const c = await L.gh.estado('p', { fetch: true }); assert.equal(c.behind, 1, 'segundo fetch dentro de 1 min é pulado');
  // nuvem sumiu: estado continua, marcado offline
  const L2 = lab(); const q = L2.linked('q'); sh(q, 'remote', 'set-url', 'origin', path.join(L2.root, 'nao-existe.git'));
  const s = await L2.gh.estado('q', { fetch: true }); assert.equal(s.ok, true); assert.equal(s.offline, true); assert.equal(s.kind, 'tudo-guardado');
});

test('estado: pasta com programa na config do .git fica pausada (git-safe) e nada é escrito', async () => {
  const L = lab(); const p = L.linked('p');
  fs.appendFileSync(path.join(p, '.git', 'config'), '\n[core]\n\tfsmonitor = /tmp/evil.sh\n');
  L.add(p, 'x.txt');
  const s = await L.gh.estado('p'); assert.equal(s.kind, 'pausado'); assert.equal(s.paused, true);
  const g = await L.gh.guardar('p', 'oi'); assert.equal(g.ok, false); assert.equal(g.code, 'GIT_PAUSED');
  assert.equal((await L.gh.mandar('p')).code, 'GIT_PAUSED');
  assert.equal(sh(p, '-c', 'core.fsmonitor=false', 'rev-list', '--count', 'HEAD').trim(), '1');
});

test('projeto sem pasta / pasta de rede / projeto que não existe', async () => {
  const L = lab(); L.projects.set('sp', { id: 'sp', paths: [] }); L.projects.set('rede', { id: 'rede', paths: ['//servidor/pasta'] });
  assert.equal((await L.gh.estado('sp')).code, 'SEM_PASTA'); assert.equal((await L.gh.estado('rede')).code, 'SEM_PASTA'); assert.equal((await L.gh.estado('zzz')).code, 'SEM_PROJETO');
});

// ---------- guardar ----------
test('guardar: nada mudado não cria versão vazia; mensagem vazia usa a sugestão; mensagem editada vale', async () => {
  const L = lab(); const p = L.linked('p');
  const n = await L.gh.guardar('p', 'qualquer'); assert.equal(n.ok, true); assert.equal(n.nada, true);
  assert.equal(sh(p, 'rev-list', '--count', 'HEAD').trim(), '1');
  L.add(p, 'pagina.html', 'x');
  const g = await L.gh.guardar('p', '   '); assert.equal(g.ok, true); assert.match(g.hash, /^[0-9a-f]+$/);
  assert.equal(sh(p, 'log', '-1', '--format=%s').trim(), 'Adiciona pagina.html');
  assert.equal(g.estado.kind, 'para-mandar');
  L.add(p, 'b.html', 'y');
  const g2 = await L.gh.guardar('p', 'Meu título\n\nMais $(echo perigo) `x`'); assert.equal(g2.ok, true);
  assert.equal(sh(p, 'log', '-1', '--format=%B').trim(), 'Meu título\n\nMais $(echo perigo) `x`');
});

test('guardar: arquivo com cara de senha trava até a pessoa confirmar', async () => {
  const L = lab(); const p = L.linked('p'); L.add(p, '.env', 'KEY=1'); L.add(p, 'a.txt');
  const g = await L.gh.guardar('p', 'x'); assert.equal(g.ok, false); assert.equal(g.code, 'SEGREDO'); assert.deepEqual(g.arquivos, ['.env']); assert.ok(g.ajuda.includes('.gitignore'));
  assert.equal(sh(p, 'rev-list', '--count', 'HEAD').trim(), '1');
  assert.equal((await L.gh.guardar('p', 'x', { ignorarSegredos: true })).ok, true);
});

test('guardar: sem nome/e-mail no git usa o endereço privado do GitHub (nada gravado na config)', async () => {
  const L = lab(); const p = L.linked('p');
  const env0 = L.env; L.gh.envFn = () => { const e = env0(); for (const k of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL']) delete e[k]; return e; };
  L.add(p, 'z.txt'); const g = await L.gh.guardar('p', 'sem identidade'); assert.equal(g.ok, true, JSON.stringify(g));
  assert.equal(sh(p, 'log', '-1', '--format=%an <%ae>').trim(), 'bob <123+bob@users.noreply.github.com>');
  assert.equal(execFileSyncSafe(p, ['config', '--local', 'user.email']), '');
});
function execFileSyncSafe(cwd, args) { try { return execFileSync('git', args, { cwd, env: GITENV, encoding: 'utf8' }).trim(); } catch { return ''; } }

test('guardar: duas chamadas ao mesmo tempo no mesmo projeto — uma espera/recusa', async () => {
  const L = lab(); const p = L.linked('p'); L.add(p, 'a.txt');
  const [a, b] = await Promise.all([L.gh.guardar('p', 'um'), L.gh.guardar('p', 'dois')]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]); assert.equal([a, b].find(x => !x.ok).code, 'OCUPADO');
  assert.equal(sh(p, 'rev-list', '--count', 'HEAD').trim(), '2');
});

// ---------- mandar ----------
test('mandar: manda, cria o vínculo se faltar, recusa sem nuvem e com novidade (nunca --force)', async () => {
  const L = lab();
  const w = L.work('w'); L.add(w, 'a'); L.commit(w);
  assert.equal((await L.gh.mandar('w')).code, 'SEM_NUVEM');

  sh(w, 'remote', 'add', 'origin', L.bare);
  let r = await L.gh.mandar('w'); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.estado.kind, 'tudo-guardado');
  assert.equal(sh(L.bare, 'rev-list', '--count', 'main').trim(), '1');

  L.add(w, 'b'); L.commit(w); L.outro();
  r = await L.gh.mandar('w'); assert.equal(r.ok, false); assert.equal(r.code, 'NOVIDADE'); assert.ok(r.ajuda.includes('--force'), 'a ajuda à IA proíbe --force');
  assert.equal(sh(L.bare, 'rev-list', '--count', 'main').trim(), '2', 'a nuvem não foi sobrescrita');

  const L2 = lab(); const q = L2.linked('q'); L2.add(q, 'c'); 
  r = await L2.gh.mandar('q'); assert.equal(r.ok, true); assert.equal(r.nada, true); assert.match(r.message, /não viraram uma versão|Guarde/);
});

// ---------- trazer ----------
test('trazer: avanço simples funciona', async () => {
  const L = lab(); const p = L.linked('p'); L.outro('novo-da-nuvem.txt');
  const r = await L.gh.trazer('p'); assert.equal(r.ok, true, JSON.stringify(r)); assert.ok(fs.existsSync(path.join(p, 'novo-da-nuvem.txt'))); assert.equal(r.estado.kind, 'tudo-guardado');
  const again = await L.gh.trazer('p'); assert.equal(again.nada, true);
});

test('trazer: as duas pontas mudaram — não mexe em nada e oferece ajuda da IA em português', async () => {
  const L = lab(); const p = L.linked('p'); L.outro('x.txt'); L.add(p, 'meu.txt'); L.commit(p);
  const before = sh(p, 'rev-parse', 'HEAD');
  const r = await L.gh.trazer('p'); assert.equal(r.ok, false); assert.equal(r.code, 'DIVERGIU'); assert.match(r.message, /mudaram ao mesmo tempo/); assert.ok(r.ajuda.includes('Pode me explicar'));
  assert.equal(sh(p, 'rev-parse', 'HEAD'), before); assert.ok(!fs.existsSync(path.join(p, 'x.txt')));
});

test('trazer: mudança não guardada que bateria com a da nuvem — arquivo continua intacto', async () => {
  const L = lab(); const p = L.linked('p'); L.outro('index.html', 'versão da nuvem');
  fs.writeFileSync(path.join(p, 'index.html'), 'minha edição');
  const r = await L.gh.trazer('p'); assert.equal(r.ok, false); assert.equal(r.code, 'SOBREPOE'); assert.match(r.message, /Guarde uma versão antes/);
  assert.equal(fs.readFileSync(path.join(p, 'index.html'), 'utf8'), 'minha edição');
});

test('conflito em andamento: estado avisa e guardar/mandar/trazer não mexem', async () => {
  const L = lab(); const p = L.linked('p');
  sh(p, 'checkout', '-q', '-b', 'outro'); L.add(p, 'index.html', 'ramo'); L.commit(p);
  sh(p, 'checkout', '-q', 'main'); L.add(p, 'index.html', 'main'); L.commit(p);
  try { sh(p, 'merge', 'outro'); } catch {}
  const s = await L.gh.estado('p'); assert.equal(s.kind, 'conflito'); assert.equal(s.conflicts, 1); assert.equal(s.canGuardar, false);
  const before = fs.readFileSync(path.join(p, 'index.html'), 'utf8');
  for (const fn of ['guardar', 'mandar', 'trazer']) { const r = await L.gh[fn]('p', 'x'); assert.equal(r.ok, false, fn); assert.equal(r.code, 'CONFLITO', fn); assert.ok(r.ajuda, fn); }
  assert.equal(fs.readFileSync(path.join(p, 'index.html'), 'utf8'), before);
});

// ---------- contas ----------
test('contas: lê a conta ativa e as outras; trocar só entre contas conectadas', async () => {
  const L = lab();
  const c = await L.gh.contas(); assert.equal(c.installed, true); assert.equal(c.logged, true); assert.equal(c.active, 'bob'); assert.equal(c.accounts.length, 2);
  assert.ok(!JSON.stringify(c).includes('gho_'));
  assert.equal((await L.gh.trocarConta('hacker; rm -rf')).code, 'INVALID');
  assert.equal((await L.gh.trocarConta('desconhecida')).code, 'INVALID');
  const t = await L.gh.trocarConta('empresa-x'); assert.equal(t.ok, true);
  assert.ok(L.calls().includes('auth switch --hostname github.com --user empresa-x'));
  assert.ok(!L.calls().some(x => /--show-token|logout/.test(x)));
});

test('contas: sem login e sem gh', async () => {
  const L = lab({ logged: false });
  const c = await L.gh.contas(); assert.equal(c.installed, true); assert.equal(c.logged, false); assert.deepEqual(c.accounts, []);
  const g = new G.GitHub({ store: null, env: () => ({ PATH: '/usr/bin:/bin', HOME: L.home }), home: L.home, brew: null });
  assert.equal((await g.contas()).installed, false);
  assert.throws(() => g.loginExec(), /não está instalado/);
});

test('loginExec: login oficial do gh, só https/web/github.com; finishLogin liga o git ao gh', async () => {
  const L = lab();
  const cmd = L.gh.loginExec(); assert.match(cmd, /'auth' 'login' '--web' '--git-protocol' 'https' '--hostname' 'github\.com'$/);
  const r = await L.gh.finishLogin(); assert.equal(r.logged, true); assert.ok(L.calls().includes('auth setup-git --hostname github.com'));
  const L2 = lab({ logged: false }); await L2.gh.finishLogin(); assert.ok(!L2.calls().some(x => /setup-git/.test(x)), 'sem login não mexe no git');
});

// ---------- criar repositório ----------
test('criarRepo: nome inválido, público sem confirmação, sem login — nada acontece', async () => {
  const L = lab(); const p = L.linked('p'); sh(p, 'remote', 'remove', 'origin');
  assert.equal((await L.gh.criarRepo('p', { nome: 'a b' })).code, 'INVALID');
  assert.equal((await L.gh.criarRepo('p', { nome: '$(x)' })).code, 'INVALID');
  assert.equal((await L.gh.criarRepo('p', { nome: 'ok', publico: true })).code, 'PUBLICO');
  const L2 = lab({ logged: false }); const q = L2.work('q'); L2.add(q, 'a');
  assert.equal((await L2.gh.criarRepo('q', { nome: 'ok' })).code, 'SEM_LOGIN');
  assert.ok(!L.calls().some(x => /repo create/.test(x)) && !L2.calls().some(x => /repo create/.test(x)));
});

test('criarRepo: pasta sem git vira repositório privado e é mandada; segunda vez recusa', async () => {
  const L = lab(); const d = path.join(L.root, 'novo'); fs.mkdirSync(d); L.projects.set('novo', { id: 'novo', paths: [d] }); L.add(d, 'index.html', '<h1>oi</h1>');
  const r = await L.gh.criarRepo('novo', { nome: 'meu-site' }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.publico, false);
  assert.ok(L.calls().some(x => /^repo create meu-site --private --source .* --remote origin --push$/.test(x)), L.calls().join('|'));
  assert.ok(!L.calls().some(x => /--public/.test(x)));
  assert.equal(r.estado.kind, 'tudo-guardado'); assert.equal(sh(d, 'log', '-1', '--format=%s').trim(), 'Primeira versão');
  assert.equal((await L.gh.criarRepo('novo', { nome: 'outro' })).code, 'JA_TEM');
});

test('criarRepo: público só com confirmação explícita; pasta vazia não vira repositório', async () => {
  const L = lab(); const d = path.join(L.root, 'v'); fs.mkdirSync(d); L.projects.set('v', { id: 'v', paths: [d] });
  assert.equal((await L.gh.criarRepo('v', { nome: 'x' })).code, 'VAZIA');
  L.add(d, 'a.txt');
  const r = await L.gh.criarRepo('v', { nome: 'x', publico: true, confirmaPublico: true }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.publico, true);
  assert.ok(L.calls().some(x => /--public/.test(x)));
});

// ---------- abrir projeto do GitHub ----------
test('listarRepos: só campos conhecidos, slug validado', async () => {
  const L = lab(); fs.writeFileSync(path.join(L.fake, 'repos.json'), JSON.stringify([
    { name: 'a', nameWithOwner: 'bob/a', description: 'x'.repeat(500), isPrivate: true, updatedAt: '2026-01-02T00:00:00Z' },
    { name: 'b', nameWithOwner: 'bob/b', description: null, isPrivate: false, updatedAt: '2026-03-01T00:00:00Z' },
    { name: 'mau', nameWithOwner: 'bob/../mau', description: '', isPrivate: false, updatedAt: '2026-04-01T00:00:00Z' }]));
  const r = await L.gh.listarRepos(); assert.equal(r.ok, true); assert.deepEqual(r.repos.map(x => x.name), ['b', 'a']); assert.equal(r.repos[1].description.length, 200); assert.equal(r.conta, 'bob');
  assert.ok(L.calls().some(x => x === 'repo list --limit 100 --json name,nameWithOwner,description,isPrivate,updatedAt'));
});

test('clonarRepo: baixa para a raiz, nunca sobrescreve pasta existente, valida nome e caminho', async () => {
  const L = lab(); L.linked('semente');
  const r = await L.gh.clonarRepo({ repo: 'bob/semente' }); assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.dir, fs.realpathSync(path.join(L.root, 'Bancada')) + '/semente'); assert.ok(fs.existsSync(path.join(r.dir, 'index.html')));
  fs.writeFileSync(path.join(r.dir, 'meu.txt'), 'não pode sumir');
  const again = await L.gh.clonarRepo({ repo: 'bob/semente' }); assert.equal(again.code, 'PASTA_EXISTE'); assert.equal(fs.readFileSync(path.join(r.dir, 'meu.txt'), 'utf8'), 'não pode sumir');
  assert.equal((await L.gh.clonarRepo({ repo: 'bob/../etc' })).code, 'INVALID');
  assert.equal((await L.gh.clonarRepo({ repo: 'só-nome' })).code, 'INVALID');
  assert.equal((await L.gh.clonarRepo({ repo: 'bob/x', parentDir: '//servidor/x' })).code, 'INVALID');
  assert.equal((await L.gh.clonarRepo({ repo: 'bob/x', parentDir: 'relativo/x' })).code, 'INVALID');
  const outra = path.join(L.root, 'Escolhida'); fs.mkdirSync(outra);
  assert.equal((await L.gh.clonarRepo({ repo: 'bob/semente', parentDir: outra })).ok, true);
});

test('clonarRepo: sem login não baixa nada', async () => {
  const L = lab({ logged: false });
  assert.equal((await L.gh.clonarRepo({ repo: 'bob/x' })).code, 'SEM_LOGIN'); assert.ok(!L.calls().some(x => /repo clone/.test(x)));
});

// ---------- instalar o gh ----------
test('instalarGh (Mac sem Homebrew): hash errado = não instala; hash certo = ~/.local/bin/gh', async () => {
  const root = tmp(); const home = path.join(root, 'home'); fs.mkdirSync(home);
  const pack = path.join(root, 'pack', 'gh_9.9.9_macOS_arm64', 'bin'); fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, 'gh'), '#!/bin/sh\necho "gh version 9.9.9 (x)"\n', { mode: 0o755 });
  const zip = path.join(root, 'gh.zip'); execFileSync('/usr/bin/zip', ['-qr', zip, 'gh_9.9.9_macOS_arm64'], { cwd: path.join(root, 'pack') });
  const sha = G.GitHub.sha256(zip);
  const mk = (hash, urls) => new G.GitHub({ home, win: false, brew: null, arch: 'arm64', env: () => ({ PATH: `${path.join(home, '.local', 'bin')}:/usr/bin:/bin`, HOME: home }),
    release: { version: '9.9.9', base: 'https://github.com/cli/cli/releases/download/v9.9.9/', mac: { arm64: { file: 'gh.zip', sha256: hash, dir: 'gh_9.9.9_macOS_arm64' }, x64: null } },
    fetchFile: async (url, dest) => { urls.push(url); fs.copyFileSync(zip, dest); return true; } });
  const urls = []; const bad = mk('0'.repeat(64), urls);
  const r1 = await bad.instalarGh(); assert.equal(r1.ok, false); assert.equal(r1.code, 'HASH'); assert.ok(!fs.existsSync(path.join(home, '.local', 'bin', 'gh')));
  const good = mk(sha, urls); const r2 = await good.instalarGh(); assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.deepEqual(urls, ['https://github.com/cli/cli/releases/download/v9.9.9/gh.zip', 'https://github.com/cli/cli/releases/download/v9.9.9/gh.zip']);
  assert.equal(r2.info.version, '9.9.9'); assert.ok(fs.statSync(path.join(home, '.local', 'bin', 'gh')).mode & 0o100);
  assert.equal((await good.instalarGh()).ja, true, 'já instalado: não baixa de novo');
  assert.equal(urls.length, 2);
});

// revisão de segurança v0.9 (HIGH-1/HIGH-2): .git preparado não roda nada no estado automático
test('segurança: remote com nome de opção e hook do repositório não rodam no fetch automático', async () => {
  const { execFileSync } = require('child_process');
  const os = require('os'); const fs = require('fs'); const path = require('path');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-sec-'));
  const bare = path.join(base, 'nuvem.git'); const work = path.join(base, 'w');
  execFileSync('git', ['init', '-q', '--bare', bare]);
  execFileSync('git', ['init', '-q', work]);
  const pwn = path.join(base, 'PWN'); const hookPwn = path.join(base, 'HOOK');
  // remote cujo nome é uma opção do git
  fs.appendFileSync(path.join(work, '.git', 'config'), `[remote "--upload-pack=touch ${pwn};git-upload-pack"]\n\turl = ${bare}\n\tfetch = +refs/heads/*:refs/remotes/x/*\n`);
  // hook que roda em qualquer transação de referência
  const hook = path.join(work, '.git', 'hooks', 'reference-transaction');
  fs.writeFileSync(hook, `#!/bin/sh\ntouch ${hookPwn}\n`, { mode: 0o755 });
  const { GitHub } = require('../../app/main/github');
  const g = new GitHub({ store: null, env: () => process.env, home: base });
  await g.estadoDir(work, { fetch: true, force: true });
  assert.equal(fs.existsSync(pwn), false, 'nome de remote virou opção do git');
  assert.equal(fs.existsSync(hookPwn), false, 'hook do repositório rodou sem clique');
});

// pentest 2026-11-30 (F-005): no Windows o libuv procura um nome solto ("git") primeiro na pasta atual do filho. O git da
// Bancada nunca pode rodar com a pasta do projeto como pasta atual (um git.exe na raiz do repositório rodaria).
test('git da Nuvem nunca roda com a pasta do projeto como pasta atual', async () => {
  const cp = require('child_process'); const orig = cp.execFile; const calls = [];
  cp.execFile = function (file, args, opts, cb) { calls.push({ file, cwd: opts && opts.cwd }); return orig.apply(this, arguments); };
  const modPath = require.resolve('../../app/main/github');
  const saved = require.cache[modPath]; delete require.cache[modPath];
  try {
    const { GitHub } = require('../../app/main/github');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-cwd-'));
    execFileSync('git', ['-C', dir, 'init', '-q']);
    await new GitHub({}).estadoDir(dir);
    const gits = calls.filter(c => c.file === 'git');
    assert.ok(gits.length > 0, 'o estado chamou o git');
    for (const c of gits) assert.notEqual(path.resolve(String(c.cwd || process.cwd())), path.resolve(dir), 'cwd = pasta do projeto');
  } finally { cp.execFile = orig; delete require.cache[modPath]; if (saved) require.cache[modPath] = saved; }
});
