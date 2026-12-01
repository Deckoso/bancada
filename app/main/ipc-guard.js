// Quem pode falar com o processo principal (v1.0 perm, E3/T3.6): além de a URL do quadro ser de uma página nossa
// (isOurUrl), confere QUEM mandou: o quadro tem de ser o principal da página (nada de iframe) e a página tem de estar numa janela
// da Bancada (BrowserWindow). Um webContents solto (webview, janela de prévia, quadro filho) nunca é aceito, mesmo com URL file://.
'use strict';

// event: o do ipcMain · isOurUrl(url) · windowOf(webContents) => BrowserWindow | null
function frameOk(event, { isOurUrl, windowOf }) {
  try {
    const frame = event && event.senderFrame; const wc = event && event.sender;
    if (!frame || !wc || !isOurUrl(frame.url)) return false;
    if (frame !== wc.mainFrame) return false;                       // iframe: não
    if (!isOurUrl(wc.getURL())) return false;                       // a página de cima também é nossa
    const win = windowOf(wc);
    return !!win && !(typeof win.isDestroyed === 'function' && win.isDestroyed());
  } catch { return false; }
}

module.exports = { frameOk };
