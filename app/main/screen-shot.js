// Recorte de tela → terminal (v0.9, E1). A imagem nunca passa pela Área de Trabalho: vai direto para
// <dados>/anexos/AAAA-MM-DD/<id>.png (0600, limpeza de 14 dias) e o caminho é colado, SEM Enter e SEM prévia, no terminal
// que estava em foco no MOMENTO do clique (guardado em capture(termId); mudar de foco durante o recorte não muda o alvo).
//  · Padrão (Mac e Windows): recorte próprio — snip-overlay.js congela cada monitor, a pessoa arrasta, sai o PNG recortado.
//  · Mac sem permissão de Gravação de Tela (getSources rejeita): cai no seletor do sistema, /usr/sbin/screencapture -i -x.
//  · Windows, plano B (Ajustes → "Usar a Ferramenta de Captura do Windows"): abre ms-screenclip: e vigia a área de
//    transferência por até 30 s, com UM timer, comparando com a imagem que já estava lá.
// Quem cola e registra o "Desfazer" é o index.js (precisa do terminal); aqui só sai o arquivo.
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { imageSize } = require('./attachments');
const MAX_PIXELS = 50 * 1000 * 1000;

const SCREENCAPTURE = '/usr/sbin/screencapture';
const SCREENCLIP_URI = 'ms-screenclip:';
const MAC_TIMEOUT_MS = 3 * 60 * 1000;
const WATCH_MS = 30000;
const TICK_MS = 700;               // ≥ 700 ms: a vigia não fica decodificando imagem sem parar

function bad(msg, code = 'INVALID') { const e = new Error(msg); e.code = code; return e; }

function macArgs(file) { return ['-i', '-x', file]; }

// impressão digital barata de uma imagem (tamanho + miniatura 32×32): "é outra imagem?" sem guardar a imagem
function fingerprint(img) {
  if (!img || img.isEmpty()) return null;
  const s = img.getSize();
  return `${s.width}x${s.height}:` + crypto.createHash('sha1').update(img.resize({ width: 32, height: 32 }).toBitmap()).digest('hex');
}

// assinatura BARATA do que está na área de transferência, sem decodificar imagem: lista de formatos + resumo dos bytes
// PNG (comprimidos) quando o programa que copiou registrou o formato "PNG" (a Ferramenta de Captura registra)
function cheapSig(clipboard) {
  let formats = ''; try { formats = clipboard.availableFormats().join('|'); } catch {}
  let png = null; try { png = clipboard.readBuffer ? clipboard.readBuffer('PNG') : null; } catch {}
  const has = !!(png && png.length);
  const digest = has ? `${png.length}:` + crypto.createHash('sha1').update(png.subarray(0, 65536)).update(png.subarray(Math.max(0, png.length - 65536))).digest('hex') : '';
  return { sig: `${formats}#${digest}`, png: has ? png : null, image: /image\//i.test(formats) || has };
}
const tooBig = (d) => !!d && d.width * d.height > MAX_PIXELS;

// vigia a área de transferência até chegar uma imagem DIFERENTE da que estava antes (ou estourar o prazo)
// → { promise: Promise<NativeImage|null>, cancel() }. Um único timer; para ao achar, ao estourar ou ao cancelar.
// Só decodifica quando a assinatura barata MUDA e há imagem. Exceção: sem o formato "PNG" para comparar e com a mesma
// lista de formatos de antes, decodifica a cada 3 voltas (~2 s) e compara a impressão digital com a de antes.
// Imagem acima de ~50 MP (pelo cabeçalho do PNG, ou pelo tamanho depois de decodificar) é ignorada.
// 1.0.5: snapshot() (opcional, async) → objeto com availableFormats/readBuffer/readImage. É o caminho do Electron 45.5,
// cuja área de transferência é assíncrona (app/main/clip.js). Sem snapshot, usa `clipboard` direto (API antiga e testes).
// Com snapshot, uma volta só começa quando a leitura anterior terminou.
function watchClipboard({ clipboard, snapshot = null, before = null, beforeFp, interval = TICK_MS, timeout = WATCH_MS, timers = { setInterval, clearInterval }, fp = fingerprint, now = Date.now }) {
  let timer = null, done = null, n = 0; let last = before; let reading = false;
  const t0 = now();
  const promise = new Promise((resolve) => {
    done = (v) => { if (timer) { timers.clearInterval(timer); timer = null; } const r = done; done = null; if (r) resolve(v); };
    const step = (clipboard) => {
      const decode = () => { let img; try { img = clipboard.readImage(); } catch { return null; } if (!img || img.isEmpty()) return null; try { if (tooBig(img.getSize())) return null; } catch {} return img; };
      n++;
      const c = cheapSig(clipboard);
      if (!c.image) { last = c.sig; return; }
      if (c.sig !== last) {
        last = c.sig;
        if (c.png && tooBig(imageSize(c.png))) return;          // gigante: nem decodifica
        const img = decode(); if (img) done(img);
        return;
      }
      if (c.png || n % 3) return;                                // mesma assinatura: nada novo
      if (beforeFp === undefined) { const b = decode(); beforeFp = b ? fp(b) : null; return; }   // só o caso sem "PNG"
      const img = decode(); const f = img && fp(img);
      if (f && f !== beforeFp) done(img);
    };
    timer = timers.setInterval(() => {
      if (!done) return;
      if (now() - t0 >= timeout) return done(null);
      if (!snapshot) return step(clipboard);
      if (reading) return;
      reading = true;
      Promise.resolve().then(snapshot).then((snap) => { reading = false; if (done) step(snap); }, () => { reading = false; });
    }, interval);
  });
  return { promise, cancel: () => { if (done) done(null); } };
}

class ScreenShot {
  // save(buf) → caminho · reserve() → caminho novo · adopt(file) → caminho|null
  // overlay.pick() → { png, width, height } | null · native() → true usa a ferramenta do sistema (plano B no Windows)
  // smokeImage() → PNG (só no smoke: nada de seletor de verdade nem área de transferência)
  constructor({ win = process.platform === 'win32', exec, openExternal, clipboard, snapshot = null, save, reserve, adopt, overlay = null, native = () => false, smokeImage = null, now = Date.now }) {
    Object.assign(this, { win, exec, openExternal, clipboard, snapshot, save, reserve, adopt, overlay, native, smokeImage, now });
    this.busy = false; this.watch = null; this.child = null;
  }

  // termId = terminal-alvo, guardado por quem chama NO CLIQUE. → { file, termId, width, height, kb, via } | null (cancelou)
  async capture(termId) {
    if (this.busy) throw bad('já tem um recorte em andamento', 'BUSY');
    this.busy = true;
    const t0 = this.now();
    try {
      let file = null, width = 0, height = 0, via = 'overlay', why = null;
      if (this.smokeImage) { file = this.save(await this.smokeImage()); via = 'smoke'; }
      else if (this.overlay && !(this.win && this.native())) {
        try {
          const r = await this.overlay.pick();
          if (r) { file = this.save(r.png); width = r.width; height = r.height; }
        } catch (e) {
          // sem permissão / sem monitor capturável → ferramenta do sistema (ainda sem prévia)
          if (e && e.code === 'NO_SOURCES') { why = e.message; via = this.win ? 'win' : 'mac';   // v1.0 win: a tela fica sabendo por que não foi o recorte da Bancada
             file = this.win ? await this._win() : await this._mac(); }
          else throw e;
        }
      } else { via = this.win ? 'win' : 'mac'; file = this.win ? await this._win() : await this._mac(); }
      if (!file) return null;
      let size = 0; try { size = fs.statSync(file).size; } catch {}
      return { file, termId, width, height, kb: Math.round(size / 1024), via, why, ms: this.now() - t0 };
    } finally { this.busy = false; this.watch = null; this.child = null; }
  }

  _mac() {
    const file = this.reserve();
    return new Promise((resolve, reject) => {
      this.child = this.exec(SCREENCAPTURE, macArgs(file), { timeout: MAC_TIMEOUT_MS }, () => {
        // Esc no seletor = sai sem arquivo; o código de saída não importa, só o arquivo
        try { resolve(this.adopt(file)); } catch (e) { reject(e); }
      });
    });
  }

  async _win() {
    // sem decodificar a imagem que já estava lá — exceto se não houver o formato "PNG" para comparar (uma vez só)
    const cb0 = this.snapshot ? await this.snapshot() : this.clipboard;   // 1.0.5: foto assíncrona no Electron 45.5
    const c0 = cheapSig(cb0);
    let beforeFp = null;
    if (c0.image && !c0.png) { try { const img = cb0.readImage(); beforeFp = img && !img.isEmpty() && !tooBig(img.getSize()) ? fingerprint(img) : null; } catch {} }
    this.watch = watchClipboard({ clipboard: this.clipboard, snapshot: this.snapshot, before: c0.sig, beforeFp });
    try { await this.openExternal(SCREENCLIP_URI); } catch (e) { this.watch.cancel(); throw bad('não deu para abrir a Ferramenta de Captura: ' + e.message); }
    const img = await this.watch.promise;
    return img ? this.save(img.toPNG()) : null;
  }

  // para o que estiver esperando (overlay, vigia do Windows ou seletor do Mac)
  abort() {
    if (this.overlay) this.overlay.abort();
    if (this.watch) this.watch.cancel();
    if (this.child) { try { this.child.kill(); } catch {} }
    return true;
  }
}

module.exports = { ScreenShot, watchClipboard, fingerprint, cheapSig, macArgs, SCREENCAPTURE, SCREENCLIP_URI, WATCH_MS, TICK_MS };
