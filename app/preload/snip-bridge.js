// Ponte mínima da janela de recorte (v0.9): só 3 coisas — receber a imagem congelada, entregar o retângulo, cancelar.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
let once = false;
contextBridge.exposeInMainWorld('snipBridge', {
  onInit: (fn) => { if (once) return; once = true; ipcRenderer.once('snip:init', (_e, p) => { try { fn(p); } catch (e) { console.error(e); } }); },
  done: (p) => ipcRenderer.send('snip:done', p),
  cancel: () => ipcRenderer.send('snip:cancel'),
});
