// Tarefa isolada (v0.9, D1): uma cópia de trabalho do projeto (git worktree) por tarefa, numa branch própria, para o Claude
// mexer sem encostar no que o usuário tem aberto. Concluir junta na branch de origem (merge --no-ff, SÓ local); com
// conflito, desfaz e avisa. Descartar apaga a cópia e a branch. NUNCA faz push.
// Segurança: só execFile('git', [...]) com lista de argumentos (sem shell); nome da tarefa validado; todo caminho de cópia
// conferido com realpath dentro da pasta da Bancada; git automático só em repositório que passa pelo git-safe; os comandos
// que escrevem rodam com os hooks do repositório desligados (um .git baixado pode trazer hook de checkout/merge).
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { SAFE_GIT, BIN_CWD, check: gitSafe, PAUSED_MSG } = require('./git-safe');
const plat = require('./platform');

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const BRANCH_PREFIX = 'tarefa/';
const BRANCH_RE = /^tarefa\/[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_ENV_FILE = 1024 * 1024;     // .env maior que 1 MB não é copiado
const MAX_ENV_FILES = 30;
const MAX_LIST = 200;                 // arquivos mostrados no resumo
const TIMEOUT = 20000;

function fail(code, msg) { const e = new Error(msg); e.code = code; return e; }

function validName(name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) throw fail('INVALID', 'nome da tarefa: letras minúsculas, números e hífen (até 40, começando por letra ou número)');
  return name;
}

// realpath do trecho que já existe + o resto (a pasta da tarefa ainda não existe quando conferimos)
function realOfExisting(p) {
  let cur = path.resolve(String(p)); const rest = [];
  for (let n = 0; n < 64; n++) {
    try { return path.join(fs.realpathSync(cur), ...rest.reverse()); }
    catch { const up = path.dirname(cur); if (up === cur) return null; rest.push(path.basename(cur)); cur = up; }
  }
  return null;
}
function isInside(base, p) {
  const rb = realOfExisting(base); const rp = realOfExisting(p);
  if (!rb || !rp) return false;
  const [a, b] = plat.IS_WIN ? [rb.toLowerCase(), rp.toLowerCase()] : [rb, rp];
  return b !== a && b.startsWith(a + path.sep);
}

const slugOf = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

// parse de "git diff --name-status -z": status, caminho (e, em renomear/copiar, o caminho novo)
function parseNameStatus(raw) {
  const t = String(raw).split('\0'); const out = [];
  for (let i = 0; i < t.length && out.length < MAX_LIST; i++) {
    const code = t[i]; if (!code) continue;
    if (/^[RC]/.test(code)) { i++; out.push({ code: code[0], path: t[++i] || '' }); } else out.push({ code: code[0], path: t[++i] || '' });
  }
  return out.filter(f => f.path);
}
// "git status --porcelain=v1 -z": "XY caminho" (renomear traz o caminho de origem como item extra)
function parsePorcelain(raw) {
  const t = String(raw).split('\0'); const out = [];
  for (let i = 0; i < t.length && out.length < MAX_LIST; i++) {
    const e = t[i]; if (e.length < 4) continue;
    const xy = e.slice(0, 2); if (/[RC]/.test(xy)) i++;
    out.push({ code: xy.trim()[0] === '?' ? '?' : (xy[1] !== ' ' ? xy[1] : xy[0]), path: e.slice(3) });
  }
  return out;
}

// comando de instalar dependências, pelo gerenciador que o projeto já usa (sem package.json: nada)
function depsCommand(dir) {
  const has = (f) => fs.existsSync(path.join(dir, f));
  if (!has('package.json')) return null;
  return has('pnpm-lock.yaml') ? 'pnpm install' : has('yarn.lock') ? 'yarn install' : 'npm install';
}

class Worktrees {
  // dir: pasta onde ficam as cópias (<pasta de dados da Bancada>/worktrees) · store: banco (tabela tasks)
  constructor({ store, dir }) {
    this.store = store; this.base = path.resolve(dir);
    this.noHooks = process.platform === 'win32' ? 'NUL' : '/dev/null';   // revisão v0.9 LOW-3: nada que o agente da tarefa possa plantar
    this.ident = new Map();
  }

  // ---------- git ----------
  git(dir, args, { write = false, timeout = TIMEOUT, input = null, maxBuffer = 8 * 1024 * 1024, env = null } = {}) {
    const pre = [...SAFE_GIT, ...(write ? ['-c', `core.hooksPath=${this.noHooks}`] : []), '-C', dir];
    const e = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no', ...(write ? {} : { GIT_OPTIONAL_LOCKS: '0' }), ...(env || {}) };
    return new Promise((resolve) => {
      const p = execFile('git', [...pre, ...args], { cwd: BIN_CWD, windowsHide: true, timeout, maxBuffer, env: e },
        (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || (err && err.message) || '') }));
      if (input != null) p.stdin.end(input);
    });
  }
  async must(dir, args, opts) {
    const r = await this.git(dir, args, opts);
    if (!r.ok) throw fail('GIT', `git ${args[0]} falhou: ${r.err.trim().slice(0, 300)}`);
    return r.out;
  }
  assertSafe(dir) { const s = gitSafe(dir); if (!s.ok) throw fail('GIT_PAUSED', s.reason || PAUSED_MSG); }
  // sem nome/e-mail no git, o commit da junção falharia: identidade neutra só para este comando
  async identityEnv(root) {
    if (this.ident.has(root)) return this.ident.get(root);
    const r = await this.git(root, ['config', '--get', 'user.email']);
    const env = r.ok && r.out.trim() ? {} : { GIT_AUTHOR_NAME: 'Bancada', GIT_AUTHOR_EMAIL: 'bancada@localhost', GIT_COMMITTER_NAME: 'Bancada', GIT_COMMITTER_EMAIL: 'bancada@localhost' };
    this.ident.set(root, env); if (this.ident.size > 50) this.ident.delete(this.ident.keys().next().value);
    return env;
  }

  // ---------- caminhos ----------
  projectDir(project) { return path.join(this.base, `${slugOf(project.name) || 'projeto'}-${String(project.id).slice(-6).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`); }
  mustBeInside(p) { if (!isInside(this.base, p)) throw fail('PATH_DENIED', 'a pasta da tarefa fica fora da pasta da Bancada: recusado'); return p; }

  // raiz do repositório de uma tarefa: pela própria cópia; se ela sumiu, pela pasta do projeto que tem a branch
  async repoRoot(task, project) {
    if (fs.existsSync(task.path)) {
      const r = await this.git(task.path, ['rev-parse', '--git-common-dir']);
      if (r.ok && r.out.trim()) { const c = path.resolve(task.path, r.out.trim()); if (path.basename(c) === '.git') return path.dirname(c); }
    }
    for (const d of (project && project.paths) || []) {
      const t = await this.git(d, ['rev-parse', '--show-toplevel']);
      if (!t.ok) continue;
      const root = t.out.trim();
      if ((await this.git(root, ['show-ref', '--verify', '--quiet', `refs/heads/${task.branch}`])).ok) return root;
    }
    return null;
  }

  // ---------- criar ----------
  async create(project, { name, copyEnv = true, repoIdx = 0, installDeps = false } = {}) {
    const nm = validName(name);
    const dir = (project.paths || [])[repoIdx];
    if (!dir) throw fail('NO_DIR', 'o projeto não tem pasta');
    this.assertSafe(dir);
    const top = await this.git(dir, ['rev-parse', '--show-toplevel']);
    if (!top.ok) throw fail('NOT_GIT', 'esta pasta não é um repositório git: a tarefa isolada precisa dele');
    const root = top.out.trim();
    if (!(await this.git(root, ['rev-parse', '--verify', 'HEAD'])).ok) throw fail('NO_COMMIT', 'o repositório ainda não tem nenhum commit: salve um antes');
    const cur = (await this.git(root, ['branch', '--show-current'])).out.trim();
    if (!cur) throw fail('DETACHED', 'a pasta principal não está em nenhuma branch: volte para uma branch e tente de novo');
    const branch = BRANCH_PREFIX + nm;
    if (this.store.listTasks(project.id).some(t => t.name === nm)) throw fail('EXISTS', 'já existe uma tarefa com este nome neste projeto');
    if ((await this.git(root, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])).ok) throw fail('EXISTS', `a branch ${branch} já existe`);
    const wt = path.join(this.projectDir(project), nm);
    this.mustBeInside(wt);
    if (fs.existsSync(wt)) throw fail('EXISTS', 'já existe uma pasta com este nome na área das tarefas');
    fs.mkdirSync(path.dirname(wt), { recursive: true, mode: 0o700 });
    this.mustBeInside(wt);                       // de novo, agora com a pasta-mãe criada (links simbólicos)
    const dirty = parsePorcelain(await this.must(root, ['status', '--porcelain=v1', '-z'])).length;
    await this.must(root, ['worktree', 'add', '-b', branch, wt, 'HEAD'], { write: true, timeout: 120000 });
    try {
      const copied = copyEnv ? await this.copyEnvFiles(root, wt) : [];
      const task = this.store.createTask({ project_id: project.id, name: nm, branch, path: wt, base_branch: cur, port: this.store.nextTaskPort() });
      // instalar dependências: a Bancada só diz QUAL comando; quem roda é um terminal da tarefa, à vista do usuário
      return { task, copied, dirtyMain: dirty, installCommand: installDeps ? depsCommand(wt) : null };
    } catch (e) {
      await this.git(root, ['worktree', 'remove', '--force', wt], { write: true });
      await this.git(root, ['branch', '-D', branch], { write: true });
      throw e;
    }
  }

  // só .env* que o git ignora (segredos de desenvolvimento que não vão no clone); ≤ 1 MB, arquivo comum, sem link
  async copyEnvFiles(root, wt) {
    const r = await this.git(root, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']);
    if (!r.ok) return [];
    const done = [];
    for (const rel of r.out.split('\0')) {
      if (done.length >= MAX_ENV_FILES) break;
      if (!rel || rel.endsWith('/') || rel.includes('\0') || path.isAbsolute(rel)) continue;
      const parts = rel.split('/');
      if (parts.includes('..') || parts.includes('node_modules') || parts.includes('.git') || !/^\.env/.test(parts[parts.length - 1])) continue;
      const src = path.join(root, ...parts); const dst = path.join(wt, ...parts);
      try {
        const st = fs.lstatSync(src);
        if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_ENV_FILE) continue;
        if (!isInside(wt, dst)) continue;
        fs.mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 });
        if (!isInside(wt, dst)) continue;
        fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
        try { fs.chmodSync(dst, 0o600); } catch {}
        done.push(rel);
      } catch {}
    }
    return done;
  }

  // ---------- ver ----------
  mustTask(id) {
    const t = this.store.getTask(id);
    if (!t || (t.status !== 'active' && t.status !== 'orphan')) throw fail('NOT_FOUND', 'tarefa não existe (ou já foi concluída)');
    return t;
  }

  // resumo para a tela antes de concluir: o que já está salvo na branch (commits) e o que ainda não foi salvo
  async summary(id) {
    const task = this.mustTask(id);
    this.mustBeInside(task.path);
    if (!fs.existsSync(task.path)) throw fail('ORPHAN', 'a pasta desta tarefa não existe mais');
    this.assertSafe(task.path);
    const range = `${task.base_branch}...${task.branch}`;
    const names = await this.git(task.path, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--name-status', '-z', '--end-of-options', range]);
    const stat = await this.git(task.path, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--shortstat', '--end-of-options', range]);
    const ahead = await this.git(task.path, ['rev-list', '--count', '--end-of-options', `${task.base_branch}..${task.branch}`]);
    const dirty = await this.git(task.path, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
    return { task, baseBranch: task.base_branch, ahead: Number(ahead.out.trim()) || 0, files: names.ok ? parseNameStatus(names.out) : [],
      shortstat: stat.out.trim(), dirty: dirty.ok ? parsePorcelain(dirty.out) : [] };
  }

  // ---------- concluir ----------
  // commitMessage: se a cópia tem mudanças ainda não salvas, a tela pede a mensagem; sem ela, recusa (DIRTY)
  // beforeRemove: chamado depois que a junção deu certo e antes de apagar a cópia (a Bancada fecha os terminais dela)
  async conclude(id, { commitMessage = null, beforeRemove = null } = {}) {
    const task = this.mustTask(id);
    this.mustBeInside(task.path);
    if (!BRANCH_RE.test(task.branch)) throw fail('INVALID', 'branch da tarefa inválida');
    if (!fs.existsSync(task.path)) throw fail('ORPHAN', 'a pasta desta tarefa não existe mais: descarte o registro');
    const project = this.store.getProject(task.project_id);
    const root = await this.repoRoot(task, project);
    if (!root) throw fail('NOT_GIT', 'não achei o repositório desta tarefa');
    this.assertSafe(root); this.assertSafe(task.path);
    const cur = (await this.git(root, ['branch', '--show-current'])).out.trim();
    if (cur !== task.base_branch) throw fail('WRONG_BRANCH', `a pasta principal está em "${cur || 'nenhuma branch'}" e a tarefa saiu de "${task.base_branch}". Volte para "${task.base_branch}" e tente de novo.`);
    if ((await this.git(root, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).ok) throw fail('MERGE_BLOCKED', 'a pasta principal está no meio de uma junção (merge). Termine ou desfaça ela antes.');
    const env = await this.identityEnv(root);
    const dirty = parsePorcelain(await this.must(task.path, ['status', '--porcelain=v1', '-z', '--untracked-files=all']));
    if (dirty.length) {
      const msg = String(commitMessage || '').trim();
      if (!msg) throw fail('DIRTY', `a tarefa tem ${dirty.length} arquivo(s) ainda não salvos: escreva uma mensagem para salvar e juntar`);
      await this.must(task.path, ['add', '-A'], { write: true });
      await this.must(task.path, ['commit', '-F', '-'], { write: true, input: msg.slice(0, 2000), env, timeout: 60000 });
    }
    const ahead = Number((await this.git(task.path, ['rev-list', '--count', '--end-of-options', `${task.base_branch}..${task.branch}`])).out.trim()) || 0;
    if (!ahead) return { merged: false, empty: true, message: 'a tarefa não tem nenhuma mudança salva para juntar' };
    const m = await this.git(root, ['merge', '--no-ff', '-m', `Junta a tarefa "${task.name}"`, task.branch], { write: true, env, timeout: 60000 });
    if (!m.ok) {
      const conflict = (await this.git(root, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).ok;
      if (!conflict) throw fail('MERGE_BLOCKED', `não deu para juntar: ${(m.err || m.out).trim().slice(0, 300)}`);
      const files = (await this.git(root, ['diff', '--name-only', '--diff-filter=U', '-z'])).out.split('\0').filter(Boolean).slice(0, MAX_LIST);
      await this.git(root, ['merge', '--abort'], { write: true });
      return { merged: false, conflict: true, files, message: 'A tarefa mexe nos mesmos trechos que a branch principal. Nada foi alterado: peça ao Claude da tarefa para atualizar com a principal, ou junte à mão.' };
    }
    const hash = (await this.git(root, ['rev-parse', '--short', 'HEAD'])).out.trim();
    this.store.setTaskStatus(task.id, 'done');
    if (beforeRemove) { try { await beforeRemove(task); } catch {} }
    const cleaned = await this.removeCopy(root, task);
    return { merged: true, hash, base: task.base_branch, cleaned };
  }

  // depois de juntada, a cópia e a branch não servem mais (o que sobrou nela é só arquivo ignorado: node_modules, .env)
  async removeCopy(root, task) {
    let ok = true;
    if (fs.existsSync(task.path)) ok = (await this.git(root, ['worktree', 'remove', '--force', task.path], { write: true })).ok;
    await this.git(root, ['worktree', 'prune'], { write: true });
    if (BRANCH_RE.test(task.branch)) ok = (await this.git(root, ['branch', '-d', task.branch], { write: true })).ok && ok;
    return ok;
  }

  // ---------- descartar ----------
  async discard(id, { beforeRemove = null } = {}) {
    const task = this.mustTask(id);
    this.mustBeInside(task.path);
    if (!BRANCH_RE.test(task.branch)) throw fail('INVALID', 'branch da tarefa inválida');
    const project = this.store.getProject(task.project_id);
    const root = await this.repoRoot(task, project);
    if (beforeRemove) { try { await beforeRemove(task); } catch {} }
    if (root) {
      this.assertSafe(root);
      if (fs.existsSync(task.path)) await this.git(root, ['worktree', 'remove', '--force', task.path], { write: true });
      await this.git(root, ['worktree', 'prune'], { write: true });
      await this.git(root, ['branch', '-D', task.branch], { write: true });
    }
    this.store.setTaskStatus(task.id, 'discarded');
    return { discarded: true, repo: !!root };
  }

  // ---------- ao abrir o app: limpar registro e listar órfãs ----------
  // órfã = tarefa ativa cuja pasta sumiu ou que o git não conhece mais. Não apaga nada do disco: só avisa.
  async prune() {
    const open = this.store.listOpenTasks();
    const roots = new Map();
    for (const t of open) {
      if (!isInside(this.base, t.path)) continue;
      const project = this.store.getProject(t.project_id);
      const root = await this.repoRoot(t, project).catch(() => null);
      if (!root) { if (!fs.existsSync(t.path) && t.status === 'active') this.store.setTaskStatus(t.id, 'orphan'); continue; }
      if (!roots.has(root)) {
        if (gitSafe(root).ok) await this.git(root, ['worktree', 'prune'], { write: true });
        const list = gitSafe(root).ok ? await this.git(root, ['worktree', 'list', '--porcelain']) : { ok: false, out: '' };
        const known = new Set(list.out.split('\n').filter(l => l.startsWith('worktree ')).map(l => realOfExisting(l.slice(9))));
        roots.set(root, list.ok ? known : null);
      }
      const known = roots.get(root);
      const here = fs.existsSync(t.path) && (!known || known.has(realOfExisting(t.path)));
      if (!here && t.status === 'active') this.store.setTaskStatus(t.id, 'orphan');
      else if (here && t.status === 'orphan') this.store.setTaskStatus(t.id, 'active');
    }
    return this.store.listOpenTasks().filter(t => t.status === 'orphan');
  }
}

module.exports = { Worktrees, depsCommand, validName, isInside, parseNameStatus, parsePorcelain, NAME_RE, BRANCH_RE };
