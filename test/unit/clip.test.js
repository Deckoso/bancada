'use strict';
// 1.0.5 copiar/colar: adaptador da área de transferência (Electron 45.5 assíncrono × API antiga), vigia do recorte com
// foto assíncrona e canais novos fora do celular.
const test = require('node:test');
const assert = require('node:assert');
const clip = require('../../app/main/clip');
const { watchClipboard } = require('../../app/main/screen-shot');
const { BLOCKED, REMOTE_OK } = require('../../app/main/remote');

// nativeImage de mentira: createFromBuffer guarda os bytes; toPNG devolve com prefixo quando veio de outro formato
const NI = {
  createFromBuffer: (b) => ({ isEmpty: () => !b || !b.length, toPNG: () => b, getSize: () => ({ width: 10, height: 10 }), bytes: b }),
  createEmpty: () => ({ isEmpty: () => true, toPNG: () => Buffer.alloc(0) }),
};
// área de transferência no molde do Electron 45.5
function asyncClip(state) {
  return {
    readText: async () => state.text || '',
    writeText: async (t) => { state.text = t; state.items = [{ types: ['text/plain'] }]; },
    read: async () => state.items || [],
    write: async (items) => { state.written = items; },
  };
}
const item = (type, buf) => ({ types: [type], getType: async (t) => { if (t !== type) throw new Error('sem ' + t); return { arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) }; } });

test('API nova: texto ida e volta', async () => {
  const st = {}; const cb = asyncClip(st);
  assert.equal(clip.isLegacy(cb), false);
  await clip.writeText(cb, 'olá ção');
  assert.equal(await clip.readText(cb), 'olá ção');
  assert.equal(await clip.readText({ readText: async () => { throw new Error('x'); } }), '', 'erro vira vazio');
});

test('API nova: imagem PNG vira PNG; sem imagem = null', async () => {
  const png = Buffer.from('\x89PNG-fake');
  const cb = asyncClip({ items: [item('image/png', png)] });
  assert.deepEqual(await clip.readPng(cb, NI), png);
  const snap = await clip.snapshot(cb, NI);
  assert.deepEqual(snap.availableFormats(), ['image/png']);
  assert.deepEqual(snap.readBuffer('PNG'), png);
  assert.equal(await clip.readPng(asyncClip({ items: [{ types: ['text/plain'] }] }), NI), null);
  assert.equal(await clip.readPng(asyncClip({ items: [] }), NI), null);
});

test('API antiga: passa direto', async () => {
  const png = Buffer.from('antigo');
  const legacy = { readImage: () => NI.createFromBuffer(png), readText: () => 'txt', writeText: () => {} };
  assert.equal(clip.isLegacy(legacy), true);
  assert.deepEqual(await clip.readPng(legacy, NI), png);
  assert.equal(await clip.readText(legacy), 'txt');
  let wrote = null; legacy.writeImage = (im) => { wrote = im.bytes; };
  await clip.writePng(legacy, { nativeImage: NI }, png); assert.deepEqual(wrote, png);
});

test('API nova: escrever imagem usa ClipboardItem image/png', async () => {
  const st = {}; const cb = asyncClip(st);
  class CI { constructor(o) { this.o = o; } }
  await clip.writePng(cb, { nativeImage: NI, ClipboardItem: CI }, Buffer.from('x'));
  assert.equal(st.written.length, 1); assert.ok(st.written[0] instanceof CI); assert.ok(st.written[0].o['image/png']);
});

test('vigia do recorte com foto assíncrona: acha a imagem nova e não lê em paralelo', async () => {
  let cb = () => {}; const timers = { setInterval: (f) => { cb = f; return 1; }, clearInterval: () => {} };
  const st = { items: [{ types: ['text/plain'] }] }; const c = asyncClip(st);
  let reads = 0, inflight = 0, maxIn = 0;
  const snapshot = async () => { reads++; inflight++; maxIn = Math.max(maxIn, inflight); await new Promise(r => setImmediate(r)); inflight--; return clip.snapshot(c, NI); };
  const w = watchClipboard({ clipboard: {}, snapshot, before: 'text/plain#', timers });
  cb(); cb(); cb();   // três voltas seguidas enquanto a 1ª leitura não terminou
  await new Promise(r => setTimeout(r, 20));
  assert.equal(maxIn, 1, 'uma leitura por vez'); assert.equal(reads, 1);
  st.items = [item('image/png', Buffer.from('\x89PNG-novo'))];
  cb(); await new Promise(r => setTimeout(r, 20));
  const img = await w.promise;
  assert.ok(img && !img.isEmpty());
});

test('celular: canais da área de transferência bloqueados', () => {
  for (const ch of ['clip:read', 'clip:write', 'attach:clipboard']) { assert.ok(BLOCKED.has(ch), ch); assert.ok(!REMOTE_OK.has(ch), ch); }
});
