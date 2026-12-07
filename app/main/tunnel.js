// Túnel SSH até o servidor de IA local (BP-2026-12-04-001 E1, D-3/D-4).
//
// Por que túnel: o servidor (llama-swap / llama-server) fica ouvindo só em 127.0.0.1 lá. Nada de porta aberta na rede e
// nada de senha nova: entra quem já tem a chave SSH. A Bancada só SAI (ssh -L), nunca abre porta para fora do Mac:
//   ssh -N -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -L 127.0.0.1:<livre>:127.0.0.1:<remota> <host>
// - host é um apelido do ~/.ssh/config (ou nome/IP); validado (sem "-" no começo = não vira opção do ssh);
// - um túnel por app, contado por quem usa (terminais "IA local" + Testar); fecha quando ninguém usa e ao sair do app;
// - caiu com gente usando → religa com recuo (1, 2, 5, 10, 10 s); 5 falhas seguidas = "fora do ar" até o próximo uso.
// Memória: um processo ssh e um timer no máximo; stderr guardado só nos últimos 2 KB.
'use strict';
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');

const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const BACKOFF = [1000, 2000, 5000, 10000, 10000];
const READY_MS = 15000;
const POLL_MS = 300;

function validHost(h) { return typeof h === 'string' && HOST_RE.test(h); }
function validPort(p) { return Number.isInteger(p) && p >= 1 && p <= 65535; }

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref(); s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// qualquer resposta HTTP = o outro lado está vivo (servidor sem /health responde 404, e serve)
function alive(port, timeout = 2000) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout }, (res) => { res.resume(); resolve(true); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

function sshArgs(host, localPort, remotePort) {
  if (!validHost(host)) throw Object.assign(new Error('servidor inválido'), { code: 'INVALID' });
  return ['-N', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
    '-o', 'ConnectTimeout=10', '-L', `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`, '--', host];
}

class Tunnel extends EventEmitter {
  constructor({ sshBin = 'ssh', spawnImpl = spawn, aliveImpl = alive, freePortImpl = freePort, backoff = BACKOFF, readyMs = READY_MS, log = null } = {}) {
    super();
    Object.assign(this, { sshBin, spawnImpl, aliveImpl, freePortImpl, backoff, readyMs, log });
    this.users = new Set(); this.proc = null; this.port = null; this.state = 'off'; this.error = null;
    this.host = null; this.remotePort = null; this.fails = 0; this.timer = null; this.opening = null;
  }

  configure({ host, remotePort }) {
    if (!validHost(host)) throw Object.assign(new Error('servidor inválido (use o apelido do ~/.ssh/config, ex.: meu-servidor)'), { code: 'INVALID' });
    if (!validPort(remotePort)) throw Object.assign(new Error('porta inválida'), { code: 'INVALID' });
    if (host !== this.host || remotePort !== this.remotePort) { this.kill(); this.host = host; this.remotePort = remotePort; }
  }

  status() { return { state: this.state, port: this.state === 'up' ? this.port : null, error: this.error, users: this.users.size }; }
  set(state, error = null) { this.state = state; this.error = error; this.emit('change', this.status()); }

  // devolve a porta local quando o túnel está de pé
  async acquire(who) {
    this.users.add(String(who));
    if (this.state === 'up' && this.proc) return this.port;
    if (!this.opening) this.opening = this.open().finally(() => { this.opening = null; });
    return this.opening;
  }

  release(who) {
    this.users.delete(String(who));
    if (!this.users.size) { this.kill(); this.set('off'); }
  }

  async open() {
    if (!this.host) throw Object.assign(new Error('servidor de IA local não configurado'), { code: 'INVALID' });
    clearTimeout(this.timer); this.timer = null;
    this.kill();
    this.set('opening');
    const port = await this.freePortImpl();
    let stderr = '';
    let exited = false;
    const proc = this.spawnImpl(this.sshBin, sshArgs(this.host, port, this.remotePort), { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    this.proc = proc; this.port = port;
    if (proc.stderr) proc.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-2048); });
    proc.on('error', (e) => { stderr += e.message; });
    proc.on('exit', () => {
      exited = true;
      if (this.proc !== proc) return;            // morto de propósito (kill/reconfigurar)
      this.proc = null;
      if (this.state === 'up' && this.users.size) this.retry(clean(stderr) || 'a conexão com o servidor caiu');
    });
    const t0 = Date.now();
    while (Date.now() - t0 < this.readyMs) {
      if (exited || this.proc !== proc) break;
      if (await this.aliveImpl(port)) { this.fails = 0; this.set('up'); return port; }
      await new Promise(r => setTimeout(r, POLL_MS));
    }
    const msg = clean(stderr) || (exited ? 'o ssh fechou sem conectar' : 'o servidor não respondeu a tempo');
    if (this.proc === proc) { this.proc = null; try { proc.kill(); } catch {} }
    this.fails++;
    this.set('down', msg);
    if (this.log) this.log.warn('tunnel', msg);
    throw Object.assign(new Error(msg), { code: 'TUNNEL' });
  }

  retry(msg) {
    if (this.fails >= this.backoff.length) { this.set('down', msg); return; }
    const wait = this.backoff[this.fails];
    this.set('reconnecting', msg);
    this.timer = setTimeout(() => { this.timer = null; if (!this.users.size) return; this.open().catch(() => this.retry(this.error)); }, wait);
    if (this.timer.unref) this.timer.unref();
  }

  kill() {
    clearTimeout(this.timer); this.timer = null;
    const p = this.proc; this.proc = null;
    if (p) { try { p.kill(); } catch {} }
  }

  stop() { this.users.clear(); this.kill(); this.set('off'); }
}

// mensagens do ssh em português quando dá para reconhecer
function clean(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  if (/Permission denied/i.test(t)) return 'o servidor recusou a chave SSH (Permission denied)';
  if (/Could not resolve hostname/i.test(t)) return 'servidor não encontrado (confira o nome no ~/.ssh/config)';
  if (/Connection refused/i.test(t)) return 'o servidor recusou a conexão SSH';
  if (/timed out/i.test(t)) return 'o servidor não respondeu (rede ou servidor desligado)';
  if (/Host key verification failed/i.test(t)) return 'chave do servidor desconhecida: conecte uma vez pelo Terminal (ssh <servidor>) para confirmar';
  if (/forwarding failed|Address already in use/i.test(t)) return 'não deu para abrir a porta local do túnel';
  return t.split('\n').filter(Boolean).slice(-1)[0].slice(0, 200);
}

module.exports = { Tunnel, sshArgs, validHost, validPort, freePort, alive, clean, HOST_RE };
