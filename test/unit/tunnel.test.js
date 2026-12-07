'use strict';
// IA local (BP-2026-12-04-001 E1): túnel SSH contado por uso, religa quando cai, nunca vira opção do ssh
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { Tunnel, sshArgs, validHost, clean } = require('../../app/main/tunnel');

function fakeSsh() {
  const procs = [];
  const spawnImpl = (bin, args) => { const p = new EventEmitter(); p.stderr = new EventEmitter(); p.args = args; p.killed = false; p.kill = () => { p.killed = true; setImmediate(() => p.emit('exit', null)); }; procs.push(p); return p; };
  return { procs, spawnImpl };
}
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));

test('argumentos: só 127.0.0.1, BatchMode, "--" antes do host; host com "-" no começo é recusado', () => {
  const a = sshArgs('meu-servidor', 18080, 8080);
  assert.ok(a.includes('BatchMode=yes') && a.includes('ExitOnForwardFailure=yes'));
  assert.equal(a[a.indexOf('-L') + 1], '127.0.0.1:18080:127.0.0.1:8080');
  assert.deepEqual(a.slice(-2), ['--', 'meu-servidor']);
  for (const bad of ['-oProxyCommand=x', '', 'a b', 'x;y', 'a'.repeat(70), 'user@host']) assert.equal(validHost(bad), false, bad);
  assert.throws(() => sshArgs('-oProxyCommand=touch /tmp/x', 1, 2), e => e.code === 'INVALID');
});

test('abre, conta quem usa, fecha quando o último sai', async () => {
  const f = fakeSsh(); let up = true;
  const t = new Tunnel({ spawnImpl: f.spawnImpl, aliveImpl: async () => up, freePortImpl: async () => 41000 });
  t.configure({ host: 'srv', remotePort: 8080 });
  const [p1, p2] = await Promise.all([t.acquire('term1'), t.acquire('term2')]);
  assert.equal(p1, 41000); assert.equal(p2, 41000); assert.equal(f.procs.length, 1, 'um ssh só');
  assert.equal(t.status().state, 'up');
  t.release('term1'); assert.equal(f.procs[0].killed, false);
  t.release('term2'); assert.equal(f.procs[0].killed, true); assert.equal(t.status().state, 'off');
});

test('caiu com gente usando → religa sozinho; ssh que não conecta vira erro em português', async () => {
  const f = fakeSsh(); let up = true;
  const t = new Tunnel({ spawnImpl: f.spawnImpl, aliveImpl: async () => up, freePortImpl: async () => 41001, backoff: [10, 10] });
  t.configure({ host: 'srv', remotePort: 8080 });
  await t.acquire('a');
  f.procs[0].emit('exit', 255);
  assert.equal(t.status().state, 'reconnecting');
  await tick(60);
  assert.equal(f.procs.length, 2); assert.equal(t.status().state, 'up');
  t.stop();
  const g = fakeSsh();
  const t2 = new Tunnel({ spawnImpl: (b, a) => { const p = g.spawnImpl(b, a); setImmediate(() => { p.stderr.emit('data', Buffer.from('admin@srv: Permission denied (publickey).\n')); p.emit('exit', 255); }); return p; },
    aliveImpl: async () => false, freePortImpl: async () => 41002, readyMs: 500 });
  t2.configure({ host: 'srv', remotePort: 8080 });
  await assert.rejects(t2.acquire('x'), e => e.code === 'TUNNEL' && /recusou a chave/.test(e.message));
  assert.equal(t2.status().state, 'down');
});

test('trocar de servidor derruba o túnel antigo', async () => {
  const f = fakeSsh();
  const t = new Tunnel({ spawnImpl: f.spawnImpl, aliveImpl: async () => true, freePortImpl: async () => 41003 });
  t.configure({ host: 'srv', remotePort: 8080 });
  await t.acquire('a');
  t.configure({ host: 'outro', remotePort: 8080 });
  assert.equal(f.procs[0].killed, true);
  assert.equal(clean('ssh: Could not resolve hostname x'), 'servidor não encontrado (confira o nome no ~/.ssh/config)');
  t.stop();
});
