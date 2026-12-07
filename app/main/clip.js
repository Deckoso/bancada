'use strict';
// 1.0.5 copiar/colar: adaptador da área de transferência. O Electron 45.5 trocou a API do processo principal pela
// assíncrona, no molde da web: readText()/writeText() devolvem Promise, read() devolve ClipboardItem[], write() recebe
// ClipboardItem[]; readImage/writeImage/availableFormats/readBuffer SUMIRAM. O código antigo quebrava calado: colar
// print no terminal ("clipboard.readImage is not a function"), a vigia do recorte pelo plano B do Windows e o Ctrl+C.
// Aqui as duas APIs funcionam: com a antiga (readImage existe) tudo passa direto; com a nova, lemos uma vez e montamos
// uma "foto" com a cara da API antiga (availableFormats/readBuffer('PNG')/readImage), para o resto do código não mudar.
const isLegacy = (cb) => !!cb && typeof cb.readImage === 'function';

async function readText(cb) {
  try { return String((await cb.readText()) || ''); } catch { return ''; }
}
async function writeText(cb, text) { await cb.writeText(String(text)); }

// foto do conteúdo atual → { availableFormats(), readBuffer('PNG'), readImage() } (síncronos sobre o que foi lido)
async function snapshot(cb, nativeImage) {
  if (isLegacy(cb)) return cb;
  let items = []; try { items = (await cb.read()) || []; } catch {}
  const types = [...new Set(items.flatMap(i => (i && i.types) || []))];
  let png = null;
  const it = items.find(i => ((i && i.types) || []).some(t => /^image\//i.test(t)));
  if (it) {
    const ty = it.types.find(t => /^image\/png$/i.test(t)) || it.types.find(t => /^image\//i.test(t));
    try {
      const blob = await it.getType(ty);
      let buf = Buffer.from(await blob.arrayBuffer());
      if (buf.length && !/^image\/png$/i.test(ty)) buf = nativeImage.createFromBuffer(buf).toPNG();   // jpeg/tiff → png
      png = buf.length ? buf : null;
    } catch {}
  }
  let img = null;
  return {
    availableFormats: () => types,
    readBuffer: (f) => (f === 'PNG' && png ? png : Buffer.alloc(0)),
    readImage: () => (img = img || (png ? nativeImage.createFromBuffer(png) : nativeImage.createEmpty())),
  };
}

// PNG da imagem que está na área de transferência, ou null
async function readPng(cb, nativeImage) {
  const s = await snapshot(cb, nativeImage);
  const im = s.readImage();
  return im && !im.isEmpty() ? im.toPNG() : null;
}

async function writePng(cb, { nativeImage, ClipboardItem }, buf) {
  if (isLegacy(cb)) { cb.writeImage(nativeImage.createFromBuffer(buf)); return; }
  await cb.write([new ClipboardItem({ 'image/png': new Blob([buf], { type: 'image/png' }) })]);
}

module.exports = { isLegacy, readText, writeText, snapshot, readPng, writePng };
