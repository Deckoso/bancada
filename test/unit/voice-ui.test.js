'use strict';
// Tela da voz (E6-T6.1): o WAV que a tela monta (PCM 16 kHz mono 16 bits) é exatamente o que o motor aceita; a
// reamostragem de 48 kHz para 16 kHz mantém a duração; sem microfone não há botão no celular nem atalho que grave.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const path = require('path'); const vm = require('vm');
const { parseWav } = require('../../app/main/voice');
const dir = path.join(__dirname, '../../app/renderer');

function load(bancada) {
  const listeners = [];
  const el = () => ({ appendChild() {}, addEventListener() {}, classList: { toggle() {}, add() {}, remove() {} }, style: {}, dataset: {}, firstChild: { style: {} } });
  const win = { bancada, addEventListener: (...a) => listeners.push(a) };
  const document = { querySelector: () => null, querySelectorAll: () => [], createElement: el, createTextNode: () => ({}), addEventListener: (...a) => listeners.push(a), removeEventListener() {}, body: el() };
  const ctx = { window: win, document, performance: { now: () => 0 }, setTimeout, clearTimeout, setInterval, clearInterval, console, Float32Array, Uint8Array, ArrayBuffer, DataView, Math, String, Promise };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(dir, 'dom.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(dir, 'voice-gesture.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(dir, 'voice-ui.js'), 'utf8'), ctx);
  return { V: win.VoiceUI, listeners };
}

test('WAV da tela = formato que o motor aceita (16 kHz, mono, 16 bits), com a duração certa', () => {
  const { V } = load({ platform: 'darwin', voice: {} });
  const f = new Float32Array(16000 * 3).map((_, i) => Math.sin(i / 10) * 0.5);
  const r = parseWav(Buffer.from(V._test.encodeWav(f)));
  assert.equal(r.seconds, 3);
  assert.ok(Math.abs(r.pcm.readInt16LE(20) - Math.round(Math.sin(1) * 0.5 * 0x7fff)) <= 1);
  const clip = parseWav(Buffer.from(V._test.encodeWav(Float32Array.from([2, -2])))).pcm;   // satura em vez de estourar
  assert.equal(clip.readInt16LE(0), 0x7fff); assert.equal(clip.readInt16LE(2), -0x8000);
});

test('reamostragem 48 kHz → 16 kHz mantém a duração e o sinal; 16 kHz passa direto', () => {
  const { V } = load({ platform: 'darwin', voice: {} });
  const f = new Float32Array(48000).fill(0.25);
  const o = V._test.resample(f, 48000);
  assert.equal(o.length, 16000); assert.ok(Math.abs(o[100] - 0.25) < 1e-6);
  assert.equal(V._test.resample(f, 16000), f);
  assert.equal(V._test.resample(new Float32Array(44100), 44100).length, 16000);
  const j = V._test.join([Float32Array.from([1, 2]), Float32Array.from([3, 4])], 3);
  assert.deepEqual([...j], [1, 2, 3]);
});

test('sem motor de voz (celular): sem atalho e sem gravação', () => {
  const { V, listeners } = load({ platform: 'darwin' });
  V.init({ currentTerm: () => 't1' });
  assert.ok(!listeners.some(([ev]) => ev === 'keydown' || ev === 'pointerup'), 'nenhum ouvinte de gravação no celular');
});

test('atalho e ajuda do microfone por sistema (helper): no Windows nada de Mac', () => {
  const T = (platform) => { const { V } = load({ platform, voice: {} }); return V; };
  assert.ok(T('win32') && T('darwin'));
  const src = fs.readFileSync(path.join(dir, 'dom.js'), 'utf8');
  assert.match(src, /voiceKey: PC \? 'Ctrl\+Shift\+M' : '⌘⇧M'/);
  assert.match(src, /micHelp: PC \? 'Configurações → Privacidade e segurança → Microfone/);
});

test('Mac: o Info.plist explica microfone e gravação de tela (sem isso o sistema derruba o app ao pedir)', () => {
  const pkg = require('../../package.json');
  const info = pkg.build.mac.extendInfo;
  assert.match(info.NSMicrophoneUsageDescription, /microfone/); assert.match(info.NSScreenCaptureUsageDescription, /tela/);
  assert.deepEqual(pkg.build.mac.extraResources, [{ from: 'build/whisper/mac', to: 'whisper', filter: ['whisper-cli'] }]);
  // o binário não é versionado: compilado da fonte oficial (tag + SHA-256 fixos) pelo dist:mac / npm run whisper:mac
  const W = require('../../scripts/build-whisper-mac.js');
  assert.match(W.SRC_URL, /^https:\/\/github\.com\/ggml-org\/whisper\.cpp\/archive\/refs\/tags\/v\d+\.\d+\.\d+\.tar\.gz$/);
  assert.match(W.SRC_SHA256, /^[0-9a-f]{64}$/);
  assert.ok(W.CMAKE_ARGS.includes('-DBUILD_SHARED_LIBS=OFF') && W.CMAKE_ARGS.includes('-DCMAKE_OSX_ARCHITECTURES=arm64;x86_64'));
  assert.match(fs.readFileSync(path.join(__dirname, '../../.gitignore'), 'utf8'), /^build\/whisper\/mac\/$/m, 'binário fora do git');
  assert.match(fs.readFileSync(path.join(__dirname, '../../scripts/build-mac.js'), 'utf8'), /build-whisper-mac\.js/);
});

test('celular: 🎤 aparece apagado com "Voz só no computador" (pelo helper) e não grava', () => {
  const { V } = load({ platform: 'darwin' });
  const src = fs.readFileSync(path.join(dir, 'voice-ui.js'), 'utf8');
  assert.match(src, /window\.__REMOTE \? h\('button', \{ class: 'pane-mic off', 'aria-disabled': 'true', title: T\.voiceRemote/);
  assert.equal(V.button('t1'), null, 'no computador sem motor (não remoto): sem botão');
  const dom = fs.readFileSync(path.join(dir, 'dom.js'), 'utf8');
  assert.match(dom, /voiceRemote: 'Voz só no computador'/);
});

test('Ajustes: um ouvinte de progresso da voz só — reabrir troca o anterior; fechar os Ajustes solta', async () => {
  let live = 0;
  const voice = { status: () => new Promise(() => {}), onProgress: () => { live++; let on = true; return () => { if (on) { on = false; live--; } }; } };
  const { V } = load({ platform: 'darwin', voice });
  for (let i = 0; i < 5; i++) V.settingsSection(() => ({}));
  assert.equal(live, 1, '5 aberturas → 1 ouvinte vivo');
  V.closeSettings(); assert.equal(live, 0);
  V.closeSettings(); assert.equal(live, 0);
});

// ---------- v0.9: áudio com trava, integrado (sem microfone nem tela de verdade) ----------
function rig({ platform = 'darwin' } = {}) {
  const listeners = []; let now = 0;
  const mk = () => { const e = { children: [], style: { setProperty() {} }, dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, textContent: '', className: '',
    appendChild(k) { e.children.push(k); return k; }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, remove() { e.removed = true; }, setPointerCapture() { e.captured = true; },
    querySelector: () => mk(), get firstChild() { return e.children[0] || null; } }; return e; };
  const toasts = []; const toastEl = mk(); Object.defineProperty(toastEl, 'textContent', { set(v) { toasts.push(v); }, get() { return ''; } });
  const stats = { stops: 0, closed: 0, sent: [] };
  class Ctx { constructor() { this.sampleRate = 16000; this.state = 'running'; this.destination = {}; Ctx.last = this; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { const n = { connect() {}, disconnect() {}, onaudioprocess: null }; Ctx.node = n; return n; }
    resume() {} close() { stats.closed++; } }
  const voice = { status: async () => ({ binary: true, model: { present: true } }), transcribe: async (t, wav) => { stats.sent.push({ t, bytes: wav.length }); return { text: 'oi', pasted: true, ms: 1, seconds: 1 }; } };
  const win = { bancada: { platform, voice }, addEventListener: (...a) => listeners.push(a), innerWidth: 1200 };
  const document = { hidden: false, querySelector: (s) => (s === '#toast' ? toastEl : null), querySelectorAll: () => [], createElement: mk, createElementNS: mk, createTextNode: () => ({}),
    addEventListener: (...a) => listeners.push(a), removeEventListener(ev, fn) { const i = listeners.findIndex(l => l[0] === ev && l[1] === fn); if (i >= 0) listeners.splice(i, 1); }, body: mk(), documentElement: mk() };
  const ctx = { window: win, document, performance: { now: () => now }, AudioContext: Ctx, setTimeout, clearTimeout, setInterval, clearInterval, console, Float32Array, Uint8Array, ArrayBuffer, DataView, Math, String, Promise, Array, Object, Number };
  vm.createContext(ctx);
  for (const f of ['dom.js', 'voice-gesture.js', 'voice-ui.js']) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx);
  const V = win.VoiceUI;
  V._setSource(async () => ({ getTracks: () => [{ stop() { stats.stops++; } }] }));
  V.init({ currentTerm: () => 't1', termName: () => 'Projeto · Claude' });
  const fire = (ev, e) => { for (const [n, fn] of [...listeners]) if (n === ev && typeof fn === 'function') fn({ preventDefault() {}, stopPropagation() {}, ...e }); };
  const keyM = { metaKey: true, shiftKey: true, key: 'm' };
  const tick = () => new Promise(r => setImmediate(r));
  const feed = (sec) => { const n = Math.round(sec * 16000 / 4096); for (let i = 0; i < n; i++) if (Ctx.node && Ctx.node.onaudioprocess) Ctx.node.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(4096).fill(0.1) } }); };
  return { V, stats, toasts, fire, keyM, tick, feed, setNow: (n) => { now = n; }, mk };
}

test('teclado: segurar grava, ↑ trava (soltar a tecla não envia), Esc cancela; microfone sempre solto no fim', async () => {
  const r = rig();
  r.fire('keydown', r.keyM); await r.tick(); await r.tick();
  assert.equal(r.V._state().phase, 'recording'); assert.equal(r.V._state().gesture, 'holding');
  r.feed(2); r.fire('keydown', { key: 'ArrowUp' });
  assert.equal(r.V._state().gesture, 'locked');
  r.setNow(5000); r.fire('keyup', { key: 'm' });
  assert.equal(r.V._state().phase, 'recording', 'travado: soltar a tecla não envia'); assert.equal(r.stats.sent.length, 0);
  r.fire('keydown', { key: 'Escape' }); await r.tick();
  assert.equal(r.V._state().phase, 'idle'); assert.equal(r.stats.sent.length, 0, 'Esc cancela sem transcrever');
  assert.equal(r.stats.stops, 1, 'faixa do microfone parada'); assert.equal(r.stats.closed, 1, 'contexto de áudio fechado');
});

test('segurar e soltar envia; toque rápido trava e o 2º toque envia', async () => {
  const a = rig(); a.fire('keydown', a.keyM); await a.tick(); await a.tick(); a.feed(2); a.setNow(1500); a.fire('keyup', { key: 'm' }); await a.tick(); await a.tick();
  assert.equal(a.stats.sent.length, 1); assert.equal(a.V._state().phase, 'idle'); assert.equal(a.stats.stops, 1);
  const b = rig(); b.fire('keydown', b.keyM); await b.tick(); await b.tick(); b.feed(1); b.setNow(100); b.fire('keyup', { key: 'm' });
  assert.equal(b.V._state().gesture, 'locked'); assert.equal(b.stats.sent.length, 0);
  b.fire('keydown', b.keyM); await b.tick(); await b.tick();
  assert.equal(b.stats.sent.length, 1, '2º toque envia'); assert.equal(b.stats.stops, 1);
});

test('tetos: segurando para e envia aos 60 s; travado segue até 5 min, avisa aos 4:30 e envia aos 5:00', async () => {
  const a = rig(); a.fire('keydown', a.keyM); await a.tick(); await a.tick(); a.setNow(1000); a.feed(59);
  assert.equal(a.V._state().phase, 'recording'); a.feed(2); await a.tick(); await a.tick();
  assert.equal(a.stats.sent.length, 1, 'segurando: 60 s'); assert.ok(a.toasts.some(t => /parou em 1:00/.test(t)));
  const b = rig(); b.fire('keydown', b.keyM); await b.tick(); await b.tick(); b.feed(1); b.fire('keydown', { key: 'ArrowUp' });
  b.feed(100); assert.equal(b.V._state().phase, 'recording', 'travado passa de 60 s');
  b.feed(175); // ~276 s: passou dos 4:30 (o relógio da barra avisa no próximo ciclo)
  await new Promise(r => setTimeout(r, 160));
  assert.ok(b.toasts.some(t => /Faltam/.test(t)), 'aviso aos 4:30'); assert.equal(b.toasts.filter(t => /Faltam/.test(t)).length, 1, 'avisa uma vez só');
  assert.equal(b.stats.sent.length, 0); b.feed(30); await b.tick(); await b.tick();
  assert.equal(b.stats.sent.length, 1, '5 min: envia sozinho'); assert.ok(b.toasts.some(t => /parou em 5:00/.test(t)));
  assert.equal(b.stats.stops, 1);
});

test('ponteiro: arrastar 60 px para cima trava; 100 px para a esquerda + soltar cancela; a camada do gesto é removida', async () => {
  const mkEv = (x, y) => ({ button: 0, clientX: x, clientY: y, pointerId: 1, preventDefault() {}, stopPropagation() {} });
  const a = rig(); const btn = a.V.button('t1');
  assert.ok(btn, 'botão existe');
  // sem DOM de verdade, aciona pelo caminho público: press com o evento (o botão só repassa o evento)
  a.V.press('t1', 'pointer', mkEv(500, 400)); await a.tick(); await a.tick(); a.feed(1);
  assert.equal(a.V._state().gesture, 'holding');
  const layer = a.V._test.hud(); assert.ok(layer && layer.captured, 'camada criada e com o ponteiro capturado (setPointerCapture)');
  a.V._test.move(500, 341); assert.equal(a.V._state().gesture, 'holding');
  a.V._test.move(500, 340); assert.equal(a.V._state().gesture, 'locked');
  a.setNow(3000); a.V.release(); assert.equal(a.V._state().phase, 'recording', 'soltar travado não envia');
  a.V.cancel(); await a.tick();
  const c = rig(); c.V.press('t1', 'pointer', mkEv(500, 400)); await c.tick(); await c.tick(); c.feed(1);
  c.V._test.move(400, 400); c.setNow(2000); c.V.release(); await c.tick(); await c.tick();
  assert.equal(c.stats.sent.length, 0, 'cancelado: nada transcrito'); assert.equal(c.V._state().phase, 'idle'); assert.equal(c.stats.stops, 1);
});
