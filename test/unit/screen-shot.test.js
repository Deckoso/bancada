'use strict';
// Recorte de tela (v0.9, E1): recorte próprio (overlay) é o padrão; Mac sem permissão cai no screencapture do sistema
// (caminho completo, argumentos sem shell, arquivo gerado pelo app; Esc = nada); Windows plano B = Ferramenta de Captura +
// área de transferência (um timer, até 30 s, ignora a imagem que já estava lá). Arquivo 0600 em anexos/, SEM prévia.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const S = require('../../app/main/screen-shot');
const attachments = require('../../app/main/attachments');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'shot-'));

// área de transferência de mentira: imagem = { id }; readImage devolve algo com a "cara" de NativeImage
function fakeClip(initial = null) {
  const c = { img: initial, reads: 0,
    availableFormats: () => (c.img ? ['image/png'] : ['text/plain']),
    readBuffer: (f) => (f === 'PNG' && c.img && !c.noPng ? Buffer.concat([PNG, Buffer.from(String(c.img))]) : Buffer.alloc(0)),
    readImage: () => { c.reads++; const id = c.img; return { isEmpty: () => !id, id, toPNG: () => PNG, getSize: () => c.size || { width: 10, height: 10 } }; } };
  return c;
}
const fp = (img) => (img && !img.isEmpty() ? img.id : null);
function fakeTimers() {
  const t = { list: new Map(), seq: 0, setInterval: (fn) => { const id = ++t.seq; t.list.set(id, fn); return id; }, clearInterval: (id) => t.list.delete(id), tick: () => { for (const fn of [...t.list.values()]) fn(); } };
  return t;
}

test('Windows: vigia acha a imagem NOVA (não a que já estava) e para o único timer', async () => {
  const clip = fakeClip('velha'); const timers = fakeTimers(); let now = 0;
  const w = S.watchClipboard({ clipboard: clip, before: S.cheapSig(clip).sig, timers, fp, now: () => now });
  assert.equal(timers.list.size, 1);
  for (let i = 0; i < 10; i++) timers.tick();         // só a velha: continua esperando, SEM decodificar nada
  assert.equal(clip.reads, 0, 'a imagem que já estava lá nunca é decodificada');
  clip.img = 'nova'; now = 2000; timers.tick();
  const img = await w.promise;
  assert.equal(img.id, 'nova'); assert.equal(clip.reads, 1, 'uma decodificação: a da imagem nova'); assert.equal(timers.list.size, 0, 'timer parado');
  timers.tick(); assert.equal(timers.list.size, 0);
  assert.ok(S.TICK_MS >= 700);
});

test('Windows: sem o formato PNG para comparar, decodifica só a cada 3 voltas; imagem gigante (cabeçalho ou tamanho) é ignorada', async () => {
  const clip = fakeClip('velha'); clip.noPng = true; const timers = fakeTimers(); let now = 0;
  const w = S.watchClipboard({ clipboard: clip, before: S.cheapSig(clip).sig, beforeFp: 'velha', timers, fp, now: () => now });
  for (let i = 0; i < 9; i++) timers.tick();
  assert.equal(clip.reads, 3, '9 voltas → 3 decodificações (antes: 9)');
  clip.img = 'nova'; for (let i = 0; i < 3; i++) timers.tick();
  assert.equal((await w.promise).id, 'nova');
  // PNG com cabeçalho de 20000×20000 (400 MP): ignorado sem decodificar
  const big = fakeClip(null); const t2 = fakeTimers(); now = 0;
  const w2 = S.watchClipboard({ clipboard: big, before: S.cheapSig(big).sig, timers: t2, fp, now: () => now });
  const ihdr = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(ihdr); ihdr.write('IHDR', 12, 'latin1'); ihdr.writeUInt32BE(20000, 16); ihdr.writeUInt32BE(20000, 20);
  big.img = 'gigante'; big.readBuffer = () => ihdr; t2.tick();
  assert.equal(big.reads, 0, 'não decodificou');
  now = 30000; t2.tick(); assert.equal(await w2.promise, null);
  // sem PNG, mas decodificada com tamanho absurdo: ignorada
  const big2 = fakeClip(null); big2.noPng = true; const t3 = fakeTimers(); now = 0;
  const w3 = S.watchClipboard({ clipboard: big2, before: S.cheapSig(big2).sig, timers: t3, fp, now: () => now });
  big2.img = 'g2'; big2.size = { width: 10000, height: 10000 }; t3.tick();
  now = 30000; t3.tick(); assert.equal(await w3.promise, null);
});

test('Windows: sem imagem em 30 s → nada (e o timer some); cancelar também para', async () => {
  const clip = fakeClip(null); const timers = fakeTimers(); let now = 0;
  const w = S.watchClipboard({ clipboard: clip, timers, fp, now: () => now });
  timers.tick(); assert.equal(clip.reads, 0, 'sem imagem não lê nada');
  now = 30000; timers.tick();
  assert.equal(await w.promise, null); assert.equal(timers.list.size, 0);
  const w2 = S.watchClipboard({ clipboard: clip, timers, fp });
  w2.cancel(); assert.equal(await w2.promise, null); assert.equal(timers.list.size, 0);
  assert.equal(S.WATCH_MS, 30000);
});

test('Mac: screencapture pelo caminho completo, -i -x, arquivo gerado pelo app em anexos/; Esc = nada', async () => {
  const dir = tmp(); const calls = [];
  try {
    const mk = (write) => new S.ScreenShot({ win: false, reserve: () => attachments.reserve(dir), adopt: attachments.adopt,
      exec: (bin, args, opts, cb) => { calls.push({ bin, args, opts }); if (write) fs.writeFileSync(args[2], PNG, { mode: 0o644 }); setImmediate(cb); return { kill() {} }; } });
    const r = await mk(true).capture('t1');
    assert.equal(calls[0].bin, '/usr/sbin/screencapture'); assert.deepEqual(calls[0].args.slice(0, 2), ['-i', '-x']);
    const file = calls[0].args[2];
    assert.ok(file.startsWith(dir + path.sep) && /\d{4}-\d{2}-\d{2}[\\/][0-9a-f]{8}\.png$/.test(file), file);
    assert.ok(calls[0].opts.timeout > 0);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600, '0600 depois de adotar');
    assert.ok(r.file === file && r.termId === 't1' && r.via === 'mac', 'sem prévia: devolve o arquivo e o alvo guardado');
    assert.equal(await mk(false).capture('t1'), null, 'Esc: sem arquivo, nada acontece');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Mac: arquivo que não é imagem é apagado e recusado', async () => {
  const dir = tmp();
  try {
    const sh = new S.ScreenShot({ win: false, reserve: () => attachments.reserve(dir), adopt: attachments.adopt,
      exec: (_b, args, _o, cb) => { fs.writeFileSync(args[2], 'não sou png'); setImmediate(cb); return {}; } });
    let f = null; sh.reserve = () => (f = attachments.reserve(dir));
    await assert.rejects(sh.capture('t1'), /imagem válida/);
    assert.ok(!fs.existsSync(f));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Windows plano B: abre a Ferramenta de Captura e salva o recorte em anexos/, sem prévia', async () => {
  const dir = tmp(); const clip = fakeClip('velha'); const opened = [];
  try {
    const sh = new S.ScreenShot({ win: true, clipboard: clip, save: (buf) => attachments.save(dir, buf), native: () => true,
      overlay: { pick: async () => { throw new Error('o overlay não deve abrir no plano B'); }, abort() {} },
      openExternal: async (u) => { opened.push(u); setTimeout(() => { clip.img = 'recorte'; }, 50); } });
    clip.readImage = ((orig) => () => { const i = orig(); i.getSize = () => ({ width: 10, height: 10 }); i.resize = () => ({ toBitmap: () => Buffer.from(String(i.id)) }); return i; })(clip.readImage);
    const r = await sh.capture('t9');
    assert.deepEqual(opened, ['ms-screenclip:']);
    assert.equal(r.termId, 't9'); assert.ok(fs.existsSync(r.file)); assert.equal(fs.statSync(r.file).mode & 0o777, 0o600); assert.equal(r.via, 'win');
    assert.equal(sh.pending, undefined, 'nada fica pendente: não existe mais prévia');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('recorte próprio é o padrão: PNG recortado vai para anexos/ e o alvo é o guardado no clique', async () => {
  const dir = tmp();
  try {
    const overlay = { pick: async () => ({ png: PNG, width: 320, height: 200 }), abort() {} };
    const sh = new S.ScreenShot({ win: false, overlay, save: (b) => attachments.save(dir, b) });
    const r = await sh.capture('termo-do-clique');
    assert.equal(r.termId, 'termo-do-clique'); assert.equal(r.width, 320); assert.equal(r.via, 'overlay');
    assert.ok(r.file.startsWith(dir) && fs.existsSync(r.file) && (fs.statSync(r.file).mode & 0o777) === 0o600);
    // cancelou (Esc / clique sem arrastar): nada é salvo
    const none = new S.ScreenShot({ win: false, overlay: { pick: async () => null, abort() {} }, save: () => { throw new Error('não podia salvar'); } });
    assert.equal(await none.capture('t'), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Mac sem permissão (getSources rejeita): cai no screencapture, também sem prévia; outro erro não cai', async () => {
  const dir = tmp(); const calls = [];
  try {
    const noPerm = { pick: async () => { const e = new Error('sem permissão'); e.code = 'NO_SOURCES'; throw e; }, abort() {} };
    const sh = new S.ScreenShot({ win: false, overlay: noPerm, reserve: () => attachments.reserve(dir), adopt: attachments.adopt,
      exec: (bin, args, _o, cb) => { calls.push(bin); fs.writeFileSync(args[2], PNG); setImmediate(cb); return { kill() {} }; } });
    const r = await sh.capture('t1');
    assert.deepEqual(calls, ['/usr/sbin/screencapture']); assert.equal(r.via, 'mac'); assert.ok(fs.existsSync(r.file));
    const other = new S.ScreenShot({ win: false, overlay: { pick: async () => { throw new Error('quebrou'); }, abort() {} }, exec: () => { throw new Error('não podia chamar'); } });
    await assert.rejects(other.capture('t1'), /quebrou/);
    assert.equal(other.busy, false, 'a trava solta mesmo com erro');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('um recorte por vez; cancelar para o overlay, a vigia e o seletor; nada fica retido', async () => {
  let release; let aborted = 0;
  const overlay = { pick: () => new Promise((res) => { release = res; }), abort() { aborted++; release(null); } };
  const sh = new S.ScreenShot({ win: false, overlay, save: () => { throw new Error('nada a salvar'); } });
  const first = sh.capture('t');
  await assert.rejects(sh.capture('t'), (e) => e.code === 'BUSY');
  sh.abort(); assert.equal(aborted, 1); assert.equal(await first, null);
  assert.equal(sh.busy, false); assert.equal(sh.watch, null); assert.equal(sh.child, null);
  assert.equal(sh.pending, undefined); assert.equal(sh.take, undefined, 'sem prévia pendente: take/discard/dropAll saíram');
});
