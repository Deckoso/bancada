// git automático só em repositório que não pede para rodar programa.
// Um .git/config que veio junto com a pasta (zip com .git, pasta compartilhada, clone de terceiro) pode mandar o git rodar
// programa num simples status/log/diff: filtro clean/smudge, fsmonitor, gpg.program, pager, textconv, driver de merge…
// Os nomes de filtro e de driver são livres, então não dá para desligar tudo por -c. Por isso, antes de qualquer git que a
// Bancada roda sozinha, a config LOCAL do repositório é lida COMO TEXTO (sem chamar o git) — com os arquivos de include e o
// config.worktree — e, se houver chave desse tipo, o git automático fica pausado naquela pasta.
// A config do próprio usuário (~/.gitconfig) é dele e não entra aqui.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const plat = require('./platform');
const { execFileSync } = require('child_process');

// valem mais que a config do repositório; o diff ainda vai com --no-ext-diff --no-textconv
// protocol.ext/fd: um remote "ext::<comando>" é um programa; a config local pode liberar — o -c da linha de comando vence
// (pentest 2026-11-30: fetch automático do quadro Nuvem rodava o comando de um remote ext::)
// safe.bareRepository=explicit: uma pasta de projeto que É um repositório bare (com core.worktree) não vira repositório sem
// --git-dir explícito (pentest 2026-11-30: o git usava a config dela e a trava nem via repositório ali)
const SAFE_GIT = ['-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', '-c', 'protocol.ext.allow=never', '-c', 'protocol.fd.allow=never',
  '-c', 'safe.bareRepository=explicit'];
const PAUSED_MSG = 'git pausado: este repositório define programas na configuração dele';
// pasta atual de TODO git que a Bancada roda: a do executável dela, nunca a do projeto. No Windows um nome solto ("git") é
// procurado primeiro na pasta atual do processo filho — e a pasta atual herdada do app não é garantida (LC-WIN-01, F-005).
const BIN_CWD = path.dirname(process.execPath);
const MAX_FILE = 256 * 1024;
const MAX_INCLUDES = 10;

// chaves que fazem o git rodar programa (seção[.subseção].chave, em minúsculas; '*' = subseção qualquer)
const RISKY = [
  /^core\.(fsmonitor|sshcommand|pager|editor|hookspath|askpass|gitproxy|alternaterefscommand)$/,
  /^filter\..+\.(clean|smudge|process)$/,
  /^gpg\.program$/, /^gpg\..+\.program$/, /^gpg\..+\.defaultkeycommand$/,   // ssh: comando que devolve a chave ao assinar
  /^protocol\./,                                       // protocol.ext.allow / protocol.allow: libera transporte que é comando
  /^(difftool|mergetool)\..+\.cmd$/,
  /^diff\.external$/, /^diff\..+\.(textconv|command)$/,
  /^merge\..+\.driver$/,
  /^credential\.helper$/, /^credential\..+\.helper$/,
  /^uploadpack\./,
  /^sequence\.editor$/,
  /^pager\./,
  /^remote\..+\.(uploadpack|receivepack|vcs)$/,
  /^include\./, /^includeif\./,
];
const BOOL = /^(true|false|yes|no|on|off|1|0|)$/i;

function isRisky(key, value) {
  if (/^submodule\..+\.update$/.test(key)) return /^\s*!/.test(String(value == null ? '' : value));   // "!comando"
  if (key === 'core.fsmonitor') return !BOOL.test(String(value == null ? '' : value).trim());   // true = o daemon do próprio git
  return RISKY.some(re => re.test(key));
}

// Leitor do formato de config do git, só o necessário para achar as chaves: [seção], [seção "sub"], [seção.sub],
// "chave = valor", "chave" sozinha (= true), comentários # e ;, continuação com \ no fim da linha.
function parseConfig(text) {
  const out = [];
  let section = '';
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    while (/\\$/.test(line) && i + 1 < lines.length) line = line.slice(0, -1) + lines[++i];
    let s = line.trim();
    if (!s || s[0] === '#' || s[0] === ';') continue;
    if (s[0] === '[') {
      const m = /^\[\s*([A-Za-z0-9.-]+)\s*(?:"((?:[^"\\]|\\.)*)")?\s*\]\s*(.*)$/.exec(s);
      if (!m) { section = '?'; continue; }
      const [name, ...dotted] = m[1].split('.');
      const sub = m[2] != null ? m[2].replace(/\\(.)/g, '$1') : dotted.length ? dotted.join('.').toLowerCase() : null;
      section = name.toLowerCase() + (sub != null ? '.' + sub.toLowerCase() : '');
      s = m[3].trim();                       // "[core] pager = x" na mesma linha também vale
      if (!s || s[0] === '#' || s[0] === ';') continue;
    }
    const m = /^([A-Za-z][A-Za-z0-9-]*)\s*(?:=\s*(.*))?$/.exec(s);
    if (!m) continue;
    let value = m[2] == null ? null : m[2].replace(/\s*[#;].*$/, '').replace(/^"(.*)"$/, '$1');
    out.push({ key: `${section}.${m[1].toLowerCase()}`, value });
  }
  return out;
}

// pasta .git do repositório que contém `dir` (como o git procura: sobe até achar .git, pasta ou arquivo "gitdir:")
function findGitDir(dir) {
  let cur; try { cur = path.resolve(dir); } catch { return null; }
  for (let n = 0; n < 64; n++) {
    const dotgit = path.join(cur, '.git');
    let st = null; try { st = fs.statSync(dotgit); } catch {}
    if (st && st.isDirectory()) return { gitDir: dotgit, commonDir: dotgit };
    if (st && st.isFile()) {
      let txt = ''; try { txt = fs.readFileSync(dotgit, 'utf8').slice(0, 4096); } catch {}
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(txt);
      if (!m) return null;
      const gitDir = path.resolve(cur, m[1]);
      let commonDir = gitDir;
      try { const c = fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim(); if (c) commonDir = path.resolve(gitDir, c); } catch {}
      return { gitDir, commonDir };
    }
    const up = path.dirname(cur);
    if (up === cur) return null;
    cur = up;
  }
  return null;
}

function expandInclude(p, baseDir) {
  if (!p) return null;
  let s = String(p).trim();
  if (s.startsWith('~/') || s.startsWith('~\\')) s = path.join(os.homedir(), s.slice(2));
  if (plat.isNetworkPath(s)) return { net: true };             // nunca abrir caminho de rede só para ler (SMB/NTLM)
  if (/^%\(/.test(s)) return null;                             // %(prefix)/… — da instalação do git, não do repositório
  return { file: path.resolve(baseDir, s) };
}

// lê a config local (e o que ela inclui) sem executar nada; devolve { files: [{file, mtimeMs, size}], risky: [chaves] }
function scanRepo(dir, located) {
  const loc = located === undefined ? findGitDir(dir) : located;
  if (!loc) return { repo: false, files: [], risky: [] };
  const queue = [path.join(loc.commonDir, 'config'), path.join(loc.gitDir, 'config.worktree')];
  const seen = new Set(); const files = []; const risky = new Set();
  while (queue.length && seen.size < MAX_INCLUDES + 2) {
    const file = queue.shift();
    if (seen.has(file)) continue; seen.add(file);
    let st; try { st = fs.statSync(file); } catch { files.push({ file, mtimeMs: 0, size: -1 }); continue; }
    files.push({ file, mtimeMs: st.mtimeMs, size: st.size });
    if (!st.isFile()) continue;
    if (st.size > MAX_FILE) { risky.add('(config grande demais para conferir)'); continue; }
    let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const { key, value } of parseConfig(text)) {
      if (isRisky(key, value)) risky.add(key);
      if (/^include(if\..*)?\.path$/.test(key)) {
        const inc = expandInclude(value, path.dirname(file));
        if (inc && inc.net) risky.add(key + ' (caminho de rede)');
        else if (inc && inc.file) queue.push(inc.file);
      }
    }
  }
  return { repo: true, files, risky: [...risky].slice(0, 20) };
}

// decisão por pasta, em cache; vale enquanto nenhum dos arquivos lidos mudar (mtime/tamanho) e o .git for o mesmo
const cache = new Map();
const sigOf = (files) => files.map(f => { let st = null; try { st = fs.statSync(f.file); } catch {} return `${f.file}|${st ? st.mtimeMs : 0}|${st ? st.size : -1}`; }).join('\n');

// ---- onde o git acha o repositório (pentest 2026-11-30): a procura própria (findGitDir) diferia da do git — .git vazio
// (o git sobe ao pai), arquivo .git/commondir, pasta que é um gitdir — e a trava conferia a config errada. Agora quem
// responde é o próprio git, com o SAFE_GIT: `rev-parse` só descobre (não roda filtro, hook nem fsmonitor).
const T_PROBE = 5000;
function probe(args) {
  try {
    return execFileSync('git', [...SAFE_GIT, ...args], { encoding: 'utf8', timeout: T_PROBE, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
      cwd: BIN_CWD,   // Windows: nunca procurar git.exe na pasta do projeto (LC-WIN-01)
      stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' } });
  } catch { return null; }
}
function locate(dir) {
  let out = probe(['-C', dir, 'rev-parse', '--path-format=absolute', '--absolute-git-dir', '--git-common-dir']);
  if (out == null) {   // git antigo (sem --path-format): o common-dir vem relativo à pasta
    out = probe(['-C', dir, 'rev-parse', '--absolute-git-dir', '--git-common-dir']);
    if (out == null) return null;
  }
  const [gitDir, common] = out.split(/\r?\n/);
  if (!gitDir) return null;
  return { gitDir: path.resolve(gitDir), commonDir: path.resolve(dir, common || gitDir) };
}

// chaves locais como o PRÓPRIO git as lê (pentest 2026-11-30: o leitor de texto juntava a linha seguinte a um comentário
// terminado em '\' e perdia a chave que o git lia). --no-includes: include.* já pausa por si, e nada de abrir o arquivo
// incluído (caminho de rede). null = este git não lista com escopo (antigo): fica só o leitor de texto.
function gitKeys(dir) {
  const out = probe(['-C', dir, 'config', '--no-includes', '--list', '--show-scope', '--show-origin', '-z']);
  if (out == null) return null;
  const tok = out.split('\0'); const keys = []; const files = new Set();
  for (let i = 0; i + 2 < tok.length; i += 3) {
    const scope = tok[i], origin = tok[i + 1], kv = tok[i + 2];
    if (scope !== 'local' && scope !== 'worktree') continue;
    const nl = kv.indexOf('\n');
    keys.push({ key: (nl < 0 ? kv : kv.slice(0, nl)).toLowerCase(), value: nl < 0 ? null : kv.slice(nl + 1) });
    if (origin.startsWith('file:')) files.add(path.resolve(dir, origin.slice(5)));
  }
  return { keys, files: [...files] };
}

// submódulos (pentest 2026-11-30): o git status entra em cada submódulo e usa a config DELE (.git/modules/<nome>/config),
// que a trava não olhava. Cada submódulo declarado no .gitmodules passa pela mesma conferência (até 16, 3 níveis).
const MAX_SUBMODULES = 16;
function submodulePaths(dir) {
  const top = probe(['-C', dir, 'rev-parse', '--show-toplevel']);
  if (!top) return { top: null, paths: [] };
  const root = path.resolve(top.split(/\r?\n/)[0]);
  const gm = path.join(root, '.gitmodules');
  if (!fs.existsSync(gm)) return { top: root, paths: [] };
  const out = probe(['config', '-f', gm, '--no-includes', '-z', '--get-regexp', '^submodule\\..*\\.path$']);
  if (out == null) return { top: root, paths: [] };
  const paths = out.split('\0').filter(Boolean).map(rec => { const nl = rec.indexOf('\n'); return nl < 0 ? '' : rec.slice(nl + 1); })
    .filter(p => p && !path.isAbsolute(p) && !p.split(/[\\/]/).includes('..')).map(p => path.join(root, p));
  return { top: root, paths };
}
function inspectSubmodules(dir, depth, seen) {
  const { top, paths } = submodulePaths(dir);
  const risky = []; const files = top ? [path.join(top, '.gitmodules')] : [];
  if (paths.length > MAX_SUBMODULES || (paths.length && depth >= 3)) return { risky: ['(submódulos demais para conferir)'], files };
  for (const p of paths) {
    if (!fs.existsSync(p)) continue;
    const loc = locate(p);
    if (!loc || seen.has(loc.gitDir)) continue;      // submódulo não iniciado: o git não entra nele
    seen.add(loc.gitDir);
    const r = scanRepo(p, loc); const g = gitKeys(p);
    const keys = new Set(r.risky); if (g) for (const { key, value } of g.keys) if (isRisky(key, value)) keys.add(key);
    for (const k of keys) risky.push(`submódulo ${path.relative(top, p)}: ${k}`);
    files.push(...r.files.map(f => f.file), ...(g ? g.files : []));
    const sub = inspectSubmodules(p, depth + 1, seen);
    risky.push(...sub.risky); files.push(...sub.files);
  }
  return { risky, files };
}

function check(dir) {
  const key = String(dir);
  const loc = locate(key);
  const hit = cache.get(key);
  if (hit && hit.loc === (loc && loc.gitDir) && hit.sig === sigOf(hit.files)) return hit.result;
  const r = scanRepo(key, loc);
  if (loc) {
    const g = gitKeys(key);
    if (g) {
      const risky = new Set(r.risky);
      for (const { key: k, value } of g.keys) if (isRisky(k, value)) risky.add(k);
      r.risky = [...risky].slice(0, 20);
      for (const f of g.files) if (!r.files.some(x => x.file === f)) { let st = null; try { st = fs.statSync(f); } catch {} r.files.push({ file: f, mtimeMs: st ? st.mtimeMs : 0, size: st ? st.size : -1 }); }
    }
    const sub = inspectSubmodules(key, 0, new Set([loc.gitDir]));
    if (sub.risky.length) r.risky = [...new Set([...r.risky, ...sub.risky])].slice(0, 20);
    for (const f of sub.files) if (!r.files.some(x => x.file === f)) { let st = null; try { st = fs.statSync(f); } catch {} r.files.push({ file: f, mtimeMs: st ? st.mtimeMs : 0, size: st ? st.size : -1 }); }
  }
  const result = r.risky.length ? { ok: false, paused: true, reason: PAUSED_MSG, keys: r.risky } : { ok: true, repo: r.repo };
  cache.set(key, { loc: loc && loc.gitDir, files: r.files, sig: r.files.map(f => `${f.file}|${f.mtimeMs}|${f.size}`).join('\n'), result });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return result;
}

function pausedError() { const e = new Error(PAUSED_MSG); e.code = 'GIT_PAUSED'; return e; }

module.exports = { SAFE_GIT, PAUSED_MSG, BIN_CWD, check, parseConfig, findGitDir, locate, scanRepo, isRisky, pausedError, _cache: cache };
