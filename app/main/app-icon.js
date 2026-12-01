// Ícone da Bancada escolhido nos Ajustes (v0.9).
// O ícone do pacote (Finder/Launchpad) NÃO é tocado: mexer dentro do .app quebraria a assinatura e o atualizador, que
// confere a identidade do app. A escolha vale em tempo de execução: Mac → ícone do Dock (app.dock.setIcon);
// Windows → ícone das janelas na barra de tarefas (win.setIcon). Fica guardada no kv ('app_icon') e é reaplicada ao abrir.
// O renderer só manda um ID; o caminho do arquivo sai SEMPRE da lista branca daqui.
'use strict';
const path = require('path');

const PADRAO = 'padrao';
const ESTILOS = [
  { id: 'preto-quadrado', nome: 'Preto quadrado' },
  { id: 'preto-circulo', nome: 'Preto redondo' },
  { id: 'branco-quadrado', nome: 'Branco quadrado' },
  { id: 'branco-circulo', nome: 'Branco redondo' },
  { id: 'transparente', nome: 'Só o logo' },
  { id: 'transparente-contorno', nome: 'Logo com brilho' },
];
const IDS = new Set(ESTILOS.map(e => e.id));
const bad = (msg) => Object.assign(new Error(msg), { code: 'INVALID' });

class AppIcon {
  // dir: pasta dos PNGs · defaultWin: PNG que a janela do Windows usa sem escolha · kv: { get, set }
  // nativeImage/dock/windows: do Electron (injetados para teste); dock é null fora do Mac
  constructor({ dir, defaultWin, kv, nativeImage, dock = null, windows = () => [], isWin = false, log = null }) {
    this.dir = dir; this.defaultWin = defaultWin; this.kv = kv; this.nativeImage = nativeImage; this.dock = dock;
    this.windows = windows; this.isWin = isWin; this.log = log;
  }
  list() { return ESTILOS.map(e => ({ ...e, file: `assets/icones/${e.id}.png` })); }
  current() { const id = this.kv.get('app_icon', PADRAO); return IDS.has(id) ? id : PADRAO; }
  pathOf(id) { return IDS.has(id) ? path.join(this.dir, `${id}.png`) : null; }
  // arquivo para uma janela nova do Windows (o createMain usa)
  windowIcon() { return this.pathOf(this.current()) || this.defaultWin; }
  // escolhe, guarda e aplica na hora
  set(id) {
    if (id !== PADRAO && !IDS.has(id)) throw bad('ícone desconhecido');
    this.kv.set('app_icon', id);
    this.apply();
    return this.current();
  }
  apply() {
    const id = this.current();
    try {
      if (this.dock) {
        // Mac: null devolve o ícone do pacote (Finder/Launchpad)
        if (id === PADRAO) this.dock.setIcon(null);
        else { const img = this.nativeImage.createFromPath(this.pathOf(id)); if (img.isEmpty()) throw new Error('imagem vazia'); this.dock.setIcon(img); }
      }
      if (this.isWin) for (const w of this.windows()) { try { if (w && !w.isDestroyed()) w.setIcon(this.windowIcon()); } catch {} }
    } catch (e) { if (this.log) this.log.warn('ícone', e.message); }
  }
}

module.exports = { AppIcon, ESTILOS, PADRAO, IDS };
