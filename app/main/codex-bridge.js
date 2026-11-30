// Ponte com o Codex (v0.9, E6/A4): UM `codex app-server` por stdio (JSON-RPC, uma mensagem por linha), sem porta nem socket,
// só enquanto houver terminal Codex aberto. Lê o limite do plano (account/rateLimits/read: janela de 5 h e da semana) a cada
// 60 s (5 min com a janela escondida) e a lista de conversas (thread/list). Provado no E0 (Codex 0.167.1): initialize 0,4 s.
// Sem o app-server (comando ausente, travado, falhando) a Bancada volta ao jeito de antes (estado do Codex pela saída do terminal).
// Segurança: só chamadas de LEITURA; nada é escrito no ~/.codex por esta ponte; o programa roda com a lista fixa de argumentos.
// Memória: um processo, no máximo 1 chamada de cada vez por tipo, linhas > 1 MB descartadas, resposta guarda ≤ 30 conversas.
'use strict';
const { spawn: realSpawn } = require('child_process');
const plat = require('./platform');

const CALL_MS = 5000;                           // tempo limite por chamada
const POLL_MS = 60 * 1000;
const HIDDEN_POLL_MS = 5 * 60 * 1000;           // janela escondida/minimizada
const MAX_RESTARTS = 3;
const BACKOFF = [2000, 5000, 15000];            // espera crescente entre reinícios
const MAX_LINE = 1024 * 1024;
const MAX_THREADS = 30;
const KILL_GRACE_MS = 2000;
const WEEK_MINS = 24 * 60 * 5;                  // janela de 5 dias ou mais = "semana"

const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

// resposta de account/rateLimits/read → { five_hour, seven_day, plan, reached, at } (mesma forma do medidor do Claude)
function parseLimits(res, now = Date.now()) {
  const rl = res && (res.rateLimits || (res.rateLimitsByLimitId && res.rateLimitsByLimitId.codex));
  if (!rl || typeof rl !== 'object') return null;
  const win = (w) => {
    const pct = w && num(w.usedPercent); if (pct == null) return null;
    const at = num(w.resetsAt);
    if (at && at * 1000 <= now) return null;     // janela que já virou: o número velho não vale
    return { pct: Math.max(0, Math.min(100, Math.round(pct))), resets_at: at || null, mins: num(w.windowDurationMins) };
  };
  let five = null, week = null;
  for (const w of [win(rl.primary), win(rl.secondary)]) {
    if (!w) continue;
    if (w.mins && w.mins >= WEEK_MINS) week = week || w; else if (!five) five = w; else week = week || w;
  }
  if (!five && !week) return null;
  const strip = (w) => (w ? { pct: w.pct, resets_at: w.resets_at } : null);
  return { five_hour: strip(five), seven_day: strip(week), plan: typeof rl.planType === 'string' ? clip(rl.planType, 20) : null, reached: !!rl.rateLimitReachedType, at: now };
}

function parseThreads(res) {
  const data = res && Array.isArray(res.data) ? res.data : [];
  return data.slice(0, MAX_THREADS).filter(t => t && typeof t.id === 'string').map(t => ({
    id: clip(t.id, 80), name: clip(t.name || t.preview, 80), cwd: typeof t.cwd === 'string' ? t.cwd.slice(0, 500) : null,
    updatedAt: num(t.updatedAt), status: t.status && typeof t.status.type === 'string' ? clip(t.status.type, 20) : null,
  }));
}

// como lançar: no Windows um .cmd/.bat precisa passar pelo cmd.exe (nunca com caractere que o cmd interpreta); null = não dá
const CMD_BAD = /[&^%()!"<>|]/;
function launchArgs(bin, args, win = plat.IS_WIN) {
  if (!bin || typeof bin !== 'string') return null;
  if (win && /\.(cmd|bat)$/i.test(bin)) {
    if (CMD_BAD.test(bin)) return null;
    return { cmd: plat.sys32('cmd.exe'), args: ['/d', '/s', '/c', `"${bin}" ${args.join(' ')}`], opts: { windowsVerbatimArguments: true } };
  }
  return { cmd: bin, args, opts: {} };
}

class CodexBridge {
  // bin: caminho do codex · env: ambiente do processo · spawn: injetável (testes) · onLimits/onThreads/onStatus: avisos de mudança
  constructor({ bin = null, args = ['app-server'], env = process.env, spawn = realSpawn, version = '0', win = plat.IS_WIN,
    onLimits = () => {}, onThreads = () => {}, onStatus = () => {}, log = null, pollMs = POLL_MS, hiddenPollMs = HIDDEN_POLL_MS,
    callMs = CALL_MS, backoff = BACKOFF, maxRestarts = MAX_RESTARTS, now = Date.now } = {}) {
    Object.assign(this, { bin, args, env, spawn, version, win, onLimits, onThreads, onStatus, log, pollMs, hiddenPollMs, callMs, backoff, maxRestarts, now });
    this.count = 0;                // terminais Codex abertos
    this.visible = true;
    this.status = 'off';           // off | starting | ready | retrying | unavailable
    this.error = null;
    this.limits = null; this.threads = [];
    this.proc = null; this.ready = false; this.buf = ''; this.nextId = 1; this.pending = new Map();
    this.restarts = 0; this.pollTimer = null; this.restartTimer = null; this.killTimer = null; this.lastPollAt = 0; this.polling = false;
    this.sigLimits = ''; this.sigThreads = '';
  }

  setBin(bin) { this.bin = bin || null; }

  // quantos terminais Codex estão abertos agora: >0 liga, 0 desliga (idempotente)
  setCount(n) {
    n = Math.max(0, Number(n) | 0);
    const was = this.count; this.count = n;
    if (n > 0 && was === 0) this.begin();
    else if (n === 0 && was > 0) this.stop();
  }

  setVisible(v) {
    v = !!v; if (v === this.visible) return;
    this.visible = v;
    if (this.ready && this.count > 0) this.schedule();      // muda o ritmo já
  }

  state() { return { status: this.status, error: this.error, limits: this.limits, threads: this.threads.slice() }; }
  threadsFor(cwd) { return cwd ? this.threads.filter(t => t.cwd === cwd) : this.threads.slice(); }

  setStatus(s, err = null) { if (s === this.status && err === this.error) return; this.status = s; this.error = err; try { this.onStatus({ status: s, error: err }); } catch {} }

  begin() {
    this.restarts = 0;
    if (this.status === 'unavailable') this.status = 'off';
    this.launch();
  }

  launch() {
    if (this.count <= 0 || this.proc) return;
    const l = launchArgs(this.bin, this.args, this.win);
    if (!l) { this.setStatus('unavailable', 'codex não encontrado'); return; }
    this.setStatus('starting');
    let child;
    try { child = this.spawn(l.cmd, l.args, { stdio: ['pipe', 'pipe', 'pipe'], env: this.env, windowsHide: true, ...l.opts }); }
    catch (e) { this.onDead(null, `não abriu: ${e.code || e.message}`); return; }
    this.proc = child; this.ready = false; this.buf = ''; this.startedAt = this.now();
    child.on('error', (e) => { if (this.proc === child) this.onDead(child, `erro: ${e.code || e.message}`); });
    child.on('exit', (code, sig) => { if (this.proc === child) this.onDead(child, `saiu (${sig || code})`); });
    if (child.stdin) child.stdin.on('error', () => {});
    if (child.stderr) { child.stderr.on('data', () => {}); child.stderr.on('error', () => {}); }   // só esvazia: nunca guarda
    if (child.stdout) { child.stdout.setEncoding && child.stdout.setEncoding('utf8'); child.stdout.on('data', (d) => this.onData(child, d)); child.stdout.on('error', () => {}); }
    this.call('initialize', { clientInfo: { name: 'bancada', version: String(this.version) } })
      .then(() => { if (this.proc !== child) return; this.notify('initialized'); this.ready = true; this.setStatus('ready'); return this.poll(); })
      .catch((e) => { if (this.proc === child) this.fail(child, e); });
  }

  // o processo morreu ou travou: derruba, rejeita o que esperava e tenta de novo com espera crescente (até maxRestarts)
  fail(child, e) { this.log && this.log.warn && this.log.warn('codex', `app-server: ${e && e.message}`); this.killProc(); this.onDead(child, e && e.message); }

  onDead(child, why) {
    if (child && this.proc && this.proc !== child) return;
    this.proc = null; this.ready = false; clearTimeout(this.pollTimer); this.pollTimer = null;
    for (const p of this.pending.values()) { clearTimeout(p.t); p.reject(new Error('app-server encerrou')); }
    this.pending.clear();
    if (this.count <= 0) return;
    if (this.restarts >= this.maxRestarts) { this.setLimits(null); this.setStatus('unavailable', why || 'falhou'); return; }
    const wait = this.backoff[Math.min(this.restarts, this.backoff.length - 1)];
    this.restarts++;
    this.setStatus('retrying', why || null);
    clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => { this.restartTimer = null; this.launch(); }, wait); if (this.restartTimer.unref) this.restartTimer.unref();
  }

  killProc() {
    const p = this.proc; this.proc = null; this.ready = false;
    if (!p) return;
    try { p.kill('SIGTERM'); } catch {}
    // um timer por processo (revisão v0.9 LOW-5): matar o B não cancela o SIGKILL ainda pendente do A
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, KILL_GRACE_MS); if (t.unref) t.unref();
    p.once && p.once('exit', () => clearTimeout(t));
  }

  // encerra com o último Codex
  stop() {
    this.count = 0;
    clearTimeout(this.pollTimer); clearTimeout(this.restartTimer); this.pollTimer = null; this.restartTimer = null;
    const had = this.proc;
    for (const p of this.pending.values()) { clearTimeout(p.t); p.reject(new Error('encerrado')); }
    this.pending.clear();
    this.killProc();
    this.restarts = 0; this.polling = false;
    this.setLimits(null); this.setThreads([]);
    this.setStatus('off');
    return !!had;
  }

  // ---- JSON-RPC por linha ----
  send(obj) { try { return this.proc.stdin.write(JSON.stringify(obj) + '\n'); } catch { return false; } }
  notify(method, params) { this.send(params === undefined ? { method } : { method, params }); }
  call(method, params) {
    return new Promise((resolve, reject) => {
      if (!this.proc) return reject(new Error('sem app-server'));
      const id = this.nextId++;
      const t = setTimeout(() => { this.pending.delete(id); const e = new Error(`${method}: sem resposta em ${this.callMs / 1000} s`); e.code = 'TIMEOUT'; reject(e); }, this.callMs);
      if (t.unref) t.unref();
      this.pending.set(id, { resolve, reject, t });
      this.send(params === undefined ? { id, method } : { id, method, params });
    });
  }
  onData(child, chunk) {
    if (this.proc !== child) return;
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
      if (line.length > MAX_LINE) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m && m.id != null && this.pending.has(m.id) && ('result' in m || 'error' in m)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id); clearTimeout(p.t);
        if (m.error) { const e = new Error(String(m.error.message || 'erro do app-server').slice(0, 200)); e.code = 'RPC'; p.reject(e); } else p.resolve(m.result);
      }
      // o resto (notificações como account/updated, remoteControl/status/changed) é ignorado de propósito
    }
    if (this.buf.length > MAX_LINE) this.buf = '';       // linha enorme sem quebra: descarta
  }

  // ---- leitura periódica ----
  async poll() {
    if (!this.ready || this.polling || this.count <= 0) return;
    this.polling = true;
    const child = this.proc;
    try {
      const [lim, thr] = await Promise.allSettled([this.call('account/rateLimits/read'), this.call('thread/list', { limit: MAX_THREADS })]);
      if (this.proc !== child) return;
      // só travar (tempo limite) derruba o processo; um erro de resposta (ex.: conta sem limite) é só "sem dado"
      const timedOut = [lim, thr].find(r => r.status === 'rejected' && r.reason && r.reason.code === 'TIMEOUT');
      if (timedOut) return this.fail(child, timedOut.reason);
      this.setLimits(lim.status === 'fulfilled' ? parseLimits(lim.value, this.now()) : null);
      if (thr.status === 'fulfilled') this.setThreads(parseThreads(thr.value));
      // funcionou E ficou de pé por mais de 60 s: só então zera a contagem (revisão v0.9 LOW-4: senão um app-server que
      // responde uma vez e cai reabriria para sempre)
      if ((lim.status === 'fulfilled' || thr.status === 'fulfilled') && this.now() - (this.startedAt || 0) > 60000) this.restarts = 0;
      this.lastPollAt = this.now();
    } finally { this.polling = false; }
    if (this.proc === child && this.ready) this.schedule();
  }
  schedule() {
    clearTimeout(this.pollTimer);
    const every = this.visible ? this.pollMs : this.hiddenPollMs;
    const wait = Math.max(0, this.lastPollAt + every - this.now());
    this.pollTimer = setTimeout(() => { this.pollTimer = null; this.poll().catch(() => {}); }, wait); if (this.pollTimer.unref) this.pollTimer.unref();
  }

  setLimits(l) {
    const sig = JSON.stringify(l ? { ...l, at: 0 } : null);
    this.limits = l;
    if (sig !== this.sigLimits) { this.sigLimits = sig; try { this.onLimits(l); } catch {} }
  }
  setThreads(t) {
    const sig = JSON.stringify(t);
    this.threads = t;
    if (sig !== this.sigThreads) { this.sigThreads = sig; try { this.onThreads(t); } catch {} }
  }
}

module.exports = { CodexBridge, parseLimits, parseThreads, launchArgs, CALL_MS, POLL_MS, HIDDEN_POLL_MS, MAX_RESTARTS };
