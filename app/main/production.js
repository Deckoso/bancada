// Produção (v1.0, E8): o painel de manhã — andamento por projeto, o que está travado, quanto se produziu e uso das IAs.
// 100% local (D-8): lê só o que a Bancada já tem — o banco, o git dos projetos REGISTRADOS, o .planning/STATE.md deles, os
// números da barra de status do Claude (hooks/limits) e o estado do Codex que o codex-bridge já guarda. Nada de rede, nada de
// varrer o disco: só as pastas que a pessoa registrou, e só um arquivo por pasta.
// Memória: um snapshot em cache (5 min), um processo git por vez (em fila), um temporizador de amostragem (30 s),
// o contador de horas fica em 60 dias no kv. Só leitura (a única escrita é o contador de horas e o "dias parado" no kv).
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { SAFE_GIT, BIN_CWD, check: gitSafe } = require('./git-safe');
const { aggregate } = require('./status');
const { CHAT_PROJECT } = require('./db');

const CACHE_MS = 5 * 60 * 1000;
const FORCE_MIN_MS = 30 * 1000;            // "atualizar agora" não recalcula mais que 1 vez a cada 30 s
const SAMPLE_MS = 30 * 1000;
const SAVE_EVERY = 10;                     // grava o contador de horas a cada 10 amostras (5 min)
const KEEP_DAYS = 60;
const DAYS = 14;
const WEEKS = 8;
const GIT_TIMEOUT = 8000;
const GIT_MAX_OUT = 512 * 1024;
const MAX_PROJECTS = 40;
const MAX_PATHS = 3;
const MAX_STATE = 64 * 1024;
const MAX_LIMIT_FILES = 40;
const DEFAULT_STUCK_DAYS = 3;
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const DAY_MS = 24 * 3600 * 1000;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const startOfDay = (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const startOfWeek = (t) => { const d = new Date(startOfDay(t)); const wd = (d.getDay() + 6) % 7; return new Date(d.getFullYear(), d.getMonth(), d.getDate() - wd).getTime(); };   // segunda
const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const round1 = (n) => Math.round(n * 10) / 10;

// ---------- .planning/STATE.md (formatos variados: o que der para entender, sem inventar) ----------
const DONE_RE = /^(?:[✅☑✔]|(?:done|complete|completed|conclu[ií]d[oa]|pronto|ok)\b)/i;
const SKIP_RE = /^(?:deferred|adiado|cancel)/i;
function parsePlanning(text) {
  const t = String(text || '').slice(0, MAX_STATE);
  if (!t.trim()) return null;
  const title = clip((/^#\s+(.+)$/m.exec(t) || [])[1] || '', 90);
  const num = (k) => { const m = new RegExp(`^\\s*${k}\\s*:\\s*(\\d+)\\s*(?:#.*)?$`, 'mi').exec(t); return m ? Number(m[1]) : null; };
  const done = num('tasks_completed'), total = num('tasks_total');
  const status = clip((/^\s*status\s*:\s*(.+?)\s*(?:#.*)?$/mi.exec(t) || [])[1] || '', 40);
  let phase = clip((/^\s*current_(?:epic|story|phase)\s*:\s*(.+?)\s*(?:#.*)?$/mi.exec(t) || [])[1] || '', 60);
  // tabela de épicos: "| E1 nome | DONE | ... |" — o primeiro que não está pronto é a fase atual
  const rows = [];
  for (const l of t.split('\n')) {
    const m = /^\|\s*(E\d+[^|]*?)\s*\|\s*([^|]*?)\s*\|/.exec(l);
    if (m) rows.push({ name: clip(m[1], 60), st: m[2] });
  }
  const live = rows.filter(r => !SKIP_RE.test(r.st));
  let pct = null, source = null;
  if (total) { pct = Math.round(100 * Math.min(done || 0, total) / total); source = 'tarefas'; }
  else if (live.length) { pct = Math.round(100 * live.filter(r => DONE_RE.test(r.st)).length / live.length); source = 'épicos'; }
  else {
    const on = (t.match(/^\s*[-*]\s+\[[xX]\]/gm) || []).length, off = (t.match(/^\s*[-*]\s+\[ \]/gm) || []).length;
    if (on + off) { pct = Math.round(100 * on / (on + off)); source = 'lista'; }
  }
  if (!phase || /^(done|none|-)$/i.test(phase)) { const open = live.find(r => !DONE_RE.test(r.st)); phase = open ? open.name : (pct === 100 ? 'Concluído' : (status || '')); }
  if (pct == null && !phase && !title) return null;
  return { title, pct, phase, source: source || 'STATE.md', status };
}

function readState(dir) {
  try {
    const f = path.join(dir, '.planning', 'STATE.md');
    const st = fs.lstatSync(f);
    if (!st.isFile() || st.size > 4 * MAX_STATE) return null;       // link simbólico (lstat) ou arquivo gigante: não lê
    const fd = fs.openSync(f, 'r');
    try { const buf = Buffer.alloc(Math.min(st.size, MAX_STATE)); fs.readSync(fd, buf, 0, buf.length, 0); return parsePlanning(buf.toString('utf8')); }
    finally { fs.closeSync(fd); }
  } catch { return null; }
}

// ---------- git: commits (só horário), 1 processo por vez ----------
function gitEnv(win = process.platform === 'win32') {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  const n = Number(env.GIT_CONFIG_COUNT) || 0;
  env[`GIT_CONFIG_KEY_${n}`] = 'core.hooksPath'; env[`GIT_CONFIG_VALUE_${n}`] = win ? 'NUL' : '/dev/null';
  env.GIT_CONFIG_COUNT = String(n + 1);
  return env;
}
function commitTimes(dir, sinceMs) {
  return new Promise((resolve) => {
    if (!gitSafe(dir).ok) return resolve(null);
    const since = new Date(sinceMs).toISOString();
    execFile('git', [...SAFE_GIT, '-C', dir, 'log', '--branches', `--since=${since}`, '--format=%ct', '--no-merges', '--no-textconv', '--no-ext-diff', '-n', '5000', '--end-of-options', '--', '.'],
      { cwd: BIN_CWD, timeout: GIT_TIMEOUT, maxBuffer: GIT_MAX_OUT, env: gitEnv(), windowsHide: true },
      (err, out) => resolve(err ? null : String(out).split('\n').map(s => Number(s) * 1000).filter(n => Number.isFinite(n) && n > 0)));
  });
}
// fila: nunca dois git ao mesmo tempo, mesmo com dois snapshots pedidos juntos
let gitChain = Promise.resolve();
function queued(fn) { const p = gitChain.then(fn, fn); gitChain = p.catch(() => {}); return p; }

class Production {
  // store: db · limitsDir: <dados>/hooks (a barra de status grava em limits/) · codex(): estado do codex-bridge ·
  // attention(): snapshot da fila · busyTerms(): ids dos terminais com agente trabalhando agora · commits(dir, sinceMs): injetável nos testes
  constructor({ store, limitsDir = null, codex = () => null, attention = () => null, busyTerms = () => [], now = Date.now, commits = commitTimes, setT = setInterval, clearT = clearInterval }) {
    Object.assign(this, { store, limitsDir, codex, attention, busyTerms, now, commits, setT, clearT });
    this.cache = null; this.cacheAt = 0; this.inflight = null; this.lastForce = 0;
    this.timer = null; this.samples = 0; this.busy = this.loadBusy();
  }

  // ---- ajuste: "parado há X dias" ----
  stuckDays() { const n = Number(this.store.kvGet('prod_stuck_days', DEFAULT_STUCK_DAYS)); return Number.isInteger(n) && n >= 1 && n <= 60 ? n : DEFAULT_STUCK_DAYS; }
  setStuckDays(n) {
    n = Number(n); if (!Number.isInteger(n) || n < 1 || n > 60) throw new Error('Use um número de dias entre 1 e 60.');
    this.store.kvSet('prod_stuck_days', n); this.cache = null; return n;
  }

  // ---- horas de agente: amostra a cada 30 s quem está trabalhando; soma por dia e projeto (em segundos) ----
  loadBusy() { const v = this.store.kvGet('prod_busy', {}); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  start() { if (!this.timer) { this.timer = this.setT(() => this.sample(), SAMPLE_MS); if (this.timer && this.timer.unref) this.timer.unref(); } return this; }
  stop() { if (this.timer) { this.clearT(this.timer); this.timer = null; } this.flush(); }
  sample() {
    let ids = []; try { ids = this.busyTerms() || []; } catch { return; }
    const day = dayKey(this.now());
    for (const id of ids.slice(0, 50)) {
      const t = this.store.getTerminal(String(id)); if (!t || !ID_RE.test(String(t.project_id)) || t.project_id === CHAT_PROJECT) continue;
      const d = this.busy[day] || (this.busy[day] = {});
      d[t.project_id] = (d[t.project_id] || 0) + SAMPLE_MS / 1000;
    }
    if (++this.samples % SAVE_EVERY === 0) this.flush();
  }
  flush() {
    const keep = dayKey(this.now() - KEEP_DAYS * DAY_MS);
    for (const k of Object.keys(this.busy)) if (k < keep) delete this.busy[k];
    try { this.store.kvSet('prod_busy', this.busy); } catch {}
  }

  // ---- snapshot (cache de 5 min; chamadas juntas dividem o mesmo cálculo) ----
  async snapshot({ force = false } = {}) {
    const now = this.now();
    if (this.cache && now - this.cacheAt < CACHE_MS && !(force && now - this.lastForce >= FORCE_MIN_MS)) return this.cache;
    if (this.inflight) return this.inflight;
    if (force) this.lastForce = now;
    this.inflight = this.compute(now).then((s) => { this.cache = s; this.cacheAt = this.now(); return s; }).finally(() => { this.inflight = null; });
    return this.inflight;
  }
  invalidate() { this.cache = null; }

  async compute(now) {
    const db = this.store.db;
    const stuckDays = this.stuckDays();
    const projects = this.store.listProjects().filter(p => !p.system && p.id !== CHAT_PROJECT && p.status !== 'inbox').slice(0, MAX_PROJECTS);
    const byId = new Map(projects.map(p => [p.id, p]));
    const nameOf = (id) => (byId.get(id) || this.store.getProject(id) || {}).name || '';
    const today0 = startOfDay(now);
    const dayStarts = Array.from({ length: DAYS }, (_, i) => today0 - (DAYS - 1 - i) * DAY_MS);
    const week0 = startOfWeek(now);
    const weekStarts = Array.from({ length: WEEKS }, (_, i) => { const d = new Date(week0); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 7 * (WEEKS - 1 - i)).getTime(); });
    const since = Math.min(dayStarts[0], weekStarts[0]);

    // commits: 1 processo por vez, só pastas registradas
    const commitsBy = new Map();      // projectId -> [ms]
    for (const p of projects) {
      const all = [];
      for (const dir of (p.paths || []).slice(0, MAX_PATHS)) {
        if (typeof dir !== 'string' || !path.isAbsolute(dir)) continue;
        const r = await queued(() => this.commits(dir, since)).catch(() => null);
        if (r) all.push(...r);
      }
      commitsBy.set(p.id, all);
    }

    // tarefas fechadas: pendências concluídas (o db só tem a hora da última mudança)
    const doneRows = db.prepare("SELECT project_id, updated_at FROM items WHERE state='done' AND deleted=0 AND updated_at>=?").all(since);
    const sessionsLast = new Map(db.prepare('SELECT project_id, MAX(last_at) l FROM sessions_digest WHERE project_id IS NOT NULL GROUP BY project_id').all().map(r => [r.project_id, r.l]));

    const bucket = (times, starts, span) => starts.map((s) => times.filter(t => t >= s && t < s + span).length);
    const sumHours = (pid, fromDay) => { let s = 0; for (const [k, v] of Object.entries(this.busy)) if (k >= fromDay && v[pid]) s += v[pid]; return s / 3600; };
    const hoursOn = (starts, spanDays) => starts.map((s) => {
      let sec = 0;
      for (let i = 0; i < spanDays; i++) { const d = this.busy[dayKey(s + i * DAY_MS + 12 * 3600 * 1000)]; if (d) for (const v of Object.values(d)) sec += v; }
      return round1(sec / 3600);
    });
    const allCommits = [...commitsBy.values()].flat();
    const allDone = doneRows.map(r => r.updated_at);
    const dCommits = bucket(allCommits, dayStarts, DAY_MS), wCommits = bucket(allCommits, weekStarts, 7 * DAY_MS);
    const dTasks = bucket(allDone, dayStarts, DAY_MS), wTasks = bucket(allDone, weekStarts, 7 * DAY_MS);
    const dHours = hoursOn(dayStarts, 1), wHours = hoursOn(weekStarts, 7);
    const produced = {
      days: dayStarts.map((s, i) => ({ day: dayKey(s), at: s, commits: dCommits[i], tasks: dTasks[i], hours: dHours[i] })),
      weeks: weekStarts.map((s, i) => ({ start: dayKey(s), at: s, commits: wCommits[i], tasks: wTasks[i], hours: wHours[i] })),
      totals: { commits7: dCommits.slice(-7).reduce((a, b) => a + b, 0), tasks7: dTasks.slice(-7).reduce((a, b) => a + b, 0), hours7: round1(dHours.slice(-7).reduce((a, b) => a + b, 0)) },
      hoursSince: Object.keys(this.busy).sort()[0] || null,
    };

    // andamento por projeto
    const rows = projects.map((p) => {
      const dir = (p.paths || [])[0];
      const plan = typeof dir === 'string' && path.isAbsolute(dir) ? readState(dir) : null;
      let pct = plan ? plan.pct : null, source = plan ? plan.source : null, phase = plan ? plan.phase : '';
      if (pct == null) {       // sem .planning: as pendências do projeto
        const c = db.prepare("SELECT SUM(state='done') d, COUNT(*) n FROM items WHERE project_id=? AND deleted=0 AND state IN ('active','done')").get(p.id);
        if (c && c.n > 0) { pct = Math.round(100 * (c.d || 0) / c.n); source = 'pendências'; }
      }
      const commits = commitsBy.get(p.id) || [];
      const lastCommit = commits.length ? Math.max(...commits) : 0;
      const lastAt = Math.max(p.last_touched_at || 0, sessionsLast.get(p.id) || 0, lastCommit) || null;
      const sess = db.prepare("SELECT summary FROM sessions_digest WHERE project_id=? AND summary IS NOT NULL ORDER BY last_at DESC LIMIT 1").get(p.id);
      let sum = null; try { sum = sess ? JSON.parse(sess.summary) : null; } catch {}
      const idleDays = lastAt ? Math.max(0, Math.round((today0 - startOfDay(lastAt)) / DAY_MS)) : null;     // dias de calendário
      return {
        id: p.id, name: p.name, status: p.status, pct, source, phase: clip(phase, 60),
        last: clip(p.where_stopped || (sum && sum.parou_em) || '', 160), next: clip(p.next_step || (sum && sum.proximo_passo) || '', 160),
        lastAt, idleDays, commits7: commits.filter(t => t >= today0 - 6 * DAY_MS).length, commits14: commits.filter(t => t >= dayStarts[0]).length,
        hours7: round1(sumHours(p.id, dayKey(today0 - 6 * DAY_MS))),
      };
    });

    // travado
    const idle = rows.filter(r => r.status === 'focus' && (r.lastAt == null || r.idleDays >= stuckDays))
      .map(r => ({ id: r.id, name: r.name, days: r.idleDays, lastAt: r.lastAt })).sort((a, b) => (b.days == null ? 1e9 : b.days) - (a.days == null ? 1e9 : a.days));
    const pend = db.prepare("SELECT id, project_id, text, created_at FROM decisions WHERE estado='proposto' ORDER BY created_at LIMIT 50").all()
      .map(r => ({ id: r.id, kind: 'decisão', project: r.project_id, name: nameOf(r.project_id), text: clip(r.text, 140), at: r.created_at }))
      .concat(db.prepare("SELECT id, project_id, text, created_at FROM reminders WHERE estado='proposto' ORDER BY created_at LIMIT 50").all()
        .map(r => ({ id: r.id, kind: 'lembrete', project: r.project_id, name: nameOf(r.project_id), text: clip(r.text, 140), at: r.created_at })));
    const late = db.prepare("SELECT id, project_id, text, due_at FROM reminders WHERE (estado='disparado' OR (estado='ativo' AND due_at<?)) ORDER BY due_at LIMIT 50").all(now)
      .map(r => ({ id: r.id, project: r.project_id, name: nameOf(r.project_id), text: clip(r.text, 140), due: r.due_at }));
    let snap = null; try { snap = this.attention(); } catch {}
    const approvals = snap ? [...(snap.permissions || []).map(p => ({ kind: 'permissão', project: p.project, text: clip(`${p.tool || ''} ${p.text || ''}`, 140), at: p.at })),
      ...(snap.asks || []).map(a => ({ kind: a.kind === 'list' ? 'lista' : 'pergunta', project: a.project, text: clip(a.title, 140), at: a.at }))]
      .map(a => ({ ...a, name: nameOf(a.project) })).slice(0, 50) : [];
    const stuck = { days: stuckDays, idle, pending: pend, approvals, reminders: late, total: idle.length + pend.length + approvals.length + late.length };

    return { at: now, stuckDays, projects: rows, stuck, produced, ai: this.aiUsage(now, rows) };
  }

  // ---- uso das IAs ----
  aiUsage(now, rows) {
    const readings = []; const costByProject = new Map(); let costSeen = false, costTotal = 0;
    if (this.limitsDir) {
      const dir = path.join(this.limitsDir, 'limits');
      let files = []; try { files = fs.readdirSync(dir).filter(f => f.endsWith('.json') && ID_RE.test(f.slice(0, -5))).slice(0, MAX_LIMIT_FILES); } catch {}
      for (const f of files) {
        try {
          const p = path.join(dir, f); const st = fs.statSync(p);
          if (st.size > 4096 || now - st.mtimeMs > 8 * DAY_MS) continue;
          const r = JSON.parse(fs.readFileSync(p, 'utf8')); readings.push(r);
          if (typeof r.cost === 'number' && Number.isFinite(r.cost) && r.cost >= 0) {
            costSeen = true; costTotal += r.cost;
            const t = this.store.getTerminal(f.slice(0, -5));
            if (t && t.project_id !== CHAT_PROJECT) costByProject.set(t.project_id, (costByProject.get(t.project_id) || 0) + r.cost);
          }
        } catch {}
      }
    }
    const win = (w) => (w && typeof w.pct === 'number' ? { pct: w.pct, left: Math.max(0, 100 - w.pct), resets_at: w.resets_at || null } : null);
    const accounts = aggregate(readings, now).accounts.map(a => ({ five: win(a.five_hour), week: win(a.seven_day), at: a.at }));
    let cx = null; try { cx = this.codex(); } catch {}
    const cl = cx && cx.limits;
    const codex = cl ? { status: cx.status || null, plan: cl.plan || null, reached: !!cl.reached, five: win(cl.five_hour), week: win(cl.seven_day) } : { status: (cx && cx.status) || 'off', plan: null, reached: false, five: null, week: null };
    const perProject = rows.filter(r => r.hours7 > 0 || costByProject.has(r.id))
      .map(r => ({ id: r.id, name: r.name, hours7: r.hours7, cost: costByProject.has(r.id) ? Math.round(costByProject.get(r.id) * 100) / 100 : null }))
      .sort((a, b) => b.hours7 - a.hours7).slice(0, 20);
    return { claude: { accounts }, codex, perProject, cost: costSeen ? { total: Math.round(costTotal * 100) / 100, note: 'soma das sessões abertas, estimada pelo próprio Claude' } : null };
  }
}

module.exports = { Production, parsePlanning, readState, commitTimes, DEFAULT_STUCK_DAYS, CACHE_MS, FORCE_MIN_MS, SAMPLE_MS };
