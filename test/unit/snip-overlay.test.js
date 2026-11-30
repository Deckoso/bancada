'use strict';
// Overlay do recorte (v0.9, E1) com Electron de mentira: uma janela por monitor, recorte em pixels físicos, Esc/clique sem
// arrastar/prazo cancelam, e NADA fica aberto nem referenciado no fim (janelas destruídas, imagens soltas, ouvintes tirados).
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { SnipOverlay } = require('../../app/main/snip-overlay');

function fakeImage(w, h, tag = 'img') {
  const img = { tag, w, h, crops: [], resizes: [], getSize: () => ({ width: w, height: h }), isEmpty: () => false,
    toJPEG: () => Buffer.from('jpeg'), toPNG: () => Buffer.from(`png:${img.w}x${img.h}`),
    crop: (r) => { const c = fakeImage(r.width, r.height, 'crop'); img.crops.push(r); return c; },
    resize: ({ width, height }) => { const c = fakeImage(width, height, 'resized'); img.resizes.push({ width, height }); return c; } };
  return img;
}
function harness({ displays, sources }) {
  const wins = []; const ipc = new EventEmitter(); const timers = { list: new Set(), setTimeout: (fn) => { const t = { fn }; timers.list.add(t); return t; }, clearTimeout: (t) => timers.list.delete(t) };
  class Win extends EventEmitter {
    constructor(opts) { super(); this.opts = opts; this.destroyed = false; this.visible = false; this.sent = [];
      this.webContents = Object.assign(new EventEmitter(), { send: (ch, p) => this.sent.push([ch, p]), setWindowOpenHandler() {} });
      wins.push(this); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
    setAlwaysOnTop(on, level) { this.top = [on, level]; } setVisibleOnAllWorkspaces() {}
    setBounds(b) { this.bounds = b; } getBounds() { return this.bounds || this.opts; }
    showInactive() { this.visible = true; } show() { this.visible = true; } focus() { this.focused = true; }
    loadFile() { setImmediate(() => this.webContents.emit('did-finish-load')); }
  }
  const electron = {
    BrowserWindow: Win, ipcMain: ipc,
    screen: { getAllDisplays: () => displays, getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => displays[0] },
    desktopCapturer: { calls: [], getSources: async (o) => { electron.desktopCapturer.calls.push(o); if (sources instanceof Error) throw sources; return sources(o); } },
  };
  return { wins, ipc, electron, timers, ov: new SnipOverlay({ electron, preload: '/p.js', page: '/snip.html', platform: 'win32', timers, deadlineMs: 1000 }) };
}
const D1 = { id: 1, bounds: { x: 0, y: 0, width: 1280, height: 720 }, size: { width: 1280, height: 720 }, scaleFactor: 1.5 };
const D2 = { id: 2, bounds: { x: -1600, y: -100, width: 1600, height: 900 }, size: { width: 1600, height: 900 }, scaleFactor: 1 };
const tick = () => new Promise((r) => setImmediate(r));
const srcFor = (m) => ({ display_id: String(m.id), thumbnail: fakeImage(Math.round(m.size.width * m.scaleFactor), Math.round(m.size.height * m.scaleFactor)) });

test('pede a captura no tamanho FÍSICO de cada monitor (um pedido por tamanho) e abre uma janela por monitor', async () => {
  const h = harness({ displays: [D1, D2], sources: () => [srcFor(D1), srcFor(D2)] });
  const p = h.ov.pick(); await tick(); await tick();
  assert.deepEqual(h.electron.desktopCapturer.calls.map(c => c.thumbnailSize), [{ width: 1920, height: 1080 }, { width: 1600, height: 900 }]);
  assert.ok(h.electron.desktopCapturer.calls.every(c => c.types.length === 1 && c.types[0] === 'screen'));
  assert.equal(h.wins.length, 2);
  for (const w of h.wins) {
    assert.deepEqual(w.top, [true, 'screen-saver']); assert.equal(w.opts.frame, false); assert.equal(w.opts.transparent, true);
    assert.equal(w.opts.webPreferences.sandbox, true); assert.equal(w.opts.webPreferences.nodeIntegration, false); assert.equal(w.visible, true);
    assert.equal(w.sent[0][0], 'snip:init'); assert.ok(w.sent[0][1].dataUrl.startsWith('data:image/jpeg;base64,'));
  }
  assert.deepEqual([h.wins[1].opts.x, h.wins[1].opts.y], [-1600, -100], 'origem negativa respeitada');
  h.ov.abort(); assert.equal(await p, null);
});

test('soltar = recorta a imagem ORIGINAL em pixels físicos (escala 1,5) e devolve o PNG; tudo é fechado e solto', async () => {
  const h = harness({ displays: [D1], sources: () => [srcFor(D1)] });
  const p = h.ov.pick(); await tick(); await tick();
  const w = h.wins[0];
  h.ipc.emit('snip:done', { sender: w.webContents }, { sel: { x: 100, y: 40, w: 400, h: 200 }, view: { w: 1280, h: 720 } });
  const r = await p;
  assert.deepEqual([r.width, r.height], [600, 300]); assert.equal(r.png.toString(), 'png:600x300');
  assert.equal(w.destroyed, true, 'janela destruída'); assert.equal(h.wins.filter(x => !x.destroyed).length, 0);
  assert.equal(h.ov.windows().length, 0); assert.equal(h.ipc.listenerCount('snip:done'), 0); assert.equal(h.ipc.listenerCount('snip:cancel'), 0);
  assert.equal(h.timers.list.size, 0, 'prazo cancelado'); assert.equal(h.ov.running, false);
  // evento repetido depois de fechado não reprocessa nada
  h.ipc.emit('snip:done', { sender: w.webContents }, { sel: { x: 1, y: 1, w: 50, h: 50 }, view: { w: 1280, h: 720 } });
});

test('imagem acima de 3840 px de lado maior é reduzida na saída', async () => {
  const big = { id: 7, bounds: { x: 0, y: 0, width: 5120, height: 2880 }, size: { width: 5120, height: 2880 }, scaleFactor: 1 };
  const h = harness({ displays: [big], sources: () => [srcFor(big)] });
  const p = h.ov.pick(); await tick(); await tick();
  h.ipc.emit('snip:done', { sender: h.wins[0].webContents }, { sel: { x: 0, y: 0, w: 5120, h: 2880 }, view: { w: 5120, h: 2880 } });
  const r = await p; assert.deepEqual([r.width, r.height], [3840, 2160]);
});

test('cancelar: clique sem arrastar, Esc em qualquer monitor, prazo e sender de fora — nada sobra', async () => {
  for (const how of ['tiny', 'cancel', 'esc', 'deadline']) {
    const h = harness({ displays: [D1, D2], sources: () => [srcFor(D1), srcFor(D2)] });
    const p = h.ov.pick(); await tick(); await tick();
    const w = h.wins[1];
    if (how === 'tiny') h.ipc.emit('snip:done', { sender: w.webContents }, { sel: { x: 5, y: 5, w: 1, h: 1 }, view: { w: 1600, h: 900 } });
    if (how === 'cancel') h.ipc.emit('snip:cancel', { sender: w.webContents });
    if (how === 'esc') { let prevented = false; w.webContents.emit('before-input-event', { preventDefault: () => { prevented = true; } }, { type: 'keyDown', key: 'Escape' }); assert.ok(prevented); }
    if (how === 'deadline') [...h.timers.list][0].fn();
    assert.equal(await p, null, how);
    assert.equal(h.wins.every(x => x.destroyed), true, how); assert.equal(h.ipc.listenerCount('snip:done'), 0, how); assert.equal(h.timers.list.size, 0, how);
  }
  // de quem não é janela do overlay: ignorado
  const h = harness({ displays: [D1], sources: () => [srcFor(D1)] });
  const p = h.ov.pick(); await tick(); await tick();
  h.ipc.emit('snip:done', { sender: new EventEmitter() }, { sel: { x: 0, y: 0, w: 100, h: 100 }, view: { w: 1280, h: 720 } });
  h.ipc.emit('snip:cancel', { sender: new EventEmitter() });
  assert.equal(h.ov.running, true, 'continua esperando'); h.ov.abort(); assert.equal(await p, null);
});

test('sem permissão (getSources rejeita) → NO_SOURCES, nenhuma janela aberta, trava solta; um pick por vez', async () => {
  const h = harness({ displays: [D1], sources: new Error('Failed to get sources') });
  await assert.rejects(h.ov.pick(), (e) => e.code === 'NO_SOURCES');
  assert.equal(h.wins.length, 0); assert.equal(h.ov.running, false);
  const ok = harness({ displays: [D1], sources: () => [srcFor(D1)] });
  const p = ok.ov.pick(); await assert.rejects(ok.ov.pick(), (e) => e.code === 'BUSY');
  await tick(); await tick(); ok.ov.abort(); await p;
  // monitor que não veio na captura: recusa tudo (não recorta só uma parte)
  const miss = harness({ displays: [D1, D2], sources: () => [srcFor(D1)] });
  await assert.rejects(miss.ov.pick(), (e) => e.code === 'NO_SOURCES'); assert.equal(miss.wins.length, 0);
});
