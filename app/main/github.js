// GitHub sem confusão (v0.9, épico E11): estado da "nuvem" de cada projeto, guardar versão, mandar, trazer, contas, criar
// repositório, abrir projeto que já está no GitHub e instalar o `gh`.
//
// Para quem é: quem está começando no "vibecoding" e não sabe o que é commit, push, clone ou token. Aqui os termos
// técnicos viram o que a pessoa vê (nuvem, versão, mandar, trazer). O vocabulário técnico só aparece nos textos de ajuda
// que vão para a IA.
//
// Segurança (regras do repositório):
// - tudo por execFile('git'|'gh', [args]), sem shell, com tempo limite; nada de texto interpolado em comando;
// - git automático respeita o git-safe (pasta com programa na config do .git = pausa);
// - a Bancada NUNCA lê nem guarda token: o login é o oficial do `gh` (código + navegador, num terminal embutido) e a
//   credencial fica com o `gh`/cofre do sistema. O parser de `gh auth status` descarta a linha do token;
// - nunca --force, nunca push automático, nunca apagar repositório, nunca público sem confirmação explícita;
// - download do `gh` só com versão FIXA e SHA-256 fixo neste arquivo; sem sudo;
// - rede: só SAÍDA https para o GitHub, iniciada por clique; nenhuma porta é aberta.
'use strict';
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const plat = require('./platform');
const { SAFE_GIT, check: gitSafe } = require('./git-safe');
const BIN_CWD = path.dirname(process.execPath);   // pasta do executável da Bancada: nunca conteúdo de projeto
const { parseStatus } = require('./gitview');

// ---------- o `gh` oficial: versão fixa, hash fixo ----------
// Fonte: https://github.com/cli/cli/releases/tag/v2.106.0 (arquivo gh_2.106.0_checksums.txt, conferido também por hash local)
const GH_RELEASE = {
  version: '2.106.0',
  base: 'https://github.com/cli/cli/releases/download/v2.106.0/',
  mac: {
    arm64: { file: 'gh_2.106.0_macOS_arm64.zip', sha256: '22b2b723dfbc69b6022b1b08604ff51c0db5aa8b6774b4ced1a47b8413a995d6', dir: 'gh_2.106.0_macOS_arm64' },
    x64: { file: 'gh_2.106.0_macOS_amd64.zip', sha256: 'f43a04a5ffe0717e2e39d7591cbc50db24c6c38d09d0ea4998be27cd197758e3', dir: 'gh_2.106.0_macOS_amd64' },
  },
};
const GH_HOST = 'github.com';

const T_GIT = 15000;          // leitura local
const T_FETCH = 20000;        // olhar a nuvem
const T_NET = 120000;         // push/pull
const T_GH = 30000;           // gh (rede curta)
const T_JOB = 10 * 60 * 1000; // instalar / clonar
const FETCH_MIN_MS = 60 * 1000;   // nunca olha a nuvem do mesmo projeto mais de 1x por minuto
const ACCOUNTS_TTL = 45 * 1000;
const MAX_LOG = 100 * 1024;

// ---------- utilidades puras (testadas) ----------
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// tira de qualquer texto que vá para a tela/IA: senha em URL (https://user:senha@host) e tokens conhecidos
function redact(s) {
  return String(s == null ? '' : s)
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1')
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[removido]');
}

// remoto → { url (sem credenciais), isGithub, owner, repo, slug }
function parseRemoteUrl(raw) {
  const url = redact(String(raw || '').trim());
  if (!url) return null;
  let m = /^https:\/\/(?:www\.)?github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/i.exec(url)
    || /^(?:ssh:\/\/)?git@github\.com[:/]([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/i.exec(url);
  if (m) return { url, isGithub: true, owner: m[1], repo: m[2], slug: `${m[1]}/${m[2]}` };
  return { url, isGithub: false, owner: null, repo: null, slug: null };
}

// `git status --porcelain=v2 --branch -z`
function parseBranchStatus(raw) {
  const out = { oid: null, branch: null, upstream: null, ahead: 0, behind: 0, hasAB: false, detached: false, files: [], unmerged: 0 };
  for (const line of String(raw).split('\0')) {
    if (!line.startsWith('# ')) continue;
    const [, key, ...rest] = line.split(' ');
    const val = rest.join(' ');
    if (key === 'branch.oid') out.oid = val === '(initial)' ? null : val;
    else if (key === 'branch.head') { if (val === '(detached)') out.detached = true; else out.branch = val; }
    else if (key === 'branch.upstream') out.upstream = val;
    else if (key === 'branch.ab') { const m = /\+(\d+) -(\d+)/.exec(val); if (m) { out.ahead = Number(m[1]); out.behind = Number(m[2]); out.hasAB = true; } }
  }
  out.files = parseStatus(String(raw));
  out.unmerged = out.files.filter(f => f.code === 'U').length;
  return out;
}

// mensagem de versão sugerida, só pelos nomes dos arquivos (nada de IA aqui)
function sugerirMensagem(files) {
  const list = (files || []).filter(f => f && f.path);
  if (!list.length) return '';
  const name = (f) => path.posix.basename(String(f.path).replace(/\\/g, '/'));
  const all = (fn) => list.every(fn);
  const verb = all(f => f.code === '?' || f.code === 'A') ? 'Adiciona' : all(f => f.code === 'D') ? 'Remove' : 'Atualiza';
  const names = [...new Set(list.map(name))];
  let msg;
  if (names.length === 1) msg = `${verb} ${names[0]}`;
  else if (names.length === 2) msg = `${verb} ${names[0]} e ${names[1]}`;
  else msg = `${verb} ${list.length} arquivos (${names.slice(0, 2).join(', ')}…)`;
  return msg.length > 72 ? msg.slice(0, 71) + '…' : msg;
}

// `gh auth status`: só as contas e qual está ativa. A linha do token é descartada aqui e nunca sai desta função.
function parseGhAuth(out) {
  const accounts = [];
  let cur = null;
  for (const raw of String(out || '').split('\n')) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '');
    let m = /(Logged in to|Failed to log in to)\s+(\S+)\s+(?:account|as)\s+([A-Za-z0-9-]{1,39})/i.exec(line);
    if (m && m[2].toLowerCase() === GH_HOST) {
      cur = { login: m[3], active: false, ok: /^Logged/i.test(m[1]) };
      if (!accounts.some(a => a.login === cur.login)) accounts.push(cur); else cur = accounts.find(a => a.login === cur.login);
      continue;
    }
    m = /Active account:\s*(true|false)/i.exec(line);
    if (m && cur) cur.active = m[1].toLowerCase() === 'true';
  }
  // gh antigo (sem "Active account"): uma conta só é a ativa
  if (accounts.length === 1 && !accounts.some(a => a.active)) accounts[0].active = true;
  return accounts;
}

const REPO_NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;
function nomeRepoValido(n) {
  const s = String(n == null ? '' : n);
  return REPO_NAME_RE.test(s) && !/^\.+$/.test(s) && !/\.git$/i.test(s) && !/^-/.test(s);
}
const SLUG_RE = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/;
function slugValido(s) { const m = SLUG_RE.exec(String(s == null ? '' : s)); return !!m && nomeRepoValido(m[2]); }
const LOGIN_RE = /^[A-Za-z0-9-]{1,39}$/;

// arquivos que quase sempre guardam senha/chave: não vão para a nuvem sem a pessoa confirmar
// desliga hooks por variável de ambiente (vale para o git chamado direto e para o git que o gh chama)
function noHooks(env, win) {
  const n = Number(env.GIT_CONFIG_COUNT) || 0;
  env[`GIT_CONFIG_KEY_${n}`] = 'core.hooksPath'; env[`GIT_CONFIG_VALUE_${n}`] = win ? 'NUL' : '/dev/null';
  env.GIT_CONFIG_COUNT = String(n + 1);
  return env;
}
// nome de remote/branch que vira argumento do git: nunca começa com "-" (viraria opção — revisão v0.9, HIGH-1)
const REMOTE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const BRANCH_OK = (b) => typeof b === 'string' && /^[A-Za-z0-9._][A-Za-z0-9._\/-]{0,199}$/.test(b) && !b.includes('..');
const SEGREDO_RE = /(^|\/)(\.env(\.[^/]*)?|[^/]*\.(pem|key|p12|pfx)|id_(rsa|ed25519|ecdsa|dsa)|credentials\.json|\.netrc|\.npmrc|\.pypirc|[^/]*\.(p8|keystore|jks)|service-account[^/]*\.json|\.aws\/credentials)$/i;
const SEGREDO_OK_RE = /\.(example|sample|template|dist)$/i;
function arquivosSecretos(files) {
  return (files || []).map(f => String(f.path)).filter(p => SEGREDO_RE.test(p.replace(/\\/g, '/')) && !SEGREDO_OK_RE.test(p));
}

// texto que a pessoa manda para a IA do projeto quando algo não deu certo (colado sem Enter)
function textoAjuda(situacao, detalhe) {
  return ['Estou usando o GitHub pela Bancada e não sei o que fazer: ' + situacao,
    'Pode me explicar em português simples o que aconteceu e qual é o caminho mais seguro? Antes de mexer em qualquer coisa, me mostre o que pretende fazer. Não apague nada e não use --force.',
    detalhe ? '\nDetalhe técnico:\n' + redact(detalhe).trim().slice(0, 1200) : ''].filter(Boolean).join('\n');
}

// estado → o que a pessoa lê. Ordem de importância: problemas > novidade > mudanças > falta mandar > tudo certo.
function classificar(s) {
  if (!s.git) return { kind: 'sem-git', label: 'Sem histórico de versões ainda', detail: 'Esta pasta ainda não guarda versões do seu trabalho. Ao criar a nuvem, a Bancada começa a guardar para você.' };
  if (s.unmerged) return { kind: 'conflito', label: 'Há um conflito para resolver', detail: 'Duas versões do mesmo trecho não se encaixaram. A Bancada não mexe sozinha: peça ajuda à IA.' };
  if (s.detached) return { kind: 'destacado', label: 'Você está numa versão antiga', detail: 'A pasta está parada numa versão do passado, não na mais recente. Peça ajuda à IA para voltar ao presente com segurança.' };
  if (!s.remote) return { kind: 'sem-nuvem', label: 'Sem nuvem ainda', detail: 'Seu trabalho está só neste computador. Uma cópia privada no GitHub protege você de perder tudo.' };
  if (s.behind > 0 && s.ahead > 0) return { kind: 'divergiu', label: 'A nuvem e este computador mudaram ao mesmo tempo', detail: 'Precisa juntar as duas partes com cuidado. Peça ajuda à IA.' };
  if (s.behind > 0) return { kind: 'novidade', label: 'Tem novidade na nuvem', detail: s.changed ? 'Tem versão nova lá e você também tem mudanças aqui. Guarde uma versão antes de trazer.' : 'Alguém (ou você, em outro computador) mandou versões novas. Traga para este computador.' };
  if (s.changed > 0) return { kind: 'mudancas', label: `${plural(s.changed, 'mudança', 'mudanças')} só neste computador`, detail: 'Guarde uma versão para marcar este ponto, depois mande para a nuvem.' };
  if (s.ahead > 0 || s.semUpstream) return { kind: 'para-mandar', label: s.ahead > 0 ? `${plural(s.ahead, 'versão guardada', 'versões guardadas')} só neste computador` : 'Versões guardadas só neste computador', detail: 'Falta mandar para a nuvem.' };
  return { kind: 'tudo-guardado', label: 'Tudo guardado na nuvem', detail: 'Não falta nada: o que está aqui é igual ao que está no GitHub.' };
}

// erro de rede/credencial do git ou do gh → texto em português + código
function explicarFalhaRede(err) {
  const e = String(err || '');
  if (/terminal prompts disabled|could not read (Username|Password)|Authentication failed|Permission denied \(publickey\)|HTTP 401|bad credentials|requires authentication|gh auth login|not logged in/i.test(e))
    return { code: 'SEM_LOGIN', message: 'O GitHub não reconheceu você. Conecte sua conta em Ajustes → Contas.' };
  if (/Repository not found|HTTP 404|HTTP 403|Permission to .* denied|write access/i.test(e))
    return { code: 'SEM_ACESSO', message: 'Esta conta não tem acesso a este repositório. Veja se a conta ativa é a certa (Ajustes → Contas).' };
  if (/Could not resolve host|unable to access|Failed to connect|timed out|Connection (refused|reset)|Network is unreachable|early EOF/i.test(e))
    return { code: 'SEM_INTERNET', message: 'Não consegui falar com o GitHub. Confira a internet e tente de novo.' };
  return null;
}

// ---------- executar programas (sem shell) ----------
function runBin(bin, args, { cwd, timeout = T_GIT, input, env, maxBuffer = 8 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    let p;
    try {
      p = execFile(bin, args, { cwd, timeout, maxBuffer, env, windowsHide: true, killSignal: 'SIGKILL' }, (err, stdout, stderr) => {
        const timedOut = !!(err && (err.killed || err.signal) && timeout);
        resolve({ ok: !err, code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(stdout || ''), err: String(stderr || (err && err.message) || ''), timedOut, missing: !!(err && err.code === 'ENOENT') });
      });
    } catch (e) { resolve({ ok: false, code: -1, out: '', err: String(e.message), timedOut: false, missing: e.code === 'ENOENT' }); return; }
    if (input != null && p.stdin) { p.stdin.on('error', () => {}); p.stdin.end(input); }
  });
}

class GitHub {
  // store: precisa de getProject(id) · env(): ambiente base (PATH com ~/.local/bin e Homebrew) · projectsRoot(): pasta onde os
  // projetos novos entram · onLog({kind, text}): progresso da instalação/clonagem · release/ghBin: só para testes
  constructor({ store = null, env = () => ({ ...process.env }), home = os.homedir(), win = plat.IS_WIN, projectsRoot = null, onLog = () => {}, release = GH_RELEASE, arch = process.arch, fetchFile = null, brew } = {}) {
    this.store = store; this.envFn = env; this.home = home; this.win = win; this.onLog = onLog; this.release = release; this.arch = arch;
    this.projectsRootFn = projectsRoot; this.fetchFileFn = fetchFile; this.brewOpt = brew;   // brew: só testes (null = sem Homebrew)
    this.busy = new Set();          // pastas com uma operação de escrita em andamento
    this.fetching = new Map();      // pasta → promessa do fetch em andamento (nunca dois ao mesmo tempo)
    this.lastFetch = new Map();     // pasta → quando olhou a nuvem pela última vez
    this.acct = null;               // { at, data }
    this.job = null;                // instalar gh / clonar: um por vez
  }

  // ---------- ambiente ----------
  env(kind = 'git') {
    const e = { ...this.envFn() };
    delete e.ELECTRON_RUN_AS_NODE;
    // mensagens do git/gh em inglês: é o que os parsers de erro entendem
    e.LC_ALL = 'C'; e.LANG = 'C'; e.LANGUAGE = 'C';
    e.GIT_TERMINAL_PROMPT = '0'; e.GCM_INTERACTIVE = 'never';
    if (kind === 'gh') { e.GH_PROMPT_DISABLED = '1'; e.GH_NO_UPDATE_NOTIFIER = '1'; e.GH_SPINNER_DISABLED = '1'; e.NO_COLOR = '1'; e.CLICOLOR = '0'; }
    return e;
  }
  ghBin() {
    const env = this.env('gh');
    const dirs = String(plat.getPath(env, this.win) || '').split(this.win ? ';' : ':').filter(Boolean);
    if (this.win) { dirs.push(path.win32.join(process.env.ProgramFiles || 'C:\\Program Files', 'GitHub CLI'), path.win32.join(process.env.LOCALAPPDATA || path.win32.join(this.home, 'AppData', 'Local'), 'Programs', 'GitHub CLI')); }
    for (const d of dirs) {
      const f = path.join(d, plat.exeName('gh', this.win));
      try { if (fs.statSync(f).isFile()) { fs.accessSync(f, fs.constants.X_OK); return f; } } catch {}
    }
    return null;
  }
  _git(dir, args, o = {}) {
    const read = o.read !== false;
    const env = this.env('git'); if (read) env.GIT_OPTIONAL_LOCKS = '0';
    // segurança (revisão v0.9, HIGH-2): hooks do repositório NUNCA rodam no que a Bancada faz sozinha (estado, fetch
    // automático). Só nos cliques explícitos (Guardar/Mandar/Trazer: o.hooks === true) o projeto roda os hooks dele (husky).
    if (o.hooks !== true) noHooks(env, this.win);
    // cwd FORA da pasta do projeto (pentest 2026-11-30, LC-WIN-01): no Windows um nome solto ("git") é procurado primeiro na
    // pasta atual do processo filho — um git.exe na raiz do repositório rodaria no estado automático. O -C já aponta o projeto.
    return runBin('git', [...SAFE_GIT, ...(o.pre || []), '-C', dir, ...args], { cwd: BIN_CWD, timeout: o.timeout || T_GIT, input: o.input, env });
  }
  _gh(args, o = {}) {
    const bin = this.ghBin();
    if (!bin) return Promise.resolve({ ok: false, code: -1, out: '', err: 'gh não instalado', missing: true });
    const env = this.env('gh'); noHooks(env, this.win);   // o git que o gh chama (clone, repo create --push) também sem hooks
    return runBin(bin, args, { cwd: o.cwd || this.home, timeout: o.timeout || T_GH, env });
  }

  // ---------- projeto → pasta ----------
  dirOf(projectId) {
    const p = this.store && this.store.getProject(projectId);
    if (!p) return { error: { ok: false, code: 'SEM_PROJETO', message: 'Não achei este projeto.' } };
    const dir = (p.paths || [])[0];
    if (!dir) return { error: { ok: false, code: 'SEM_PASTA', message: 'Este projeto ainda não tem uma pasta. Escolha a pasta nos ajustes do projeto.' } };
    try { if (plat.isNetworkPath(dir) || !path.isAbsolute(dir) || !fs.statSync(dir).isDirectory()) throw 0; }
    catch { return { error: { ok: false, code: 'SEM_PASTA', message: 'A pasta deste projeto não está acessível agora.' } }; }
    return { dir, project: p };
  }
  async _excl(dir, fn) {
    if (this.busy.has(dir)) return { ok: false, code: 'OCUPADO', message: 'Já estou fazendo outra coisa neste projeto. Espere terminar.' };
    this.busy.add(dir);
    try { return await fn(); } finally { this.busy.delete(dir); }
  }

  // ---------- estado ----------
  async _remoteName(dir, upstream) {
    if (upstream && upstream.includes('/')) { const n = upstream.split('/')[0]; return REMOTE_RE.test(n) ? n : null; }
    const r = await this._git(dir, ['remote']);
    const names = r.ok ? r.out.split('\n').map(s => s.trim()).filter(n => REMOTE_RE.test(n)) : [];
    return names.includes('origin') ? 'origin' : names[0] || null;
  }
  async _readState(dir) {
    const st = await this._git(dir, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'], { timeout: 20000 });
    if (!st.ok) return null;
    const b = parseBranchStatus(st.out);
    const remoteName = await this._remoteName(dir, b.upstream);
    let remote = null;
    if (remoteName) {
      const u = await this._git(dir, ['remote', 'get-url', remoteName]);
      remote = Object.assign({ name: remoteName }, parseRemoteUrl(u.ok ? u.out : '') || { url: '', isGithub: false });
    }
    let ahead = b.ahead, behind = b.behind; const semUpstream = !!remote && !b.upstream && !!b.oid;
    if (semUpstream) {   // branch nunca mandado: tudo que a nuvem não conhece conta como "falta mandar"
      const c = await this._git(dir, ['rev-list', '--count', 'HEAD', '--not', `--remotes=${remote.name}`]);
      ahead = c.ok ? Number(c.out.trim()) || 0 : 0; behind = 0;
    }
    return { ...b, ahead, behind, remote, semUpstream };
  }
  // force: clique da pessoa em "Conferir agora" (ignora o intervalo mínimo, mas nunca roda dois ao mesmo tempo)
  _fetch(dir, remoteName, force = false) {
    if (this.fetching.has(dir)) return this.fetching.get(dir);
    const last = this.lastFetch.get(dir) || 0;
    if (!force && Date.now() - last < FETCH_MIN_MS) return Promise.resolve({ skipped: true });
    this.lastFetch.set(dir, Date.now());
    const pr = this._git(dir, ['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--end-of-options', remoteName], { read: false, timeout: T_FETCH })
      .then(r => ({ ok: r.ok, offline: !r.ok, err: redact(r.err) }))
      .finally(() => this.fetching.delete(dir));
    this.fetching.set(dir, pr);
    return pr;
  }

  // O estado da nuvem de uma pasta. { fetch: true } também olha o GitHub (no máximo 1x por minuto, nunca em laço).
  async estadoDir(dir, { fetch = false, force = false } = {}) {
    const safe = gitSafe(dir);
    if (!safe.ok) return this._shape({ git: true, paused: true }, { kind: 'pausado', label: 'Git pausado nesta pasta', detail: 'Este repositório pede para rodar programas na configuração dele. Por segurança a Bancada não mexe nele sozinha.' });
    if (!safe.repo) return this._shape({ git: false }, classificar({ git: false }));
    let s = await this._readState(dir);
    if (!s) return this._shape({ git: false }, { kind: 'erro', label: 'Não consegui ler esta pasta', detail: 'O git não respondeu. Tente de novo em instantes.' });
    let offline = false;
    if (fetch && s.remote) {
      const f = await this._fetch(dir, s.remote.name, force);
      if (f && f.ok) s = (await this._readState(dir)) || s;
      else if (f && f.offline) offline = true;
    }
    const first = s.files.slice(0, 8);
    const st = {
      git: true, detached: s.detached, unmerged: s.unmerged, remote: s.remote, ahead: s.ahead, behind: s.behind, changed: s.files.length,
      semUpstream: s.semUpstream,
    };
    const c = classificar(st);
    const out = this._shape({ ...st, branch: s.branch, hash: s.oid ? s.oid.slice(0, 7) : null, upstream: s.upstream, offline,
      files: first.map(f => ({ path: f.path, code: f.code })), truncated: s.files.length > 8,
      semCommits: !s.oid, mensagemSugerida: sugerirMensagem(s.files) }, c);
    return out;
  }
  _shape(extra, c) {
    const kind = c.kind;
    const git = extra.git !== false && kind !== 'pausado' && kind !== 'erro';
    const remote = extra.remote || null;
    const travado = ['pausado', 'conflito', 'destacado', 'erro', 'sem-git'].includes(kind);
    return {
      ok: true, kind, label: c.label, detail: c.detail,
      git: extra.git !== false && !extra.paused, paused: !!extra.paused, offline: !!extra.offline,
      branch: extra.branch || null, hash: extra.hash || null, upstream: extra.upstream || null,
      remote: remote ? { name: remote.name, url: remote.url, isGithub: remote.isGithub, owner: remote.owner, repo: remote.repo, slug: remote.slug } : null,
      changed: extra.changed || 0, ahead: extra.ahead || 0, behind: extra.behind || 0, conflicts: extra.unmerged || 0,
      files: extra.files || [], truncated: !!extra.truncated, semCommits: !!extra.semCommits,
      mensagemSugerida: extra.mensagemSugerida || '',
      canGuardar: git && !travado && (extra.changed || 0) > 0,
      canMandar: git && !travado && !!remote && !(extra.behind > 0) && (extra.ahead > 0 || !!extra.semUpstream),
      canTrazer: git && !travado && !!remote && extra.behind > 0,
      canCriar: kind === 'sem-git' || kind === 'sem-nuvem',
    };
  }
  async estado(projectId, opts = {}) {
    const d = this.dirOf(projectId); if (d.error) return d.error;
    return this.estadoDir(d.dir, opts);
  }

  // ---------- guardar versão (commit) ----------
  async _identity(dir) {
    const n = await this._git(dir, ['config', 'user.name']); const m = await this._git(dir, ['config', 'user.email']);
    if (n.ok && n.out.trim() && m.ok && m.out.trim()) return [];
    // sem nome/e-mail no git: usa o endereço privado do GitHub da conta ativa (só nesta versão; não grava nada na config)
    let login = null, id = null;
    const r = await this._gh(['api', 'user', '--jq', '.id,.login']);
    if (r.ok) { const [i, l] = r.out.trim().split('\n'); if (/^\d+$/.test(i || '') && LOGIN_RE.test(l || '')) { id = i; login = l; } }
    const name = login || 'Bancada'; const email = login ? `${id}+${login}@users.noreply.github.com` : 'bancada@users.noreply.github.com';
    return ['-c', `user.name=${name}`, '-c', `user.email=${email}`];
  }
  // Guarda uma versão de TUDO que mudou na pasta. msg vazia → usa a sugestão local.
  // opts.ignorarSegredos: a pessoa viu o aviso de arquivos com cara de senha e confirmou.
  async guardarDir(dir, msg, { ignorarSegredos = false } = {}) {
    return this._excl(dir, async () => {
      const s = await this.estadoDir(dir);
      if (s.paused) return { ok: false, code: 'GIT_PAUSED', message: s.detail, estado: s };
      if (!s.git) return { ok: false, code: 'SEM_GIT', message: 'Esta pasta ainda não guarda versões.', estado: s };
      if (s.conflicts) return { ok: false, code: 'CONFLITO', message: s.detail, ajuda: textoAjuda('há um conflito de versões nesta pasta.'), estado: s };
      if (s.kind === 'destacado') return { ok: false, code: 'DESTACADO', message: s.detail, ajuda: textoAjuda('a pasta está numa versão antiga (HEAD solto).'), estado: s };
      if (!s.changed) return { ok: true, nada: true, message: 'Não há nada novo para guardar.', estado: s };
      const full = await this._git(dir, ['status', '--porcelain=v2', '-z', '--untracked-files=all']);
      const list = full.ok ? parseStatus(full.out) : s.files;
      const secretos = arquivosSecretos(list);
      if (secretos.length && !ignorarSegredos) {
        return { ok: false, code: 'SEGREDO', arquivos: secretos.slice(0, 10),
          message: `Estes arquivos parecem guardar senhas ou chaves: ${secretos.slice(0, 3).join(', ')}${secretos.length > 3 ? '…' : ''}. Não mande para a nuvem sem ter certeza. A IA pode colocá-los na lista de arquivos ignorados.`,
          ajuda: textoAjuda(`encontrei arquivos que parecem ter senhas (${secretos.slice(0, 5).join(', ')}) e quero guardar uma versão sem eles. Pode colocá-los no .gitignore?`), estado: s };
      }
      const texto = String(msg == null ? '' : msg).replace(/\r\n?/g, '\n').trim() || s.mensagemSugerida || 'Atualiza o projeto';
      if (texto.length > 5000) return { ok: false, code: 'INVALID', message: 'A mensagem da versão está grande demais.' };
      const add = await this._git(dir, ['add', '-A', '--', '.'], { read: false, timeout: 60000 });
      if (!add.ok) return { ok: false, code: 'GIT', message: 'Não consegui preparar os arquivos.', ajuda: textoAjuda('o git não conseguiu preparar os arquivos para guardar a versão.', add.err), estado: s };
      const id = await this._identity(dir);
      // a mensagem vai por stdin (-F -): sem limite de linha e sem interpretar nada
      const c = await this._git(dir, ['commit', '-F', '-'], { pre: id, input: texto, read: false, hooks: true, timeout: 60000 });
      if (!c.ok) return { ok: false, code: 'GIT', message: 'Não consegui guardar a versão.', ajuda: textoAjuda('o git não conseguiu guardar a versão.', c.err || c.out), estado: await this.estadoDir(dir) };
      const h = await this._git(dir, ['rev-parse', '--short', 'HEAD']);
      return { ok: true, hash: h.ok ? h.out.trim() : null, arquivos: list.length, message: 'Versão guardada neste computador.', estado: await this.estadoDir(dir) };
    });
  }
  async guardar(projectId, msg, opts) { const d = this.dirOf(projectId); if (d.error) return d.error; return this.guardarDir(d.dir, msg, opts); }

  // ---------- mandar (push) ----------
  async mandarDir(dir) {
    return this._excl(dir, async () => {
      const s = await this.estadoDir(dir, { fetch: true });
      if (s.paused) return { ok: false, code: 'GIT_PAUSED', message: s.detail, estado: s };
      if (!s.git || s.kind === 'sem-git') return { ok: false, code: 'SEM_GIT', message: 'Esta pasta ainda não guarda versões.', estado: s };
      if (!s.remote) return { ok: false, code: 'SEM_NUVEM', message: 'Este projeto ainda não tem nuvem. Crie uma cópia no GitHub primeiro.', estado: s };
      if (s.conflicts) return { ok: false, code: 'CONFLITO', message: s.detail, ajuda: textoAjuda('há um conflito de versões nesta pasta.'), estado: s };
      if (s.kind === 'destacado') return { ok: false, code: 'DESTACADO', message: s.detail, estado: s };
      if (s.behind > 0) return { ok: false, code: 'NOVIDADE', message: 'Tem novidade na nuvem. Traga as novidades antes de mandar.', ajuda: textoAjuda('quero mandar minhas versões para o GitHub, mas a nuvem tem versões que eu não tenho aqui.'), estado: s };
      if (s.semCommits) return { ok: false, code: 'NADA', message: 'Ainda não há versão guardada para mandar. Guarde uma versão primeiro.', estado: s };
      if (!s.canMandar) return { ok: true, nada: true, message: s.changed ? 'As mudanças ainda não viraram uma versão. Guarde uma versão primeiro.' : 'Não falta mandar nada.', estado: s };
      // nunca --force; sem upstream, cria o vínculo (-u) com a nuvem
      if (!s.upstream && (!REMOTE_RE.test(String(s.remote.name)) || !BRANCH_OK(s.branch))) return { ok: false, code: 'INVALID', message: 'O nome do remote ou da branch deste projeto é estranho; não vou mandar por segurança.' };
      const args = s.upstream ? ['push'] : ['push', '-u', '--end-of-options', s.remote.name, s.branch];
      const r = await this._git(dir, args, { read: false, hooks: true, timeout: T_NET });
      if (!r.ok) {
        const ex = explicarFalhaRede(r.err);
        const rejeitado = /rejected|non-fast-forward|fetch first/i.test(r.err);
        const msg = ex ? ex.message : rejeitado ? 'A nuvem tem versões que você não tem aqui. Traga as novidades antes de mandar.' : 'Não consegui mandar para a nuvem.';
        return { ok: false, code: ex ? ex.code : rejeitado ? 'NOVIDADE' : 'GIT', message: msg, ajuda: textoAjuda('não consegui mandar minhas versões para o GitHub.', r.err), estado: await this.estadoDir(dir) };
      }
      return { ok: true, message: 'Mandado para a nuvem.', estado: await this.estadoDir(dir) };
    });
  }
  async mandar(projectId) { const d = this.dirOf(projectId); if (d.error) return d.error; return this.mandarDir(d.dir); }

  // ---------- trazer (pull, só avanço simples) ----------
  async trazerDir(dir) {
    return this._excl(dir, async () => {
      const s = await this.estadoDir(dir, { fetch: true });
      if (s.paused) return { ok: false, code: 'GIT_PAUSED', message: s.detail, estado: s };
      if (!s.git || !s.remote) return { ok: false, code: 'SEM_NUVEM', message: 'Este projeto ainda não tem nuvem.', estado: s };
      if (s.conflicts || s.kind === 'destacado') return { ok: false, code: 'CONFLITO', message: s.detail, ajuda: textoAjuda('a pasta tem um conflito ou está numa versão antiga.'), estado: s };
      if (s.ahead > 0 && s.behind > 0) return { ok: false, code: 'DIVERGIU', message: 'A nuvem e este computador mudaram ao mesmo tempo. A Bancada não junta sozinha: peça ajuda à IA.', ajuda: textoAjuda('a nuvem e a minha pasta ganharam versões diferentes ao mesmo tempo e preciso juntar sem perder nada.'), estado: s };
      if (!(s.behind > 0)) return { ok: true, nada: true, message: 'Não há novidade na nuvem.', estado: s };
      // --ff-only: só avança em linha reta. Se não der, o git não mexe em nada.
      const r = await this._git(dir, ['pull', '--ff-only', '--no-rebase'], { read: false, hooks: true, timeout: T_NET });
      if (!r.ok) {
        const ex = explicarFalhaRede(r.err);
        const sobrescreve = /would be overwritten|overwritten by merge|untracked working tree files/i.test(r.err);
        const msg = ex ? ex.message : sobrescreve ? 'Você tem mudanças que bateriam com as da nuvem. Guarde uma versão antes, ou peça ajuda à IA.' : 'Não deu para trazer as novidades sem risco. Nada foi alterado.';
        return { ok: false, code: ex ? ex.code : sobrescreve ? 'SOBREPOE' : 'NAO_DEU', message: msg, ajuda: textoAjuda('não consegui trazer as novidades do GitHub para esta pasta.', r.err), estado: await this.estadoDir(dir) };
      }
      return { ok: true, message: 'Novidades trazidas.', estado: await this.estadoDir(dir) };
    });
  }
  async trazer(projectId) { const d = this.dirOf(projectId); if (d.error) return d.error; return this.trazerDir(d.dir); }

  // ---------- contas ----------
  async ghInfo() {
    const bin = this.ghBin();
    if (!bin) return { installed: false };
    const v = await runBin(bin, ['--version'], { timeout: 15000, env: this.env('gh'), cwd: this.home });
    const m = /gh version (\d+\.\d+\.\d+)/.exec(v.out);
    return { installed: true, path: bin, version: m ? m[1] : null };
  }
  async contas({ force = false } = {}) {
    if (!force && this.acct && Date.now() - this.acct.at < ACCOUNTS_TTL) return this.acct.data;
    const info = await this.ghInfo();
    if (!info.installed) return { ok: true, installed: false, logged: false, accounts: [], active: null };
    const r = await this._gh(['auth', 'status', '--hostname', GH_HOST], { timeout: 25000 });
    const accounts = parseGhAuth(r.out + '\n' + r.err);
    const data = { ok: true, installed: true, version: info.version, logged: accounts.some(a => a.ok), accounts, active: (accounts.find(a => a.active) || {}).login || null };
    this.acct = { at: Date.now(), data };
    return data;
  }
  async trocarConta(login) {
    if (!LOGIN_RE.test(String(login || ''))) return { ok: false, code: 'INVALID', message: 'Conta inválida.' };
    const c = await this.contas({ force: true });
    if (!c.accounts.some(a => a.login === login && a.ok)) return { ok: false, code: 'INVALID', message: 'Essa conta não está conectada neste computador.' };
    const r = await this._gh(['auth', 'switch', '--hostname', GH_HOST, '--user', login]);
    this.acct = null;
    if (!r.ok) return { ok: false, code: 'GH', message: 'Não consegui trocar de conta.', ajuda: textoAjuda('não consegui trocar de conta do GitHub.', r.err) };
    return { ok: true, contas: await this.contas({ force: true }) };
  }
  // comando do terminal de login (o processo principal decide; a página só pede "conectar")
  loginExec() {
    const bin = this.ghBin();
    if (!bin) { const e = new Error('O GitHub CLI não está instalado. Clique em Instalar primeiro.'); e.code = 'INVALID'; throw e; }
    return plat.renderCommand({ tokens: [bin, 'auth', 'login', '--web', '--git-protocol', 'https', '--hostname', GH_HOST].map(v => ({ v, quote: true })) }, this.win);
  }
  // depois do login: liga o git ao gh (o git pede a senha ao gh, que usa o cofre do sistema) e devolve as contas
  async finishLogin() {
    this.acct = null;
    const c = await this.contas({ force: true });
    if (c.logged) await this._gh(['auth', 'setup-git', '--hostname', GH_HOST]);
    return c;
  }

  // ---------- criar repositório ----------
  async criarRepoDir(dir, { nome, publico = false, confirmaPublico = false, ignorarSegredos = false } = {}) {
    if (!nomeRepoValido(nome)) return { ok: false, code: 'INVALID', message: 'O nome só pode ter letras, números, ponto, traço e sublinhado (sem espaço nem acento).' };
    if (publico && confirmaPublico !== true) return { ok: false, code: 'PUBLICO', message: 'Repositório público precisa de confirmação: qualquer pessoa na internet poderá ver todo o conteúdo.' };
    const safe = gitSafe(dir);
    if (!safe.ok) return { ok: false, code: 'GIT_PAUSED', message: 'Git pausado nesta pasta por segurança.' };
    const c = await this.contas();
    if (!c.installed) return { ok: false, code: 'SEM_GH', message: 'Instale o GitHub CLI em Ajustes → Contas primeiro.' };
    if (!c.logged) return { ok: false, code: 'SEM_LOGIN', message: 'Conecte sua conta do GitHub em Ajustes → Contas primeiro.' };
    return this._excl(dir, async () => {
      if (safe.repo) {
        const r = await this._remoteName(dir, null);
        if (r) return { ok: false, code: 'JA_TEM', message: 'Este projeto já tem uma nuvem.' };
      } else {
        // pasta sem histórico: começa um (ramo main)
        const i = await this._git(dir, ['init'], { read: false });
        if (!i.ok) return { ok: false, code: 'GIT', message: 'Não consegui começar o histórico de versões.', ajuda: textoAjuda('o git init falhou.', i.err) };
        await this._git(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main'], { read: false });
      }
      const hasCommit = (await this._git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD'])).ok;
      if (!hasCommit) {
        // o gh precisa de pelo menos uma versão para mandar
        this.busy.delete(dir);
        const g = await this.guardarDir(dir, 'Primeira versão', { ignorarSegredos });
        this.busy.add(dir);
        if (!g.ok) return g;
        if (g.nada) return { ok: false, code: 'VAZIA', message: 'A pasta está vazia. Crie algum arquivo antes de mandar para a nuvem.' };
      }
      const args = ['repo', 'create', nome, publico ? '--public' : '--private', '--source', dir, '--remote', 'origin', '--push'];
      const r = await this._gh(args, { cwd: dir, timeout: T_NET });
      this.acct = null;
      if (!r.ok) {
        const ex = explicarFalhaRede(r.err);
        const existe = /already exists|name already/i.test(r.err);
        return { ok: false, code: existe ? 'NOME_EM_USO' : ex ? ex.code : 'GH', message: existe ? 'Você já tem um repositório com esse nome no GitHub. Escolha outro nome.' : ex ? ex.message : 'Não consegui criar o repositório.', ajuda: textoAjuda('não consegui criar o repositório no GitHub.', r.err), estado: await this.estadoDir(dir) };
      }
      return { ok: true, publico: !!publico, message: publico ? 'Repositório público criado.' : 'Repositório privado criado e enviado.', estado: await this.estadoDir(dir) };
    });
  }
  async criarRepo(projectId, opts) { const d = this.dirOf(projectId); if (d.error) return d.error; return this.criarRepoDir(d.dir, opts); }

  // ---------- abrir projeto que já está no GitHub ----------
  async listarRepos() {
    const c = await this.contas();
    if (!c.installed) return { ok: false, code: 'SEM_GH', message: 'Instale o GitHub CLI em Ajustes → Contas primeiro.' };
    if (!c.logged) return { ok: false, code: 'SEM_LOGIN', message: 'Conecte sua conta do GitHub primeiro.' };
    const r = await this._gh(['repo', 'list', '--limit', '100', '--json', 'name,nameWithOwner,description,isPrivate,updatedAt'], { timeout: 40000 });
    if (!r.ok) { const ex = explicarFalhaRede(r.err); return { ok: false, code: ex ? ex.code : 'GH', message: ex ? ex.message : 'Não consegui listar seus repositórios.' }; }
    let arr; try { arr = JSON.parse(r.out); } catch { arr = null; }
    if (!Array.isArray(arr)) return { ok: false, code: 'GH', message: 'A resposta do GitHub veio num formato inesperado.' };
    const repos = arr.filter(x => x && slugValido(x.nameWithOwner)).slice(0, 100).map(x => ({
      name: String(x.name), nameWithOwner: x.nameWithOwner, description: String(x.description || '').slice(0, 200), isPrivate: !!x.isPrivate, updatedAt: String(x.updatedAt || ''),
    })).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    return { ok: true, repos, conta: c.active };
  }
  raiz() {
    try { const r = this.projectsRootFn && this.projectsRootFn(); if (r) return r; } catch {}
    return path.join(this.home, 'Documents', 'Bancada');
  }
  // parentDir opcional (a pessoa escolheu outra pasta). Nunca sobrescreve pasta existente; nunca caminho de rede.
  async clonarRepo({ repo, parentDir } = {}) {
    if (!slugValido(repo)) return { ok: false, code: 'INVALID', message: 'Repositório inválido.' };
    const name = repo.split('/')[1];
    const parent = parentDir ? String(parentDir) : this.raiz();
    if (plat.isNetworkPath(parent) || !path.isAbsolute(parent)) return { ok: false, code: 'INVALID', message: 'Escolha uma pasta do disco deste computador.' };
    if (this.job) return { ok: false, code: 'OCUPADO', message: 'Já estou baixando ou instalando outra coisa. Espere terminar.' };
    let real;
    try { fs.mkdirSync(parent, { recursive: true }); real = fs.realpathSync(parent); if (!fs.statSync(real).isDirectory()) throw 0; }
    catch { return { ok: false, code: 'INVALID', message: 'Não consegui usar essa pasta.' }; }
    const target = path.join(real, name);
    if (fs.existsSync(target)) return { ok: false, code: 'PASTA_EXISTE', message: `Já existe uma pasta chamada "${name}" em ${real}. Escolha outra pasta para baixar, ou abra a que já existe como projeto.` };
    const c = await this.contas();
    if (!c.installed) return { ok: false, code: 'SEM_GH', message: 'Instale o GitHub CLI em Ajustes → Contas primeiro.' };
    if (!c.logged) return { ok: false, code: 'SEM_LOGIN', message: 'Conecte sua conta do GitHub primeiro.' };
    this.job = { kind: 'clone' };
    // reserva o nome de forma atômica (revisão v0.9, LOW-1): se algo criar a pasta enquanto conferimos a conta, não clonamos
    // e, se o clone falhar, só apagamos a pasta que NÓS criamos (vazia no início)
    try { fs.mkdirSync(target); } catch { this.job = null; return { ok: false, code: 'PASTA_EXISTE', message: `Já existe uma pasta chamada "${name}" em ${real}.` }; }
    try {
      this.onLog({ kind: 'clone', text: `Baixando ${repo} para ${target}…\n` });
      const r = await this._gh(['repo', 'clone', repo, target], { cwd: real, timeout: T_JOB });
      if (!r.ok) {
        const ex = explicarFalhaRede(r.err);
        // se falhou no meio, não deixa pasta pela metade (só se fomos nós que criamos: ela não existia antes)
        try { fs.rmSync(target, { recursive: true, force: true }); } catch {}
        return { ok: false, code: ex ? ex.code : 'GH', message: ex ? ex.message : 'Não consegui baixar o projeto.', ajuda: textoAjuda('não consegui baixar um repositório do GitHub.', r.err) };
      }
      return { ok: true, dir: target, name };
    } finally { this.job = null; }
  }

  // ---------- instalar o gh ----------
  log(text) { this.onLog({ kind: 'install', text: String(text).slice(0, 4000) }); }
  _download(url, dest) {
    if (this.fetchFileFn) return this.fetchFileFn(url, dest);
    const curl = this.win ? plat.sys32('curl.exe') : '/usr/bin/curl';
    return new Promise((resolve) => {
      execFile(curl, ['-fsSL', '--proto', '=https', '--proto-redir', '=https', '--tlsv1.2', '--max-time', '300', '-o', dest, url], { timeout: 330000, windowsHide: true }, (err) => resolve(!err));
    });
  }
  static sha256(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
  async _brewPath() { if (this.brewOpt !== undefined) return this.brewOpt; for (const b of ['/opt/homebrew/bin/brew', '/usr/local/bin/brew']) { try { fs.accessSync(b, fs.constants.X_OK); return b; } catch {} } return null; }

  async instalarGh() {
    if (this.job) return { ok: false, code: 'OCUPADO', message: 'Já estou instalando ou baixando outra coisa. Espere terminar.' };
    if ((await this.ghInfo()).installed) return { ok: true, ja: true, message: 'O GitHub CLI já está instalado.', info: await this.ghInfo() };
    this.job = { kind: 'install', proc: null, cancelled: false };
    const done = async (res) => { this.acct = null; if (res.ok) res.info = await this.ghInfo(); return res; };
    try {
      if (this.win) {
        this.log('Instalando o GitHub CLI pelo winget (instalador oficial do Windows)…\n');
        // v1.0 win: caminho absoluto do winget (nome solto = procurar na pasta atual primeiro: resíduo do F-005)
        const winget = this.wingetBin !== undefined ? this.wingetBin : require('./win-health').wingetPath();
        const r = winget ? await this._job(winget, ['install', '--id', 'GitHub.cli', '-e', '--accept-source-agreements', '--accept-package-agreements']) : { ok: false, missing: true };
        if (r.missing) return { ok: false, code: 'SEM_WINGET', message: 'Não encontrei o winget. Baixe o instalador em cli.github.com e instale; depois volte aqui.' };
        // o winget põe em Program Files; o PATH desta janela pode não ter mudado, por isso o ghBin() procura lá também
        if (!this.ghBin()) return { ok: false, code: 'GH', message: 'A instalação terminou, mas não achei o GitHub CLI. Feche e abra a Bancada e tente de novo.' };
        return done({ ok: true, message: 'GitHub CLI instalado.' });
      }
      const brew = await this._brewPath();
      if (brew) {
        this.log('Instalando o GitHub CLI pelo Homebrew…\n');
        const r = await this._job(brew, ['install', 'gh'], { env: { HOMEBREW_NO_ENV_HINTS: '1', HOMEBREW_NO_INSTALL_CLEANUP: '1' } });
        if (this.job.cancelled) return { ok: false, code: 'CANCELADO', message: 'Instalação cancelada.' };
        if (r.ok && this.ghBin()) return done({ ok: true, message: 'GitHub CLI instalado.' });
        this.log('O Homebrew não conseguiu. Tentando o instalador oficial direto…\n');
      }
      return done(await this._instalarZip());
    } finally { this.job = null; }
  }
  // Mac sem Homebrew: zip oficial de versão fixa, hash fixo, em ~/.local/bin (sem sudo)
  async _instalarZip() {
    const spec = this.release.mac[this.arch === 'arm64' ? 'arm64' : 'x64'];
    if (!spec) return { ok: false, code: 'GH', message: 'Não tenho instalador para este tipo de computador.' };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-gh-'));
    try {
      const zip = path.join(tmp, spec.file);
      this.log(`Baixando o GitHub CLI ${this.release.version} (oficial):\n  ${this.release.base}${spec.file}\n`);
      if (!(await this._download(this.release.base + spec.file, zip)) || !fs.existsSync(zip)) return { ok: false, code: 'SEM_INTERNET', message: 'Não consegui baixar o instalador. Confira a internet e tente de novo.' };
      const sum = GitHub.sha256(zip);
      if (sum !== spec.sha256) { this.log('✕ O arquivo baixado não bate com a assinatura esperada. Parei por segurança.\n'); return { ok: false, code: 'HASH', message: 'O arquivo baixado não é o esperado (assinatura diferente). Parei por segurança e não instalei nada.' }; }
      this.log('✓ Assinatura (SHA-256) conferida.\n');
      const out = path.join(tmp, 'x');
      const u = await runBin('/usr/bin/unzip', ['-q', '-o', zip, '-d', out], { timeout: 60000 });
      const bin = path.join(out, spec.dir, 'bin', 'gh');
      if (!u.ok || !fs.existsSync(bin)) return { ok: false, code: 'GH', message: 'Não consegui abrir o instalador baixado.' };
      const dest = path.join(this.home, '.local', 'bin');
      fs.mkdirSync(dest, { recursive: true });
      const final = path.join(dest, 'gh'); const part = final + '.bancada-novo';
      fs.copyFileSync(bin, part); fs.chmodSync(part, 0o755); fs.renameSync(part, final);
      const v = await runBin(final, ['--version'], { timeout: 15000, env: this.env('gh') });
      if (!v.ok) return { ok: false, code: 'GH', message: 'Instalei, mas o programa não abriu.' };
      this.log(`✓ GitHub CLI instalado em ${final.replace(this.home, '~')}\n`);
      return { ok: true, message: 'GitHub CLI instalado.' };
    } catch (e) { return { ok: false, code: 'GH', message: 'Não consegui instalar: ' + redact(e.message) };
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
  }
  _job(bin, args, { env = {} } = {}) {
    return new Promise((resolve) => {
      let p; let log = 0;
      try { p = spawn(bin, args, { cwd: this.home, env: { ...this.env('gh'), ...env, TERM: 'dumb', NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); }
      catch (e) { resolve({ ok: false, missing: e.code === 'ENOENT' }); return; }
      this.job.proc = p;
      const timer = setTimeout(() => { this.log('\n[tempo esgotado: 10 min]\n'); try { p.kill('SIGKILL'); } catch {} }, T_JOB);
      const add = (d) => { if (log < MAX_LOG) { log += d.length; this.log(d.toString('utf8')); } };
      p.stdout.on('data', add); p.stderr.on('data', add);
      p.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, missing: e.code === 'ENOENT' }); });
      p.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0 }); });
    });
  }
  cancelar() {
    if (!(this.job && this.job.proc)) return false;
    this.job.cancelled = true;
    const pid = this.job.proc.pid;
    if (this.win && pid) { try { spawn(plat.sys32('taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {} }
    else { try { this.job.proc.kill('SIGTERM'); } catch {} }
    return true;
  }
}

// ---------- API para o agente central (outro épico a expõe pelo MCP, sempre com cartão de confirmação) ----------
// Contrato: cada função recebe o id do projeto e devolve SEMPRE um objeto { ok, ... } (não lança por erro "de gente":
// sem pasta, sem nuvem, sem login, conflito). Quem chama mostra `message` e, se houver, oferece `ajuda` à IA.
//   estado(projectId)            → somente leitura (nem olha a nuvem). { ok, kind, label, detail, branch, hash, changed, ahead, behind, remote, mensagemSugerida, canGuardar, canMandar, canTrazer, canCriar }
//   guardar(projectId, msg)      → ESCREVE no repositório local (commit de tudo que mudou). Exige confirmação do usuário. msg vazia = sugestão local.
//   mandar(projectId)            → ESCREVE na internet (push, nunca --force). Exige confirmação do usuário.
let current = null;
function init(opts) { current = new GitHub(opts); return current; }
function inst() { if (!current) throw new Error('github.js: init() não foi chamado'); return current; }
const estado = (projectId, opts) => inst().estado(projectId, opts);
const guardar = (projectId, msg, opts) => inst().guardar(projectId, msg, opts);
const mandar = (projectId) => inst().mandar(projectId);

module.exports = { GitHub, init, estado, guardar, mandar,
  GH_RELEASE, redact, parseRemoteUrl, parseBranchStatus, sugerirMensagem, parseGhAuth, nomeRepoValido, slugValido, arquivosSecretos, textoAjuda, classificar, explicarFalhaRede };
