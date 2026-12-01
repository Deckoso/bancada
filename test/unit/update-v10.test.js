'use strict';
// Bancada 1.0, frente "update" (E2): correções da revisão de segurança (M-1, L-1, L-2, I-3, I-4), voltar de versão (T2.2),
// atualização em etapas (T2.3) e a Release ponta a ponta com "GitHub" de mentira em memória (T2.4). Sem rede, sem porta, sem publicar.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const path = require('path'); const vm = require('vm'); const crypto = require('crypto');
const { execFileSync } = require('child_process');
const F = require('./_update-fixture');
const { U } = F;
const MAC = process.platform === 'darwin';

function loadUpdateUI() {
  const ctx = { window: { UI: { h: () => ({}), toast() {}, modal() {}, T: { win: false } }, bancada: { update: {} } }, document: {}, confirm: () => true, console };
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(__dirname, '../../app/renderer/update-ui.js'), 'utf8'), ctx);
  return ctx.window.UpdateUI;
}

// ---------- mundo Windows: 1.0.0 instalada, Release com a 1.0.1 ----------
// "depois da atualização": a Bancada reabre na 1.0.1 com a mesma pasta de dados (o instalador guardado é o da 1.0.0)
function reopenWin(w, cur = '1.0.1') {
  const au = F.fakeAu(); const spawned = []; const kv = F.kvMem();
  const up = new U.Updater({ platform: 'win32', kv, currentVersion: cur, packaged: true, dir: w.dir, makeWin: () => au, transport: w.gh.transport, publicKey: F.pubOf(w.key), log: w.log, spawnInstaller: (f) => spawned.push(f) });
  return { up, au, spawned, kv };
}
function winWorld({ cur = '1.0.0', ver = '1.0.1', extra = '', key = F.newKey(), kvInit = {}, installerOk = true, cacheInstaller = 'igual', now = undefined, installWaitMs, publishCur = true } = {}) {
  const gh = F.fakeGitHub();
  const exeCur = Buffer.from(`MZ instalador ${cur} `.repeat(300)); const exeNew = Buffer.from(`MZ instalador ${ver} `.repeat(400));
  if (publishCur) { const y = F.winYml(cur, exeCur); gh.publish(cur, { 'latest.yml': y, 'latest.yml.sig': F.sign(key, 'latest.yml', y) + '\n' }, { makeLatest: false }); }
  const yml = F.winYml(ver, exeNew, extra); gh.publish(ver, { 'latest.yml': yml, 'latest.yml.sig': F.sign(key, 'latest.yml', yml) + '\n' });
  const root = F.tmpdir(); const cache = path.join(root, 'cache'); fs.mkdirSync(cache);
  if (cacheInstaller === 'igual') fs.writeFileSync(path.join(cache, 'installer.exe'), exeCur);
  if (cacheInstaller === 'outro') fs.writeFileSync(path.join(cache, 'installer.exe'), 'outro instalador qualquer');
  const au = F.fakeAu({ announce: F.announceFor(ver, exeNew), fileBody: exeNew, cacheDir: cache, installerOk });
  const log = F.logSink(); const spawned = [];
  const up = new U.Updater({ platform: 'win32', kv: F.kvMem(kvInit), currentVersion: cur, packaged: true, dir: path.join(root, 'dados', 'atualizacao'), makeWin: () => au, transport: gh.transport,
    publicKey: F.pubOf(key), log, spawnInstaller: (f) => spawned.push(f), ...(now ? { now } : {}), ...(installWaitMs ? { installWaitMs } : {}) });
  return { up, au, gh, log, key, root, spawned, exeCur, exeNew, dir: path.join(root, 'dados', 'atualizacao') };
}
// ---------- mundo Mac ----------
function macWorld({ cur = '1.0.0', ver = '1.0.1', extra = '', key = F.newKey(), installed = F.DR_OK, kvInit = {}, installWaitMs, cdhashOf, now = undefined, makeZip = true } = {}) {
  const gh = F.fakeGitHub(); const root = F.tmpdir();
  const appDir = path.join(root, 'Aplicativos'); const app = F.fakeApp(appDir, cur);
  const zip = makeZip ? F.fakeMacZip(ver) : Buffer.from('zip que nem chega a ser baixado');
  const yml = F.macYml(ver, zip, extra);
  gh.publish(ver, { 'latest-mac.yml': yml, 'latest-mac.yml.sig': F.sign(key, 'latest-mac.yml', yml) + '\n', [`Bancada-${ver}-universal-mac.zip`]: zip });
  const dataDir = path.join(root, 'dados', 'atualizacao'); const spawned = []; const log = F.logSink(); const exec = F.fakeExec({ installed, cdhashOf });
  const mk = (current) => new U.Updater({ platform: 'darwin', kv: null, currentVersion: current, packaged: true, mac: new U.MacUpdater({ dir: dataDir, app, currentVersion: current, transport: gh.transport, exec, log,
    spawnSwap: (s) => spawned.push(s), publicKey: F.pubOf(key), ...(now ? { now } : {}) }), dir: dataDir, log, ...(installWaitMs ? { installWaitMs } : {}) });
  const kv = F.kvMem(kvInit); const up = mk(cur); up.kv = kv;
  return { up, gh, key, root, app, appDir, dataDir, spawned, kv, log, zip, mk, exec };
}

// ===================== M-1 =====================
test('M-1: UI — GitHub fora/sem Release → só "tentar de novo", nunca "baixe à mão"; cópia manual avisa que NÃO confere e mostra o SHA-512 assinado', () => {
  const ui = loadUpdateUI(); const d = (st) => ui.describe({ current: '1.0.0', ...st });
  const gh = d({ state: 'error', kind: 'github' });
  assert.equal(gh.action, null); assert.doesNotMatch(gh.text, /baixe pela página|página oficial/i);
  const sha = 'A'.repeat(86) + '==';
  const man = d({ state: 'manual', error: 'x', signed: { version: '1.0.1', name: 'Bancada-1.0.1-universal-mac.zip', sha512: sha } });
  assert.equal(man.action, 'releases'); assert.match(man.text, /NÃO confere/); assert.ok(man.text.includes(sha), 'o SHA-512 do manifesto assinado aparece');
  assert.match(man.text, /1\.0\.1/);
  const semSha = d({ state: 'manual', error: 'x' });
  assert.match(semSha.text, /NÃO confere/); assert.match(semSha.text, /Não foi possível obter o código SHA-512/);
  // o rótulo do botão no estado de erro é "Tentar de novo" (e não há botão da página das versões)
  const src = fs.readFileSync(path.join(__dirname, '../../app/renderer/update-ui.js'), 'utf8');
  assert.match(src, /st\.state === 'error' \? 'Tentar de novo'/);
});

test('M-1 regressão: latest.yml dá 404 (alguém apagou) → nenhuma ação de baixar à mão, no Windows e no Mac', async () => {
  const ui = loadUpdateUI();
  const w = winWorld(); w.gh.unpublish('1.0.1', 'latest.yml');
  const sw = await w.up.check({ manual: true });
  assert.equal(sw.state, 'error'); assert.equal(sw.kind, 'github');
  assert.equal(ui.describe(sw).action, null);
  const m = macWorld(); m.gh.unpublish('1.0.1', 'latest-mac.yml');
  const sm = await m.up.check({ manual: true });
  assert.equal(sm.state, 'error'); assert.equal(sm.kind, 'github'); assert.equal(ui.describe(sm).action, null);
});

test('M-1: cópia que não se atualiza sozinha (ad-hoc) → estado manual traz o SHA-512 do manifesto ASSINADO e o nome do zip', { skip: !MAC }, async () => {
  const m = macWorld({ installed: 'cdhash H"0cce0cce0cce0cce0cce0cce0cce0cce0cce0cce"' });
  const st = await m.up.check({ manual: true });
  assert.equal(st.state, 'manual'); assert.equal(st.kind, 'manual');
  assert.equal(st.signed.sha512, F.sha512(m.zip)); assert.equal(st.signed.version, '1.0.1'); assert.equal(st.signed.name, 'Bancada-1.0.1-universal-mac.zip');
  assert.ok(!m.gh.seen.some(u => /\.zip$/.test(u)), 'não baixou o zip');
  assert.ok(loadUpdateUI().describe(st).text.includes(F.sha512(m.zip)));
});

// ===================== L-1 / L-2 =====================
test('L-1: quitAndInstall que não iniciou o instalador → desfaz o "instalando", mostra o erro e deixa tentar de novo', async () => {
  const w = winWorld({ installerOk: false });
  await w.up.check({ manual: true }); assert.equal((await F.waitState(w.up, ['ready', 'error'])).state, 'ready');
  const r = w.up.installNow({});
  assert.deepEqual(r, { ok: false, reason: 'erro' });
  assert.equal(w.up.installing, false); const st = w.up.status(); assert.equal(st.state, 'error'); assert.match(st.error, /instalação/);
  assert.ok(w.log.lines.some(([l, m]) => l === 'error' && /não iniciada/.test(m)));
  // o electron-updater volta a aceitar uma nova tentativa (a flag que ele deixa presa é limpa)
  assert.equal(w.au.quitAndInstallCalled, false);
  // erro vindo DEPOIS (o instalador falhou ao abrir): o evento 'error' também solta o "instalando"
  const w2 = winWorld(); await w2.up.check({ manual: true }); await F.waitState(w2.up, ['ready']);
  assert.deepEqual(w2.up.installNow({}), { ok: true }); assert.equal(w2.up.installing, true);
  w2.au.emit('error', new Error('spawn EACCES')); assert.equal(w2.up.installing, false); assert.equal(w2.up.status().state, 'error'); w2.up.stop();
});

test('L-1: instalador iniciado mas a Bancada não fecha no tempo → solta o "instalando" e explica', async () => {
  const w = winWorld({ installWaitMs: { win: 15, mac: 15 } });
  await w.up.check({ manual: true }); await F.waitState(w.up, ['ready']);
  assert.deepEqual(w.up.installNow({}), { ok: true }); assert.equal(w.up.installing, true);
  await F.sleep(60);
  assert.equal(w.up.installing, false); assert.equal(w.up.status().state, 'error'); assert.match(w.up.status().error, /não fechou/);
  w.up.stop();
});

test('L-2: Mac — se a Bancada não fecha, a troca é abandonada: depois do tempo solta o "instalando" e deixa agendar de novo', async () => {
  let swaps = 0; const quits = [];
  const mac = { restore: async () => null, check: async () => ({ state: 'ready', version: '1.0.1' }), scheduleSwap: () => { swaps++; return true; } };
  const up = new U.Updater({ platform: 'darwin', kv: F.kvMem(), currentVersion: '1.0.0', packaged: true, mac, installWaitMs: { win: 15, mac: 15 } });
  await up.check();
  assert.deepEqual(up.installNow({ quit: () => quits.push(1) }), { ok: true }); assert.equal(up.installing, true);
  assert.equal(up.onQuit(1), false, 'enquanto instala, o will-quit não agenda de novo');
  await F.sleep(60);
  assert.equal(up.installing, false); assert.equal(up.status().state, 'ready'); assert.match(up.status().warning, /não fechou a tempo/);
  assert.deepEqual(up.installNow({ quit: () => quits.push(2) }), { ok: true }); assert.equal(swaps, 2);
  up.stop();
});

// ===================== I-3 =====================
test('I-3: Mac — versão preparada só vale se o manifesto ASSINADO de agora anuncia a mesma; sem rede mantém e o próximo check reaproveita', { skip: !MAC }, async () => {
  const m = macWorld(); await m.up.check({ manual: true }); assert.equal(m.up.status().state, 'ready');
  const stage = path.join(m.dataDir, 'nova', 'Bancada.app'); assert.ok(fs.existsSync(stage));
  // (a) a Release agora anuncia OUTRA versão (1.0.2): a cópia preparada é sobra → descartada
  const outro = macWorld({ ver: '1.0.2' });
  const mu2 = new U.MacUpdater({ dir: m.dataDir, app: m.app, currentVersion: '1.0.0', transport: outro.gh.transport, exec: m.exec, publicKey: F.pubOf(outro.key) });
  assert.equal(await mu2.restore(), null); assert.equal(fs.existsSync(path.join(m.dataDir, 'nova')), false, 'sobra descartada');
  // (b) sem rede: não apaga 230 MB à toa; e a próxima checagem reaproveita sem baixar o zip
  const m2 = macWorld(); await m2.up.check({ manual: true });
  m2.gh.offline.on = true;
  const mu3 = new U.MacUpdater({ dir: m2.dataDir, app: m2.app, currentVersion: '1.0.0', transport: m2.gh.transport, exec: m2.exec, publicKey: F.pubOf(m2.key) });
  assert.equal(await mu3.restore(), null); assert.ok(fs.existsSync(path.join(m2.dataDir, 'nova', 'Bancada.app')), 'ficou guardada');
  m2.gh.offline.on = false; m2.gh.seen.length = 0;
  assert.deepEqual(await mu3.check(), { state: 'ready', version: '1.0.1' });
  assert.ok(!m2.gh.seen.some(u => /\.zip$/.test(u)), 'reaproveitou sem baixar o zip');
  // (c) com rede e mesma versão: volta como pronta
  const mu4 = new U.MacUpdater({ dir: m2.dataDir, app: m2.app, currentVersion: '1.0.0', transport: m2.gh.transport, exec: m2.exec, publicKey: F.pubOf(m2.key) });
  assert.equal((await mu4.restore()).version, '1.0.1');
});

// ===================== I-4 =====================
test('I-4: validade DENTRO do manifesto assinado; manifestos antigos (sem o campo) e a mensagem assinada da 0.8 seguem valendo', async () => {
  const key = F.newKey(); const exe = Buffer.from('MZ x'.repeat(100));
  const run = async (extra, now) => { const gh = F.fakeGitHub(); const y = F.winYml('1.0.1', exe, extra); gh.publish('1.0.1', { 'latest.yml': y, 'latest.yml.sig': F.sign(key, 'latest.yml', y) });
    return U.fetchSignedManifest('latest.yml', gh.transport, F.pubOf(key), { now: () => now }); };
  const T = Date.parse('2026-12-10T00:00:00Z');
  assert.equal((await run('', T)).version, '1.0.1', 'sem validUntil: vale');
  assert.equal((await run('validUntil: 2026-12-31\n', T)).version, '1.0.1');
  await assert.rejects(run('validUntil: 2026-12-01\n', T), (e) => e.code === 'SIG' && /venceu/.test(e.message));
  assert.equal((await run('validUntil: 2026-12-10\n', T)).version, '1.0.1', 'só a data = vale até o fim do dia');
  await assert.rejects(run('validUntil: amanha\n', T), (e) => e.code === 'YML');
  // compat: a mensagem assinada continua exatamente a da 0.8 (nada novo na assinatura)
  const bytes = Buffer.from('version: 0.8.1\n'); const legacy = Buffer.concat([Buffer.from('bancada-atualizacao-v1\nlatest.yml\n'), bytes]);
  assert.ok(U.manifestMessage('latest.yml', bytes).equals(legacy));
  // a fachada: manifesto vencido vira erro de segurança com o motivo (nada baixado)
  const w = winWorld({ extra: 'validUntil: 2020-01-01\n' });
  const st = await w.up.check({ manual: true });
  assert.equal(st.state, 'error'); assert.equal(st.kind, 'seguranca'); assert.equal(w.au.checks, 0);
});

// ===================== T2.3 staging =====================
test('staging: balde 0..99 estável por id, "N%" só acrescenta gente, distribuição ≈ N% e valores inválidos no manifesto são recusados', () => {
  const ids = Array.from({ length: 4000 }, () => crypto.randomBytes(16).toString('hex'));
  for (const id of ids.slice(0, 50)) assert.equal(U.stagingBucket(id), U.stagingBucket(id));
  for (const p of [10, 50]) { const n = ids.filter(id => U.stagingAllows(id, p)).length / ids.length * 100; assert.ok(Math.abs(n - p) < 3, `${p}% → ${n.toFixed(1)}%`); }
  for (const id of ids) if (U.stagingAllows(id, 10)) assert.ok(U.stagingAllows(id, 50), 'quem já recebeu com 10% continua recebendo com 50%');
  assert.equal(ids.some(id => U.stagingAllows(id, 0)), false); assert.ok(ids.every(id => U.stagingAllows(id, 100) && U.stagingAllows(id, null)));
  assert.equal(U.parseLatestYml('version: 1.0.1\nstagingPercentage: 20\n').stagingPercentage, 20);
  assert.equal(U.parseLatestYml('version: 1.0.1\n').stagingPercentage, undefined);
  for (const bad of ['101', '-1', 'dez', '1.5', '']) assert.throws(() => U.parseLatestYml(`version: 1.0.1\nstagingPercentage: ${bad}\n`), /stagingPercentage/, bad);
});

test('staging: busca AUTOMÁTICA respeita a fila; o botão Buscar atualizações ignora; id guardado no kv é aleatório e estável (sem dado pessoal)', async () => {
  const w = winWorld({ extra: 'stagingPercentage: 0\n' });
  const auto = await w.up.check({ manual: false });
  assert.equal(auto.state, 'none'); assert.equal(auto.held, '1.0.1'); assert.equal(w.au.checks, 0, 'nem pediu ao electron-updater');
  assert.match(w.up.kv.get('update_staging_id', ''), /^[0-9a-f]{32}$/); const id = w.up.stagingId(); assert.equal(w.up.stagingId(), id);
  assert.ok(w.log.lines.some(([, m]) => /em etapas \(0%\)/.test(m)));
  const manual = await w.up.check({ manual: true });
  assert.notEqual(manual.state, 'none'); assert.equal(w.au.checks, 1); assert.equal((await F.waitState(w.up, ['ready', 'error'])).state, 'ready');
  // 100%: todos recebem pela busca automática
  const w2 = winWorld({ extra: 'stagingPercentage: 100\n' }); await w2.up.check({ manual: false }); assert.equal(w2.au.checks, 1);
  // o sorteio do electron-updater (outro id) nunca veta o que a fachada aceitou
  const au = F.fakeAu(); U.configureWin(au, { log: null, current: '1.0.0', onState() {} }); assert.equal(await au.isUserWithinRollout({ stagingPercentage: 0 }), true);
});

test('staging no Mac: fora da fila não baixa nada (o zip nem é pedido); pelo botão baixa', { skip: !MAC }, async () => {
  const m = macWorld({ extra: 'stagingPercentage: 0\n' });
  const a = await m.up.check({ manual: false }); assert.equal(a.state, 'none'); assert.equal(a.held, '1.0.1'); assert.ok(!m.gh.seen.some(u => /\.zip$/.test(u)));
  const b = await m.up.check({ manual: true }); assert.equal(b.state, 'ready');
});

test('release:pack — campos opcionais entram no manifesto ANTES de assinar; sem opções o texto não muda', () => {
  const R = require('../../scripts/release-manifest');
  const base = "version: 1.0.1\nfiles:\n  - url: a.zip\n    sha512: x\n    size: 1\npath: a.zip\nreleaseDate: '2026-12-01T00:00:00.000Z'\n";
  assert.equal(R.addManifestFields(base, {}), base);
  const t = R.addManifestFields(base, { staging: 10, validDays: 30, now: Date.parse('2026-12-01T00:00:00Z') });
  assert.match(t, /^stagingPercentage: 10$/m); assert.match(t, /^validUntil: 2026-12-31$/m);
  const info = U.parseLatestYml(t); assert.equal(info.stagingPercentage, 10); assert.equal(info.files.length, 1, 'arquivos intactos');
  assert.match(R.addManifestFields(t, { staging: 50 }), /^stagingPercentage: 50$/m); assert.equal((R.addManifestFields(t, { staging: 50 }).match(/stagingPercentage/g) || []).length, 1, 'troca, não duplica');
  for (const bad of [-1, 101, 1.5]) assert.throws(() => R.addManifestFields(base, { staging: bad }), /--staging/);
  assert.throws(() => R.addManifestFields(base, { validDays: 0 }), /--validade/);
  assert.equal(R.intArg(['--staging', '25'], '--staging'), 25); assert.equal(R.intArg(['--staging=7'], '--staging'), 7); assert.equal(R.intArg([], '--staging'), null); assert.ok(Number.isNaN(R.intArg(['--staging', 'x'], '--staging')));
  const rel = fs.readFileSync(path.join(__dirname, '../../scripts/release.js'), 'utf8');
  assert.match(rel, /--staging/); assert.match(rel, /addManifestFields\(orig/, 'aplicado antes de assinar'); assert.ok(rel.indexOf('addManifestFields(orig') < rel.indexOf('crypto.sign(null'));
});

// ===================== T2.2 voltar versão =====================
test('voltar versão (Windows): guarda o instalador da versão instalada SÓ se bater com o manifesto assinado dela; volta com confirmação, hash conferido e sem mexer no downgrade do automático', async () => {
  const w = winWorld();
  assert.equal(w.up.rollbackInfo().available, false, 'antes de atualizar não há nada guardado');
  await w.up.check({ manual: true }); assert.equal((await F.waitState(w.up, ['ready', 'error'])).state, 'ready');
  assert.equal(w.up.rollbackInfo().available, false, 'ainda na 1.0.0: nada mais velho para voltar');
  const kept = path.join(w.dir, 'anterior', 'Bancada-Setup-1.0.0-windows-x64.exe'); assert.ok(fs.existsSync(kept));
  assert.equal(F.sha512(fs.readFileSync(kept)), F.sha512(w.exeCur));
  assert.ok(w.gh.seen.includes(`${U.BASE}/download/v1.0.0/latest.yml.sig`), 'conferido contra o manifesto assinado da própria versão');
  // a Bancada reabre na 1.0.1: agora dá para voltar
  const n = reopenWin(w); assert.deepEqual(n.up.rollbackInfo(), { available: true, version: '1.0.0' });
  // sem confirmação não faz nada
  let quits = 0;
  const r0 = await n.up.rollback({ quit: () => quits++ }); assert.equal(r0.needsConfirm, true); assert.equal(n.spawned.length, 0);
  const r = await n.up.rollback({ confirmed: true, terminals: 2, quit: () => quits++ });
  assert.deepEqual(r, { ok: true, version: '1.0.0' }); assert.deepEqual(n.spawned, [kept]); assert.equal(quits, 1);
  assert.equal(n.up.kv.get('update_skip', null), '1.0.1', 'a versão de que saiu não volta sozinha');
  assert.equal(n.up.installing, true); assert.equal(n.up.onBeforeQuit(), false, 'a atualização pendente não é instalada por cima da volta'); n.up.stop();
  // o caminho automático continua sem downgrade
  const cfg = F.fakeAu(); U.configureWin(cfg, { log: null, current: '1.0.0', onState() {} }); assert.equal(cfg.allowDowngrade, false);
  w.up.stop();
});

test('voltar versão (Windows): instalador guardado adulterado → apagado e NADA é iniciado; cache que não bate com o manifesto assinado → nem é guardado', async () => {
  const w = winWorld(); await w.up.check({ manual: true }); await F.waitState(w.up, ['ready']);
  const kept = path.join(w.dir, 'anterior', 'Bancada-Setup-1.0.0-windows-x64.exe');
  fs.appendFileSync(kept, 'x');
  const n = reopenWin(w);
  const r = await n.up.rollback({ confirmed: true, quit: () => assert.fail('não pode fechar') });
  assert.equal(r.ok, false); assert.equal(r.reason, 'verify'); assert.match(r.message, /mudou/); assert.deepEqual(n.spawned, []); assert.ok(!fs.existsSync(kept));
  assert.equal(n.kv.get('update_skip', null), null); assert.equal(n.up.installing, false);
  const w2 = winWorld({ cacheInstaller: 'outro' }); await w2.up.check({ manual: true }); await F.waitState(w2.up, ['ready']);
  assert.equal(reopenWin(w2).up.rollbackInfo().available, false); assert.ok(w2.log.lines.some(([l, m]) => l === 'warn' && /não é o da versão instalada/.test(m)));
  const w3 = winWorld({ cacheInstaller: 'nenhum' }); await w3.up.check({ manual: true }); await F.waitState(w3.up, ['ready']); assert.equal(reopenWin(w3).up.rollbackInfo().available, false);
  // registro forjado (outro nome de arquivo / versão maior) não vale
  const w4 = winWorld(); await w4.up.check({ manual: true }); await F.waitState(w4.up, ['ready']);
  const rec = path.join(w4.dir, 'anterior', 'anterior.json'); const j = JSON.parse(fs.readFileSync(rec, 'utf8'));
  const n4 = reopenWin(w4); assert.equal(n4.up.rollbackInfo().available, true);
  fs.writeFileSync(rec, JSON.stringify({ ...j, name: '../../fora.exe' })); assert.equal(n4.up.rollbackInfo().available, false);
  fs.writeFileSync(rec, JSON.stringify({ ...j, version: '1.0.1', name: 'Bancada-Setup-1.0.1-windows-x64.exe' })); assert.equal(n4.up.rollbackInfo().available, false);
});

// simula a troca que o script faz (mv do instalado para anterior/, mv do staging para o lugar) e reabre numa versão maior
function simulateSwap(m, newVer) {
  fs.mkdirSync(path.join(m.dataDir, 'anterior'), { recursive: true });
  fs.renameSync(m.app, path.join(m.dataDir, 'anterior', 'Bancada.app'));
  fs.renameSync(path.join(m.dataDir, 'nova', 'Bancada.app'), m.app);
  assert.match(fs.readFileSync(path.join(m.app, 'Contents', 'Info.plist'), 'utf8'), new RegExp(`<string>${newVer.replace(/\./g, '\\.')}</string>`));
}
async function macSwapped() {
  const m = macWorld(); await m.up.check({ manual: true }); assert.equal(m.up.status().state, 'ready');
  assert.ok(fs.existsSync(path.join(m.dataDir, 'nova', 'anterior-pendente.json')), 'registro da versão anterior gravado ao preparar');
  simulateSwap(m, '1.0.1');
  const up2 = m.mk('1.0.1'); up2.kv = m.kv; await up2.start(); up2.stop();
  return { m, up2 };
}
test('voltar versão (Mac): o app anterior é registrado (versão+CDHash+DR) depois da troca; voltar confere tudo, agenda o script ao contrário e o automático não oferece de novo a versão de que saiu', { skip: !MAC }, async () => {
  const { m, up2 } = await macSwapped();
  assert.ok(fs.existsSync(path.join(m.dataDir, 'anterior', 'anterior.json')), 'registro definitivo'); assert.ok(!fs.existsSync(path.join(m.dataDir, 'nova', 'anterior-pendente.json')));
  assert.deepEqual(up2.rollbackInfo(), { available: true, version: '1.0.0' });
  let quits = 0;
  assert.equal((await up2.rollback({ quit: () => quits++ })).needsConfirm, true); assert.equal(m.spawned.length, 0);
  const r = await up2.rollback({ confirmed: true, quit: () => quits++ });
  assert.deepEqual(r, { ok: true, version: '1.0.0' }); assert.equal(quits, 1); assert.equal(m.spawned.length, 1);
  const s = fs.readFileSync(m.spawned[0], 'utf8');
  assert.ok(m.spawned[0].endsWith('volta.sh')); assert.ok(s.includes(`NEW='${path.join(m.dataDir, 'anterior', 'Bancada.app')}'`)); assert.ok(s.includes(`OLD='${path.join(m.dataDir, 'revertida', 'Bancada.app')}'`));
  assert.match(s, /^VER='1\.0\.0'$/m); assert.ok(s.includes(`CDH='${F.CDH}'`)); assert.ok(s.includes(`DR='${F.DR_OK}'`)); assert.doesNotMatch(s, /codesign[^\n]*(--sign|-s )/);
  execFileSync('/bin/sh', ['-n', m.spawned[0]]);
  assert.equal(m.kv.get('update_skip', null), '1.0.1'); assert.equal(up2.onQuit(1), false, 'o will-quit não agenda outra troca por cima');
  // busca automática pula a 1.0.1; o botão traz de volta
  const m2 = macWorld({ kvInit: { update_skip: '1.0.1' } });
  assert.equal((await m2.up.check({ manual: false })).held, '1.0.1'); assert.equal((await m2.up.check({ manual: true })).state, 'ready');
});

test('voltar versão (Mac): cópia guardada trocada, registro adulterado ou identidade diferente → recusa sem agendar nada', { skip: !MAC }, async () => {
  // CDHash do app guardado mudou depois de registrado
  let swapped = await macSwapped(); const prev = path.join(swapped.m.dataDir, 'anterior', 'Bancada.app');
  const m = swapped.m; const flip = { bad: false };
  const up = new U.Updater({ platform: 'darwin', kv: m.kv, currentVersion: '1.0.1', packaged: true, dir: m.dataDir, mac: new U.MacUpdater({ dir: m.dataDir, app: m.app, currentVersion: '1.0.1', transport: m.gh.transport,
    exec: F.fakeExec({ cdhashOf: (t) => (flip.bad && t === prev ? 'ff'.repeat(20) : F.CDH) }), spawnSwap: (s) => m.spawned.push(s), publicKey: F.pubOf(m.key) }) });
  flip.bad = true; let r = await up.rollback({ confirmed: true, quit: () => assert.fail('não fecha') });
  assert.equal(r.ok, false); assert.match(r.message, /CDHash/); assert.equal(m.spawned.length, 0); assert.equal(m.kv.get('update_skip', null), null); assert.equal(up.installing, false);
  flip.bad = false;
  // versão do app guardado diferente do registro
  fs.writeFileSync(path.join(prev, 'Contents', 'Info.plist'), F.plist('0.9.0')); r = await up.rollback({ confirmed: true }); assert.equal(r.ok, false); assert.match(r.message, /conferência/);
  fs.writeFileSync(path.join(prev, 'Contents', 'Info.plist'), F.plist('1.0.0'));
  // registro com versão maior que a instalada / lixo
  const rec = path.join(m.dataDir, 'anterior', 'anterior.json'); const j = JSON.parse(fs.readFileSync(rec, 'utf8'));
  fs.writeFileSync(rec, JSON.stringify({ ...j, version: '2.0.0' })); assert.equal(up.rollbackInfo().available, false);
  fs.writeFileSync(rec, '{lixo'); assert.equal(up.rollbackInfo().available, false);
  fs.writeFileSync(rec, JSON.stringify(j)); assert.equal(up.rollbackInfo().available, true);
  // identidade (DR) do instalado mudou desde o registro
  const up3 = new U.Updater({ platform: 'darwin', kv: m.kv, currentVersion: '1.0.1', packaged: true, dir: m.dataDir, mac: new U.MacUpdater({ dir: m.dataDir, app: m.app, currentVersion: '1.0.1', transport: m.gh.transport,
    exec: F.fakeExec({ installed: F.DR_OUTRO }), spawnSwap: (s) => m.spawned.push(s), publicKey: F.pubOf(m.key) }) });
  r = await up3.rollback({ confirmed: true }); assert.equal(r.ok, false); assert.equal(m.spawned.length, 0);
  // sem nada guardado
  assert.equal(macWorld().up.rollbackInfo().available, false);
});

test('voltar versão: canais só do computador (celular BLOQUEADO) e botão com ajuda', () => {
  const { BLOCKED, REMOTE_OK } = require('../../app/main/remote');
  for (const ch of ['update:rollbackInfo', 'update:rollback']) { assert.ok(BLOCKED.has(ch), ch); assert.ok(!REMOTE_OK.has(ch), ch); }
  const { build } = require('../../app/renderer/help-texts.js');
  const dict = build({ win: false, host: 'Mac', files: 'Finder', terminal: 'T', shotKey: 'a', voiceKey: 'b', attnKey: 'c' });
  assert.match(dict['voltar-versao'], /Volta para a versão/); assert.match(dict['abrir-versoes'], /NÃO confere/);
  const idx = fs.readFileSync(path.join(__dirname, '../../app/main/index.js'), 'utf8');
  assert.match(idx, /handle\('update:rollbackInfo'/); assert.match(idx, /handle\('update:rollback'/);
});

// ===================== T2.4 ponta a ponta =====================
test('E2E Mac: 1.0.0 → 1.0.1 assinada com chave de teste e etapas 100% → baixa, confere, prepara, "Atualizar agora" agenda a troca (script real, sh -n) e fecha', { skip: !MAC }, async () => {
  const R = require('../../scripts/release-manifest');
  const key = F.newKey(); const gh = F.fakeGitHub(); const root = F.tmpdir(); const zip = F.fakeMacZip('1.0.1');
  const yml = R.addManifestFields(F.macYml('1.0.1', zip), { staging: 100, validDays: 365 });
  gh.publish('1.0.1', { 'latest-mac.yml': yml, 'latest-mac.yml.sig': F.sign(key, 'latest-mac.yml', yml) + '\n', 'Bancada-1.0.1-universal-mac.zip': zip });
  const app = F.fakeApp(path.join(root, 'Apps'), '1.0.0'); const dir = path.join(root, 'd'); const spawned = []; const states = [];
  const mac = new U.MacUpdater({ dir, app, currentVersion: '1.0.0', transport: gh.transport, exec: F.fakeExec(), spawnSwap: (s) => spawned.push(s), publicKey: F.pubOf(key) });
  const up = new U.Updater({ platform: 'darwin', kv: F.kvMem(), currentVersion: '1.0.0', packaged: true, mac, dir, onChange: (s) => states.push(s.state) });
  await up.start(); up.stop(); up.st.state = 'idle';
  const st = await up.check({ manual: false });
  assert.equal(st.state, 'ready'); assert.equal(st.version, '1.0.1'); assert.ok(states.includes('checking') && states.includes('downloading') || states.includes('checking'));
  assert.ok(gh.seen.every(U.hostAllowed)); assert.ok(gh.seen.includes(`${U.BASE}/download/v1.0.1/latest-mac.yml.sig`));
  let quit = 0; const r = up.installNow({ quit: () => quit++ });
  assert.deepEqual(r, { ok: true }); assert.equal(quit, 1); assert.equal(spawned.length, 1);
  const s = fs.readFileSync(spawned[0], 'utf8'); assert.match(s, /^VER='1\.0\.1'$/m); execFileSync('/bin/sh', ['-n', spawned[0]]);
  // 1.0.1 → "1.0.0" na Release (versão menor): continua barrada
  const gh2 = F.fakeGitHub(); const y0 = F.macYml('0.9.0', F.fakeMacZip('0.9.0')); gh2.publish('0.9.0', { 'latest-mac.yml': y0, 'latest-mac.yml.sig': F.sign(key, 'latest-mac.yml', y0) });
  const mu = new U.MacUpdater({ dir: path.join(root, 'd2'), app, currentVersion: '1.0.0', transport: gh2.transport, exec: F.fakeExec(), publicKey: F.pubOf(key) });
  assert.equal((await mu.check()).refused, 'downgrade');
});

test('E2E Windows: 1.0.0 → 1.0.1 assinada com chave de teste → baixa (electron-updater de mentira), confere o SHA-512 do arquivo, "Atualizar agora" chama quitAndInstall silencioso; versão adulterada não instala', async () => {
  const w = winWorld({ extra: 'stagingPercentage: 100\n' });
  await w.up.start(); w.up.stop(); w.up.st.state = 'idle';
  await w.up.check({ manual: false }); const st = await F.waitState(w.up, ['ready', 'error']);
  assert.equal(st.state, 'ready'); assert.equal(st.version, '1.0.1'); assert.ok(w.gh.seen.every(U.hostAllowed));
  assert.deepEqual(w.au.installs, [], 'nada instalado enquanto a Bancada está aberta');
  assert.deepEqual(w.up.installNow({ quit: () => {} }), { ok: true }); assert.deepEqual(w.au.installs, [[true, true]]); w.up.stop();
  // o arquivo baixado difere do manifesto assinado → descartado
  const bad = winWorld(); bad.au.downloadUpdate = async () => { const f = path.join(bad.root, 'x.exe'); fs.writeFileSync(f, 'outro'); setImmediate(() => bad.au.emit('update-downloaded', { ...bad.au.announceCopy, downloadedFile: f })); return [f]; };
  bad.au.announceCopy = F.announceFor('1.0.1', bad.exeNew);
  await bad.up.check({ manual: true }); assert.equal((await F.waitState(bad.up, ['error', 'ready'])).state, 'error'); assert.deepEqual(bad.au.installs, []);
});
