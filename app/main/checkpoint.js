// Rede de segurança da IA local (BP-2026-12-04-001 E4): "foto" invisível do projeto antes de cada pedido + Desfazer.
//
// Por que existe: na prova de 04/12 a IA local (modelo pequeno) sobrescreveu um arquivo do usuário sem pedir. O git do
// usuário salvou, mas só porque havia commit. Aqui a Bancada guarda o estado da pasta SEM mexer no git da pessoa:
//   - índice temporário (GIT_INDEX_FILE = cópia do índice real) → `git add -A` → `write-tree` → `commit-tree` →
//     `update-ref refs/bancada/ia-local/<ms>`. Pega arquivos novos, respeita o .gitignore;
//   - o índice real, o HEAD, o branch e o stash do usuário NÃO mudam (o teste confere);
//   - Desfazer = antes de tudo uma foto do agora (para dar para refazer), depois volta os arquivos do ponto escolhido
//     (checkout com índice temporário) e apaga os que nasceram depois dele. Arquivos ignorados não entram na foto; se a IA
//     mudar o .gitignore, um arquivo antes ignorado pode entrar e ser apagado no Desfazer (o conteúdo fica no ponto de refazer).
// Segurança: git só depois do git-safe (config que roda programa, ex.: filtro clean no `add`, pausa tudo); argumentos em
// lista (execFileSync), nada de shell; caminhos de arquivo conferidos contra a raiz do repositório antes de apagar.
// Este arquivo também roda DENTRO do pi (cópia em <dados>/ia-local/guarda/), por isso só usa módulos do Node + git-safe.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const gitSafe = require('./git-safe');

const PREFIX = 'refs/bancada/ia-local/';
const KEEP = 20;
const MAX_LIST = 2000;            // arquivos mostrados na prévia do Desfazer
const TIMEOUT = 60 * 1000;
// hooks do git desligados (revisão 07/12, C4): um post-checkout/reference-transaction editado pela IA rodaria no clique do
// Desfazer. hooksPath aponta para uma pasta vazia nossa; --literal-pathspecs: nome de arquivo com * ? :(…) é só nome (C8).
let NO_HOOKS = null;
function noHooksDir() {
  if (!NO_HOOKS) { NO_HOOKS = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-sem-hooks-')); }
  return NO_HOOKS;
}
const IDENT = { GIT_AUTHOR_NAME: 'Bancada', GIT_AUTHOR_EMAIL: 'bancada@localhost', GIT_COMMITTER_NAME: 'Bancada', GIT_COMMITTER_EMAIL: 'bancada@localhost' };

function err(msg, code) { return Object.assign(new Error(msg), { code }); }

class Checkpoints {
  constructor({ gitBin = 'git', keep = KEEP, now = () => Date.now() } = {}) { this.gitBin = gitBin; this.keep = keep; this.now = now; }

  git(top, args, { env = {}, input = null, buffer = false } = {}) {
    const out = execFileSync(this.gitBin, [...gitSafe.SAFE_GIT, '-c', `core.hooksPath=${noHooksDir()}`, '--literal-pathspecs', '-C', top, ...args], {
      cwd: gitSafe.BIN_CWD, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...env },
      input, timeout: TIMEOUT, maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    });
    return buffer ? out : out.toString('utf8').trim();
  }

  // raiz do repositório (ou null = pasta sem git). Repositório com config que roda programa → erro PAUSED.
  top(dir) {
    if (!dir || !fs.existsSync(dir)) throw err('pasta não existe', 'INVALID');
    // config do repositório que roda programa (ex.: filtro clean, que o `git add` executaria) → nada de git aqui
    const safe = gitSafe.check(dir);
    if (safe && safe.paused) throw gitSafe.pausedError();
    let top;
    try { top = this.git(dir, ['rev-parse', '--show-toplevel']); } catch { return null; }
    return path.resolve(top);
  }

  status(dir) {
    let top; try { top = this.top(dir); } catch (e) { return { git: true, paused: true, error: e.message }; }
    if (!top) return { git: false };
    return { git: true, top, count: this.list(dir).length };
  }

  // árvore do estado atual (sem criar ref), usando uma cópia do índice real (rápido: aproveita o cache de stat)
  treeNow(top, scope = '.') {
    const real = this.git(top, ['rev-parse', '--git-path', 'index']);
    const realAbs = path.isAbsolute(real) ? real : path.join(top, real);
    const tmp = path.join(os.tmpdir(), `bancada-idx-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
    try {
      // a cópia mantém a data do índice real: o git compara a data de cada arquivo com a do índice para achar mudança
      // "no mesmo segundo e do mesmo tamanho" (racy git). Com a data nova da cópia, essa mudança passava batida.
      if (fs.existsSync(realAbs)) { const st = fs.statSync(realAbs); fs.copyFileSync(realAbs, tmp); fs.utimesSync(tmp, st.atime, st.mtime); }
      const env = { GIT_INDEX_FILE: tmp };
      this.git(top, ['add', '-A', '--', scope], { env });
      return this.git(top, ['write-tree'], { env });
    } finally { try { fs.unlinkSync(tmp); } catch {} try { fs.unlinkSync(tmp + '.lock'); } catch {} }
  }

  // a foto e o Desfazer valem só para a pasta do projeto, mesmo quando o repositório começa acima dela
  // (projeto dentro de um repositório maior: o Desfazer nunca mexe nas outras pastas do repositório)
  scope(top, dir) {
    let real; try { real = fs.realpathSync(dir); } catch { real = path.resolve(dir); }
    const topReal = fs.realpathSync(top);
    const rel = path.relative(topReal, real);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw err('pasta fora do repositório', 'INVALID');
    return rel ? rel.split(path.sep).join('/') : '.';
  }

  head(top) { try { return this.git(top, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']); } catch { return null; } }

  // lista do mais novo ao mais velho: [{ ref, commit, tree, at }]
  list(dir) {
    const top = this.top(dir);
    if (!top) return [];
    const out = this.git(top, ['for-each-ref', '--format=%(refname) %(objectname) %(tree) %(subject)', PREFIX]);
    return out.split('\n').filter(Boolean).map(l => { const [ref, commit, tree, ...rest] = l.split(' '); const subj = rest.join(' ');
      return { ref, commit, tree, at: Number(ref.slice(PREFIX.length)) || 0, kind: /antes de desfazer/.test(subj) ? 'desfazer' : 'pedido' }; })
      .sort((a, b) => b.at - a.at);
  }

  snapshot(dir, label = 'antes do pedido') {
    const top = this.top(dir);
    if (!top) return { git: false };
    const tree = this.treeNow(top, this.scope(top, dir));
    const last = this.list(top)[0];
    if (last && last.tree === tree) return { git: true, ref: last.ref, at: last.at, same: true };
    const parent = this.head(top);
    const commit = this.git(top, ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', `Bancada IA local: ${String(label).slice(0, 80)}`], { env: IDENT });
    let at = this.now();
    while (this.list(top).some(c => c.at === at)) at++;
    const ref = PREFIX + at;
    this.git(top, ['update-ref', ref, commit]);
    this.prune(top);
    return { git: true, ref, at, same: false };
  }

  prune(top) {
    for (const c of this.list(top).slice(this.keep)) { try { this.git(top, ['update-ref', '-d', c.ref]); } catch {} }
  }

  resolve(top, ref) {
    const c = ref ? this.list(top).find(x => x.ref === ref) : this.list(top)[0];
    if (!c) throw err('não há ponto de volta guardado', 'NOT_FOUND');
    return c;
  }

  // o que muda se voltar ao ponto: [{ action: 'voltar' | 'apagar' | 'recriar', path }]
  diff(dir, ref = null) {
    const top = this.top(dir);
    if (!top) return { git: false, files: [] };
    const c = this.resolve(top, ref);
    const sc = this.scope(top, dir);
    const now = this.treeNow(top, sc);
    const raw = this.git(top, ['diff-tree', '-r', '-z', '--no-renames', '--name-status', c.tree, now, '--', sc], { buffer: true }).toString('utf8');
    const parts = raw.split('\0').filter(Boolean);
    const files = [];
    for (let i = 0; i + 1 < parts.length && files.length < MAX_LIST; i += 2) {
      const st = parts[i][0]; const p = parts[i + 1];
      files.push({ action: st === 'A' ? 'apagar' : st === 'D' ? 'recriar' : 'voltar', path: p });
    }
    return { git: true, ref: c.ref, at: c.at, files, truncated: parts.length / 2 > MAX_LIST };
  }

  restore(dir, ref = null) {
    const top = this.top(dir);
    if (!top) throw err('pasta sem git: não há ponto de volta', 'INVALID');
    const c = this.resolve(top, ref);
    const sc = this.scope(top, dir);
    const before = this.snapshot(dir, 'antes de desfazer');   // dá para refazer
    const now = this.treeNow(top, sc);
    const raw = this.git(top, ['diff-tree', '-r', '-z', '--no-renames', '--name-status', c.tree, now, '--', sc], { buffer: true }).toString('utf8');
    const parts = raw.split('\0').filter(Boolean);
    const toDelete = []; const toRestore = [];
    for (let i = 0; i + 1 < parts.length; i += 2) (parts[i][0] === 'A' ? toDelete : toRestore).push(parts[i + 1]);
    const rootReal = fs.realpathSync(path.join(top, sc));   // apagar só dentro da pasta do projeto
    for (const rel of toDelete) {
      const abs = path.resolve(top, rel);
      let parentReal; try { parentReal = fs.realpathSync(path.dirname(abs)); } catch { continue; }
      if (parentReal !== rootReal && !parentReal.startsWith(rootReal + path.sep)) continue;   // nunca fora do repositório
      try { fs.unlinkSync(path.join(parentReal, path.basename(abs))); } catch {}
    }
    if (toRestore.length) {
      const tmp = path.join(os.tmpdir(), `bancada-idx-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
      try {
        // --pathspec-from-file: nomes com espaço/acento passam sem problema, sem limite de linha de comando
        this.git(top, ['checkout', c.commit, '--pathspec-from-file=-', '--pathspec-file-nul'], { env: { GIT_INDEX_FILE: tmp }, input: toRestore.join('\0') });
      } finally { try { fs.unlinkSync(tmp); } catch {} }
    }
    return { ok: true, ref: c.ref, undoRef: before.ref || null, restored: toRestore.length, deleted: toDelete.length };
  }

  // botão "Proteger com git": só cria o repositório local (sem remoto, sem commit). Nunca automático.
  init(dir) {
    if (!dir || !fs.existsSync(dir)) throw err('pasta não existe', 'INVALID');
    if (this.top(dir)) return { ok: true, already: true };
    execFileSync(this.gitBin, [...gitSafe.SAFE_GIT, '-c', `core.hooksPath=${noHooksDir()}`, 'init', '-q', dir], { cwd: gitSafe.BIN_CWD, timeout: TIMEOUT, windowsHide: true, stdio: 'ignore' });
    return { ok: true, already: false };
  }
}

module.exports = { Checkpoints, PREFIX, KEEP };
