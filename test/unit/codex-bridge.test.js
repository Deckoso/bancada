// v0.9 codex (E6/A4): ponte com o app-server do Codex. Testes com app-server falso (stdio simulado e processo de verdade).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const { CodexBridge, parseLimits, parseThreads, launchArgs } = require('../../app/main/codex-bridge');

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 3000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await wait(10); } return false; }
const FAKE = path.join(__dirname, '..', 'fixtures', 'fake-codex-app-server.js');

// filho falso em memória: guarda o que a Bancada escreveu e deixa o teste responder
function fakeSpawn(handler) {
  const spawned = [];
  const spawn = (cmd, args, opts) => {
    const c = new EventEmitter();
    c.stdin = new PassThrough(); c.stdout = new PassThrough(); c.stderr = new PassThrough(); c.killed = null; c.cmd = cmd; c.args = args; c.opts = opts; c.written = [];
    c.kill = (sig) => { c.killed = sig; setImmediate(() => c.emit('exit', null, sig)); };
    let buf = '';
    c.stdin.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); c.written.push(m); handler(c, m); } });
    c.reply = (id, result) => c.stdout.write(JSON.stringify({ id, result }) + '\n');
    spawned.push(c);
    return c;
  };
  return { spawn, spawned };
}
const okHandler = (c, m) => {
  if (m.method === 'initialize') c.reply(m.id, { userAgent: 'x' });
  else if (m.method === 'account/rateLimits/read') c.reply(m.id, { rateLimits: { primary: { usedPercent: 74.4, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3000 }, secondary: { usedPercent: 12, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 90000 }, planType: 'plus', rateLimitReachedType: null } });
  else if (m.method === 'thread/list') c.reply(m.id, { data: [{ id: 'a', name: 'A', cwd: '/p/a', updatedAt: 5, status: { type: 'idle' } }, { id: 'b', preview: 'previa longa', cwd: '/p/b', updatedAt: 6, status: { type: 'notLoaded' } }] });
};

test('parseLimits: forma real do E0 (5 h = primary, semana = secondary); janela que já virou some; lixo = null', () => {
  const now = 1_000_000_000_000;
  const r = parseLimits({ rateLimits: { primary: { usedPercent: 74, windowDurationMins: 300, resetsAt: now / 1000 + 600 }, secondary: { usedPercent: 12, windowDurationMins: 10080, resetsAt: now / 1000 + 9e4 }, planType: 'plus', rateLimitReachedType: null } }, now);
  assert.deepEqual(r.five_hour, { pct: 74, resets_at: now / 1000 + 600 }); assert.equal(r.seven_day.pct, 12); assert.equal(r.plan, 'plus'); assert.equal(r.reached, false);
  const old = parseLimits({ rateLimits: { primary: { usedPercent: 99, windowDurationMins: 300, resetsAt: now / 1000 - 5 }, secondary: { usedPercent: 12, windowDurationMins: 10080, resetsAt: now / 1000 + 9e4 } } }, now);
  assert.equal(old.five_hour, null, 'janela velha não vale'); assert.equal(old.seven_day.pct, 12);
  const onlyWeek = parseLimits({ rateLimits: { primary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: now / 1000 + 9e4 } } }, now);
  assert.equal(onlyWeek.five_hour, null); assert.equal(onlyWeek.seven_day.pct, 40, 'pela duração, não pela posição');
  assert.equal(parseLimits({ rateLimits: { primary: { usedPercent: 250, windowDurationMins: 300 } } }, now).five_hour.pct, 100);
  const byId = parseLimits({ rateLimitsByLimitId: { codex: { primary: { usedPercent: 5, windowDurationMins: 300 } } } }, now);
  assert.equal(byId.five_hour.pct, 5);
  for (const bad of [null, {}, { rateLimits: {} }, { rateLimits: { primary: { usedPercent: 'x' } } }, 'texto']) assert.equal(parseLimits(bad, now), null);
  assert.equal(parseLimits({ rateLimits: { primary: { usedPercent: 90, windowDurationMins: 300 }, rateLimitReachedType: 'primary' } }, now).reached, true);
});

test('parseThreads: id, nome (ou prévia cortada), pasta, hora; teto de 30', () => {
  const t = parseThreads({ data: [{ id: 'a', name: 'Nome', cwd: '/x', updatedAt: 9, status: { type: 'idle' }, preview: 'p' }, { id: 'b', preview: 'z'.repeat(300) }, { sem: 'id' }, null] });
  assert.equal(t.length, 2); assert.equal(t[0].name, 'Nome'); assert.equal(t[0].status, 'idle'); assert.ok(t[1].name.length <= 80);
  assert.equal(parseThreads({ data: Array.from({ length: 80 }, (_, i) => ({ id: `i${i}` })) }).length, 30);
  assert.deepEqual(parseThreads(null), []);
});

test('launchArgs: Mac chama o programa direto; .cmd do Windows passa pelo cmd.exe e recusa caractere perigoso', () => {
  assert.deepEqual(launchArgs('/opt/homebrew/bin/codex', ['app-server'], false), { cmd: '/opt/homebrew/bin/codex', args: ['app-server'], opts: {} });
  const w = launchArgs('C:\\Users\\x\\AppData\\Roaming\\npm\\codex.cmd', ['app-server'], true);
  assert.match(w.cmd, /cmd\.exe$/i); assert.deepEqual(w.args.slice(0, 3), ['/d', '/s', '/c']); assert.equal(w.opts.windowsVerbatimArguments, true);
  assert.equal(launchArgs('C:\\a&b\\codex.cmd', ['app-server'], true), null);
  assert.equal(launchArgs(null, ['app-server'], false), null);
  assert.equal(launchArgs('C:\\x\\codex.exe', ['app-server'], true).cmd, 'C:\\x\\codex.exe');
});

test('sequência: initialize → initialized → account/rateLimits/read + thread/list; avisa limite e conversas', async () => {
  const { spawn, spawned } = fakeSpawn(okHandler);
  const lim = []; const thr = [];
  const b = new CodexBridge({ bin: '/bin/codex', spawn, win: false, onLimits: (l) => lim.push(l), onThreads: (t) => thr.push(t), pollMs: 10000 });
  b.setCount(1);
  assert.ok(await until(() => b.limits && b.threads.length === 2));
  assert.equal(spawned.length, 1, 'um único processo'); assert.deepEqual(spawned[0].args, ['app-server']);
  const seq = spawned[0].written.map(m => m.method);
  assert.deepEqual(seq.slice(0, 2), ['initialize', 'initialized']); assert.ok(seq.includes('account/rateLimits/read') && seq.includes('thread/list'));
  assert.equal(spawned[0].written[0].params.clientInfo.name, 'bancada');
  assert.equal(spawned[0].written[1].id, undefined, 'initialized é notificação (sem id)');
  assert.equal(b.limits.five_hour.pct, 74); assert.equal(lim.length, 1); assert.equal(thr.length, 1);
  assert.equal(b.state().status, 'ready'); assert.deepEqual(b.threadsFor('/p/a').map(t => t.id), ['a']);
  b.setCount(2); b.setCount(3); assert.equal(spawned.length, 1, 'mais terminais Codex não abrem outro app-server');
  b.stop();
});

test('encerra com o último Codex: mata o processo, limpa o limite e volta a ligar depois', async () => {
  const { spawn, spawned } = fakeSpawn(okHandler);
  const b = new CodexBridge({ bin: '/bin/codex', spawn, win: false, pollMs: 10000 });
  b.setCount(2); assert.ok(await until(() => b.limits));
  b.setCount(1); assert.equal(spawned[0].killed, null, 'ainda há um Codex');
  b.setCount(0);
  assert.equal(spawned[0].killed, 'SIGTERM'); assert.equal(b.limits, null); assert.equal(b.state().status, 'off');
  b.setCount(1); assert.ok(await until(() => b.limits)); assert.equal(spawned.length, 2);
  b.stop();
});

test('chamada sem resposta em 5 s (aqui 40 ms): derruba e reinicia com espera crescente; 3 reinícios e desiste ("sem app-server")', async () => {
  const { spawn, spawned } = fakeSpawn(() => {});          // nunca responde
  const st = [];
  const b = new CodexBridge({ bin: '/bin/codex', spawn, win: false, callMs: 40, backoff: [20, 40, 80], onStatus: (s) => st.push(s.status) });
  b.setCount(1);
  assert.ok(await until(() => b.state().status === 'unavailable', 4000));
  assert.equal(spawned.length, 4, '1 abertura + 3 reinícios');
  assert.ok(spawned.every(c => c.killed === 'SIGTERM'));
  assert.ok(st.includes('retrying')); assert.equal(b.limits, null);
  const n = spawned.length; await wait(200); assert.equal(spawned.length, n, 'depois de desistir não tenta mais');
  b.stop();
});

test('processo que cai: reinicia; a contagem só zera depois de 60 s de pé (não reabre para sempre)', async () => {
  let n = 0;
  const { spawn, spawned } = fakeSpawn((c, m) => {
    if (m.method === 'initialize') { c.reply(m.id, {}); return; }
    if (n === 0 && m.method === 'account/rateLimits/read') { n++; c.emit('exit', 1, null); return; }    // 1ª vez cai
    okHandler(c, m);
  });
  const b = new CodexBridge({ bin: '/bin/codex', spawn, win: false, backoff: [10, 10, 10], pollMs: 10000 });
  b.setCount(1);
  assert.ok(await until(() => b.limits && b.state().status === 'ready', 3000));
  assert.equal(spawned.length, 2); assert.equal(b.restarts, 1, 'voltou agora: ainda não zera');
  b.stop();
});

test('erro de resposta (conta sem limite) não derruba o processo; só some o limite', async () => {
  const { spawn, spawned } = fakeSpawn((c, m) => {
    if (m.method === 'initialize') c.reply(m.id, {});
    else if (m.method === 'account/rateLimits/read') c.stdout.write(JSON.stringify({ id: m.id, error: { code: 1, message: 'sem plano' } }) + '\n');
    else if (m.method === 'thread/list') c.reply(m.id, { data: [{ id: 'z', name: 'Z' }] });
  });
  const b = new CodexBridge({ bin: '/bin/codex', spawn, win: false, pollMs: 10000 });
  b.setCount(1);
  assert.ok(await until(() => b.threads.length === 1));
  assert.equal(b.limits, null); assert.equal(b.state().status, 'ready'); assert.equal(spawned.length, 1);
  b.stop();
});

test('janela escondida: consulta a cada 5 min (aqui 400 ms) em vez de a cada 60 s (aqui 40 ms); voltar a ficar visível acelera', async () => {
  const { spawn, spawned } = fakeSpawn(okHandler);
  const b = new CodexBridge({ bin: '/bin/codex', spawn, win: false, pollMs: 40, hiddenPollMs: 400 });
  const reads = () => spawned.reduce((n, c) => n + c.written.filter(m => m.method === 'account/rateLimits/read').length, 0);
  b.setCount(1); assert.ok(await until(() => reads() >= 3, 2000), 'visível: várias leituras rápidas');
  b.setVisible(false); await wait(80); const r0 = reads(); await wait(250);
  assert.ok(reads() - r0 <= 1, `escondida: quase nenhuma leitura em 250 ms (foram ${reads() - r0})`);
  b.setVisible(true); assert.ok(await until(() => reads() >= r0 + 2, 1000), 'visível de novo: volta o ritmo');
  b.stop();
});

test('sem codex instalado ou programa que não abre: "indisponível", nada estoura', async () => {
  const none = new CodexBridge({ bin: null, win: false }); none.setCount(1);
  assert.equal(none.state().status, 'unavailable'); assert.equal(none.limits, null); none.stop();
  const boom = new CodexBridge({ bin: '/x/codex', win: false, spawn: () => { throw Object.assign(new Error('nope'), { code: 'ENOENT' }); }, backoff: [5, 5, 5] });
  boom.setCount(1); assert.ok(await until(() => boom.state().status === 'unavailable', 2000)); boom.stop();
  const enoent = new CodexBridge({ bin: '/nao/existe/codex', win: false, backoff: [5, 5, 5] });
  enoent.setCount(1); assert.ok(await until(() => enoent.state().status === 'unavailable', 3000)); assert.equal(enoent.limits, null); enoent.stop();
});

test('lixo no stdout (linha quebrada, notificações, resposta de id desconhecido) é ignorado', async () => {
  const { spawn } = fakeSpawn((c, m) => {
    c.stdout.write('isto não é json\n'); c.stdout.write(JSON.stringify({ method: 'account/updated', params: {} }) + '\n'); c.stdout.write(JSON.stringify({ id: 999, result: {} }) + '\n');
    okHandler(c, m);
  });
  const b = new CodexBridge({ bin: '/bin/codex', spawn, win: false, pollMs: 10000 });
  b.setCount(1); assert.ok(await until(() => b.limits)); b.stop();
});

test('processo de verdade (app-server falso por stdio): limite, conversas e encerramento', async () => {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cx-')), 'calls.log');
  const b = new CodexBridge({ bin: process.execPath, args: [FAKE], win: false, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', FAKE_LOG: log }, pollMs: 10000 });
  b.setCount(1);
  assert.ok(await until(() => b.limits && b.threads.length, 5000), 'leu limite e conversas');
  assert.equal(b.limits.five_hour.pct, 74); assert.equal(b.limits.plan, 'plus'); assert.equal(b.threads[0].name, 'Conversa um'); assert.ok(b.threads[0].name.length <= 80);
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n').slice(0, 2), ['initialize', 'initialized']);
  const pid = b.proc.pid; b.setCount(0);
  assert.ok(await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 3000), 'processo encerrado');
});

test('processo de verdade que trava (não responde): fica indisponível sem pendurar', async () => {
  const b = new CodexBridge({ bin: process.execPath, args: [FAKE], win: false, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', FAKE_MODE: 'hang' }, callMs: 80, backoff: [10, 10, 10] });
  b.setCount(1); assert.ok(await until(() => b.state().status === 'unavailable', 5000)); b.stop();
});
