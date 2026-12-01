// Aba Mudanças (BP-2026-11-05-001 E2): o que mudou desde o último commit, diff por arquivo e commit dos SELECIONADOS.
// Nunca faz push. Sempre execFile (sem shell) e "--" antes dos caminhos; cada caminho passa pela guarda do files.js.
'use strict';
// Segurança: um .git/config de repositório baixado pode mandar o git rodar programa (fsmonitor, filtro, gpg…) num simples
// status/log; a Bancada roda git sozinha em toda pasta de projeto → git-safe confere a config antes e pausa se for o caso.
const { SAFE_GIT, BIN_CWD, check: gitSafe } = require('./git-safe');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { resolveInside, readHead } = require('./files');

const MAX_DIFF = 1024 * 1024;
const MAX_ENTRIES = 2000;

// v1.0 perm (T3.6): os hooks do repositório (pre-commit, husky…) rodam programas do projeto: só quando a pessoa clica em Guardar
// NESTE computador (hooks:true). Pelo celular, e em tudo o que a Bancada faz sozinha, ficam desligados (core.hooksPath vazio).
function noHooksEnv(env) {
  const n = Number(env.GIT_CONFIG_COUNT) || 0;
  env[`GIT_CONFIG_KEY_${n}`] = 'core.hooksPath'; env[`GIT_CONFIG_VALUE_${n}`] = process.platform === 'win32' ? 'NUL' : '/dev/null';
  env.GIT_CONFIG_COUNT = String(n + 1);
  return env;
}
// pasta do executável: nunca conteúdo de projeto (no Windows um git.exe na pasta atual seria achado primeiro — LC-WIN-01)

function run(root, args, { timeout = 8000, maxBuffer = 4 * 1024 * 1024, input, hooks = false } = {}) {
  const safe = gitSafe(root);
  if (!safe.ok) return Promise.resolve({ ok: false, out: '', err: safe.reason, paused: true });
  return new Promise((resolve) => {
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
    if (!hooks) noHooksEnv(env);
    const p = execFile('git', [...SAFE_GIT, '-C', root, ...args], { cwd: BIN_CWD, timeout, maxBuffer, env },
      (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || (err && err.message) || '') }));
    if (input != null) { p.stdin.end(input); }
  });
}

// porcelain v2 -z: caminhos relativos à raiz do REPOSITÓRIO; convertemos para relativos à pasta do projeto
function parseStatus(raw, prefix = '') {
  const parts = raw.split('\0');
  const out = [];
  for (let i = 0; i < parts.length && out.length < MAX_ENTRIES; i++) {
    const line = parts[i]; if (!line) continue;
    const strip = (p) => (prefix && p.startsWith(prefix) ? p.slice(prefix.length) : p);
    if (line.startsWith('? ')) { out.push({ path: strip(line.slice(2)), code: '?', staged: false }); continue; }
    if (line.startsWith('! ')) continue;
    const f = line.split(' ');
    if (f[0] === '1') { const xy = f[1]; out.push({ path: strip(f.slice(8).join(' ')), code: codeOf(xy), staged: xy[0] !== '.' }); }
    else if (f[0] === '2') { const xy = f[1]; out.push({ path: strip(f.slice(9).join(' ')), from: strip(parts[++i] || ''), code: 'R', staged: xy[0] !== '.' }); }
    else if (f[0] === 'u') out.push({ path: strip(f.slice(10).join(' ')), code: 'U', staged: false });
  }
  return out;
}
function codeOf(xy) { const c = xy[1] !== '.' ? xy[1] : xy[0]; return c === 'M' || c === 'A' || c === 'D' || c === 'R' || c === 'C' ? (c === 'C' ? 'A' : c) : 'M'; }

async function status(root) {
  const safe = gitSafe(root);
  if (!safe.ok) return { git: false, paused: true, reason: safe.reason, files: [] };
  const top = await run(root, ['rev-parse', '--show-prefix']);
  if (!top.ok) return { git: false, files: [] };
  const prefix = top.out.trim();
  const st = await run(root, ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--', '.']);
  const br = await run(root, ['branch', '--show-current']);
  const files = st.ok ? parseStatus(st.out, prefix) : [];
  return { git: true, branch: br.ok ? br.out.trim() || null : null, files, truncated: files.length >= MAX_ENTRIES };
}

async function diff(root, rel) {
  const abs = resolveInsideOrDeleted(root, rel);
  const st = await status(root);
  if (st.paused) return { text: '', note: st.reason };
  const entry = st.files.find(f => f.path === rel);
  if (!entry) return { text: '', note: 'sem mudanças neste arquivo' };
  if (entry.code === '?' || (entry.code === 'A' && !(await run(root, ['rev-parse', '--verify', 'HEAD'])).ok)) {
    // arquivo novo: mostra o conteúdo inteiro como adicionado
    // só o começo (MAX_DIFF) e só arquivo comum: FIFO não trava, arquivo de gigabytes não vai inteiro para a memória
    let buf, size; try { ({ buf, size } = readHead(abs, MAX_DIFF)); } catch { return { text: '', note: 'não deu para ler o arquivo' }; }
    if (buf.subarray(0, 8192).includes(0)) return { text: '', note: 'arquivo binário novo' };
    const body = buf.toString('utf8');
    return { text: `--- /dev/null\n+++ b/${rel}\n` + body.split('\n').map(l => '+' + l).join('\n'), truncated: size > MAX_DIFF, code: entry.code };
  }
  const r = await run(root, ['diff', 'HEAD', '--no-ext-diff', '--no-textconv', '--no-color', '--', rel], { maxBuffer: MAX_DIFF * 2 });
  let text = r.out;
  const truncated = text.length > MAX_DIFF;
  if (truncated) text = text.slice(0, MAX_DIFF);
  return { text, truncated, code: entry.code };
}

// arquivo apagado não existe no disco: aceita se o caminho (sem resolver o arquivo) cai dentro da pasta
function resolveInsideOrDeleted(root, rel) {
  try { return resolveInside(root, rel); }
  catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
    const dir = path.dirname(rel) === '.' ? '' : path.dirname(rel);
    let parent; try { parent = resolveInside(root, dir); } catch (e2) { if (e2.code === 'NOT_FOUND') return path.join(fs.realpathSync(root), rel); throw e2; }
    return path.join(parent, path.basename(rel));
  }
}

// commit só dos arquivos escolhidos, que precisam estar na lista de mudanças. Sem push.
async function commit(root, files, message, { hooks = false } = {}) {
  const msg = String(message || '').trim();
  if (!msg) { const e = new Error('escreva a mensagem do commit'); e.code = 'INVALID'; throw e; }
  const st = await status(root);
  if (st.paused) { const e = new Error(st.reason); e.code = 'GIT_PAUSED'; throw e; }
  if (!st.git) { const e = new Error('esta pasta não é um repositório git'); e.code = 'INVALID'; throw e; }
  const changed = new Map(st.files.map(f => [f.path, f]));
  const pick = [...new Set(files)];
  if (!pick.length) { const e = new Error('marque pelo menos um arquivo'); e.code = 'INVALID'; throw e; }
  const paths = [];
  for (const f of pick) {
    const ent = changed.get(f);
    if (!ent) { const e = new Error(`"${f}" não está nas mudanças`); e.code = 'INVALID'; throw e; }
    resolveInsideOrDeleted(root, f);
    paths.push(f); if (ent.from) paths.push(ent.from);
  }
  const add = await run(root, ['add', '-A', '--', ...paths]);
  if (!add.ok) { const e = new Error('git add falhou: ' + add.err.slice(0, 300)); e.code = 'GIT'; throw e; }
  // a mensagem vai por stdin (-F -): sem limite de linha de comando e sem interpretar nada
  const c = await run(root, ['commit', '-F', '-', '--', ...paths], { input: msg, timeout: 60000, hooks: hooks === true });
  if (!c.ok) { const e = new Error('git commit falhou: ' + (c.err || c.out).slice(0, 400)); e.code = 'GIT'; throw e; }
  const h = await run(root, ['log', '-1', '--format=%h']);
  return { hash: h.out.trim(), files: pick.length };
}

// v1.0 diff: retrato das mudanças para o resumo (números por arquivo + diff curto). Só leitura, sem hooks (SAFE_GIT em run()).
const MAX_SNAP_DIFF = 12 * 1024;
function parseNumstat(raw) {
  const out = new Map();
  for (const l of String(raw || '').split('\n')) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(l); if (!m) continue;
    out.set(m[3], { add: m[1] === '-' ? 0 : Number(m[1]), del: m[2] === '-' ? 0 : Number(m[2]), binary: m[1] === '-' });
  }
  return out;
}
async function snapshot(root) {
  const st = await status(root);
  if (st.paused) return { git: false, paused: true, reason: st.reason, files: [] };
  if (!st.git) return { git: false, files: [] };
  const hasHead = (await run(root, ['rev-parse', '--verify', 'HEAD'])).ok;
  const base = hasHead ? ['HEAD'] : [];
  const flags = ['--no-ext-diff', '--no-textconv', '--no-color'];
  const ns = await run(root, ['diff', ...base, '--numstat', '--relative', '--no-renames', ...flags, '--', '.'], { maxBuffer: 2 * 1024 * 1024 });
  const nums = parseNumstat(ns.out);
  const df = await run(root, ['diff', ...base, '-U1', '--relative', '--no-renames', ...flags, '--', '.'], { maxBuffer: MAX_SNAP_DIFF * 4 });
  const files = st.files.map(f => ({ ...f, ...(nums.get(f.path) || {}) }));
  return { git: true, branch: st.branch, files, diffText: df.out.slice(0, MAX_SNAP_DIFF), truncated: df.out.length > MAX_SNAP_DIFF };
}

module.exports = { status, diff, commit, parseStatus, snapshot, parseNumstat, noHooksEnv };
