// Recorte próprio (v0.9, E1): congela cada monitor numa janela sem moldura, deixa arrastar um retângulo e devolve o PNG
// recortado em pixels físicos. Nada de seletor do sistema: igual no Mac e no Windows.
//  1. desktopCapturer.getSources por monitor, no tamanho FÍSICO (size × scaleFactor). Sem permissão de Gravação de Tela
//     (Mac) o getSources rejeita → erro NO_SOURCES e quem chamou cai no plano B.
//  2. uma janela por monitor (transparente, sem moldura, no topo em nível screen-saver) mostrando a imagem congelada.
//  3. arrastar + soltar → recorta a imagem original (nativeImage.crop) → PNG. Esc / clique sem arrastar / 2 min = null.
// Memória: as imagens só existem durante o pick(); no fim todas as janelas são destruídas e as referências soltas.
// Um pick por vez (quem chama tem a trava busy). Um único timer (prazo), sempre parado no fim.
'use strict';
const { physicalRect, fitMaxSide, physicalSize, sourceFor, MAX_SIDE } = require('./snip-core');

const DEADLINE_MS = 2 * 60 * 1000;
const JPEG_QUALITY = 88;

function bad(msg, code = 'INVALID') { const e = new Error(msg); e.code = code; return e; }

class SnipOverlay {
  // electron = { BrowserWindow, screen, desktopCapturer, ipcMain } · source(displays) opcional (smoke): → [{ display, image }]
  constructor({ electron, preload, page, source = null, platform = process.platform, deadlineMs = DEADLINE_MS, timers = { setTimeout, clearTimeout } }) {
    Object.assign(this, { electron, preload, page, source, platform, deadlineMs, timers });
    this.wins = []; this.running = false; this._cancel = null;
  }

  windows() { return this.wins.filter(w => !w.isDestroyed()); }
  abort() { if (this._cancel) this._cancel(); return true; }

  // → { png: Buffer, width, height } | null (cancelou)
  async pick() {
    if (this.running) throw bad('já tem um recorte em andamento', 'BUSY');
    this.running = true;
    let entries = [];          // { display, image, win }
    let timer = null, onDone = null, onCancel = null, onClosed = null;
    try {
      const { screen, ipcMain } = this.electron;
      const displays = screen.getAllDisplays();
      const grabbed = this.source ? await this.source(displays) : await this._grab(displays);
      entries = grabbed.map(g => ({ display: g.display, image: g.image, win: null }));
      if (!entries.length) throw bad('nenhum monitor capturado', 'NO_SOURCES');

      let settle; const result = new Promise((res) => { settle = res; });
      let settled = false;
      const finish = (v) => { if (settled) return; settled = true; settle(v); };   // um só resultado: evento repetido não reprocessa
      this._cancel = () => finish(null);

      const byWc = (wc) => entries.find(e => e.win && !e.win.isDestroyed() && e.win.webContents === wc);
      onDone = (ev, p) => {
        const en = byWc(ev.sender); if (!en || settled) return;
        const rect = physicalRect(p && p.sel, p && p.view, en.image.getSize());
        if (!rect) return finish(null);
        try {
          let img = en.image.crop(rect);
          const fit = fitMaxSide(rect.width, rect.height, MAX_SIDE);
          if (fit.scaled) img = img.resize({ width: fit.width, height: fit.height, quality: 'best' });
          finish({ png: img.toPNG(), width: fit.width, height: fit.height });
        } catch (e) { finish(null); }
      };
      onCancel = (ev) => { if (byWc(ev.sender)) finish(null); };
      ipcMain.on('snip:done', onDone); ipcMain.on('snip:cancel', onCancel);

      // janelas (todas escondidas até carregar; só então aparecem juntas)
      await Promise.all(entries.map((en) => this._open(en, () => finish(null))));
      if (settled) return await result;
      onClosed = () => { if (!this.windows().length) finish(null); };
      for (const en of entries) en.win.on('closed', onClosed);
      timer = this.timers.setTimeout(() => finish(null), this.deadlineMs);
      this._showAll(entries);
      return await result;
    } finally {
      if (timer) this.timers.clearTimeout(timer);
      const { ipcMain } = this.electron;
      if (onDone) ipcMain.removeListener('snip:done', onDone);
      if (onCancel) ipcMain.removeListener('snip:cancel', onCancel);
      for (const en of entries) { if (en.win && !en.win.isDestroyed()) { try { en.win.destroy(); } catch {} } en.image = null; en.win = null; }
      entries.length = 0; this.wins = []; this._cancel = null; this.running = false;
    }
  }

  // uma captura por monitor, no tamanho físico dele (monitores do mesmo tamanho dividem a chamada)
  async _grab(displays) {
    const { desktopCapturer } = this.electron;
    const out = []; const bySize = new Map();
    displays.forEach((d, i) => { const s = physicalSize(d); const k = `${s.width}x${s.height}`; if (!bySize.has(k)) bySize.set(k, { s, list: [] }); bySize.get(k).list.push({ d, i }); });
    for (const { s, list } of bySize.values()) {
      let sources;
      try { sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: s, fetchWindowIcons: false }); }
      catch (e) { throw bad('sem permissão para capturar a tela: ' + (e && e.message), 'NO_SOURCES'); }
      for (const { d, i } of list) {
        const src = sourceFor(sources, d, i, displays);
        if (src && src.thumbnail && !src.thumbnail.isEmpty()) out.push({ display: d, image: src.thumbnail });
      }
      sources.length = 0;
    }
    if (out.length < displays.length) { out.length = 0; throw bad('não consegui capturar todos os monitores', 'NO_SOURCES'); }
    return out;
  }

  _open(en, onEsc) {
    const { BrowserWindow } = this.electron;
    const b = en.display.bounds; const mac = this.platform === 'darwin';
    const win = new BrowserWindow({
      x: b.x, y: b.y, width: b.width, height: b.height, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
      hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, focusable: true, enableLargerThanScreen: true, alwaysOnTop: true,
      ...(mac ? { type: 'panel' } : {}),
      webPreferences: { preload: this.preload, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false },
    });
    en.win = win; this.wins.push(win);
    win.setAlwaysOnTop(true, 'screen-saver');
    if (mac) { try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true }); } catch {} }
    // Esc vale em qualquer monitor, mesmo que a página ainda não tenha foco
    win.webContents.on('before-input-event', (ev, input) => { if (input.type === 'keyDown' && input.key === 'Escape') { ev.preventDefault(); onEsc(); } });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (ev) => ev.preventDefault());
    return new Promise((resolve) => {
      win.webContents.once('did-finish-load', () => {
        const size = en.image.getSize();
        // a imagem só serve de vitrine: JPEG leve; o recorte sai da original, sem perda
        const dataUrl = 'data:image/jpeg;base64,' + en.image.toJPEG(JPEG_QUALITY).toString('base64');
        win.webContents.send('snip:init', { dataUrl, thumbW: size.width, thumbH: size.height });
        resolve();
      });
      win.webContents.once('did-fail-load', () => resolve());
      win.loadFile(this.page);
    });
  }

  _showAll(entries) {
    const { screen } = this.electron;
    for (const en of entries) {
      const w = en.win; if (!w || w.isDestroyed()) continue;
      w.setBounds(en.display.bounds);
      w.showInactive ? w.showInactive() : w.show();
      // Windows com escala diferente por monitor: a 1ª posição pode sair escalada errado; confere uma vez e refaz
      const g = w.getBounds(), t = en.display.bounds;
      if (g.x !== t.x || g.y !== t.y || g.width !== t.width || g.height !== t.height) w.setBounds(t);
    }
    // o foco vai para o monitor onde está o mouse (é onde a pessoa vai arrastar)
    let at = entries[0];
    try { const pt = screen.getCursorScreenPoint(); const d = screen.getDisplayNearestPoint(pt); at = entries.find(e => e.display.id === d.id) || at; } catch {}
    if (at && at.win && !at.win.isDestroyed()) { try { at.win.focus(); } catch {} }
  }
}

module.exports = { SnipOverlay, DEADLINE_MS };
