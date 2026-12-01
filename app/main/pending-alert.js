// Não perder aprovação (v1.0 perm, E3/T3.5, vontade 1a): quando o Claude está PARADO esperando você (pedido de permissão, cartão de
// pergunta ou lista, plano para aprovar) e você não está olhando a Bancada, ela chama sua atenção sem ser escandalosa e sem se repetir
// sem fim:
//   - selo com a contagem no ícone (Dock no Mac; sobreposição na barra de tarefas no Windows), sempre que houver algo esperando;
//   - pedido NOVO: o Dock pula (Mac, "critical": até você voltar à Bancada) / a barra de tarefas pisca (Windows);
//   - enquanto nada for respondido: o mesmo aviso se repete a cada 2 minutos, com notificação do sistema (sem som, a menos que a
//     pessoa ligue "repetir com som" nos Ajustes). UM temporizador só, que existe apenas enquanto há algo esperando;
//   - com a janela à vista e em foco não faz nada além do selo; no Modo foco só o selo (o Modo foco continua mandando).
// Fontes: o que a fila de atenção já junta (permissões + cartões + "esperando você" sem cartão). Sem porta, sem laço: roda a cada mudança.
'use strict';

const REPEAT_MS = 2 * 60 * 1000;

class PendingAlert {
  // count() => número de coisas esperando · dock: app.dock (Mac) ou null · win: () => BrowserWindow | null · focused() => janela à vista e em foco
  // focusMode() · sound() · notify({ title, body, silent }) · badgeImage(n) => Promise<NativeImage|null> (Windows) · isWin
  constructor({ count, dock = null, win = () => null, isWin = false, focused = () => false, focusMode = () => false, sound = () => false,
    notify = () => {}, badgeImage = async () => null, repeatMs = REPEAT_MS, setIntervalFn = setInterval, clearIntervalFn = clearInterval } = {}) {
    Object.assign(this, { count, dock, win, isWin, focused, focusMode, sound, notify, badgeImage, repeatMs, setIntervalFn, clearIntervalFn });
    this.n = 0; this.timer = null; this.bounceId = null; this.gen = 0;
  }

  // chamado a cada mudança das fontes (e quando a janela ganha foco)
  update() {
    const n = Math.max(0, Math.min(99, Number(this.count()) || 0));
    const more = n > this.n; const was = this.n;
    this.n = n;
    this.paintBadge(n);
    if (n === 0) { this.stopTimer(); this.calm(); return; }
    if (!this.timer) { this.timer = this.setIntervalFn(() => this.tick(), this.repeatMs); if (this.timer && this.timer.unref) this.timer.unref(); }
    if (more || was === 0) this.alert(false);
  }

  tick() {
    const n = Math.max(0, Number(this.count()) || 0);
    if (n === 0) { this.n = 0; this.paintBadge(0); this.stopTimer(); this.calm(); return; }
    this.n = Math.min(99, n);
    this.alert(true);
  }

  alert(repeat) {
    if (this.focused() || this.focusMode()) return;
    if (this.dock) { try { if (this.bounceId != null) this.dock.cancelBounce(this.bounceId); this.bounceId = this.dock.bounce('critical'); } catch {} }
    const w = this.win(); if (this.isWin && w && !w.isDestroyed()) { try { w.flashFrame(true); } catch {} }
    if (repeat) {
      const n = this.n;
      this.notify({ title: 'Bancada: tem coisa esperando você', body: n === 1 ? 'Um pedido da IA está parado esperando a sua resposta.' : `${n} pedidos da IA estão parados esperando a sua resposta.`, silent: !this.sound() });
    }
  }

  calm() {
    if (this.dock && this.bounceId != null) { try { this.dock.cancelBounce(this.bounceId); } catch {} this.bounceId = null; }
    const w = this.win(); if (this.isWin && w && !w.isDestroyed()) { try { w.flashFrame(false); } catch {} }
  }

  paintBadge(n) {
    if (this.dock) { try { this.dock.setBadge(n ? String(n) : ''); } catch {} return; }
    if (!this.isWin) return;
    const my = ++this.gen;
    const w = this.win(); if (!w || w.isDestroyed()) return;
    if (!n) { try { w.setOverlayIcon(null, ''); } catch {} return; }
    Promise.resolve(this.badgeImage(n)).then((img) => {
      if (my !== this.gen) return;                       // chegou outra mudança enquanto a imagem era feita
      const ww = this.win(); if (!ww || ww.isDestroyed()) return;
      try { ww.setOverlayIcon(img || null, n === 1 ? '1 pedido esperando você' : `${n} pedidos esperando você`); } catch {}
    }, () => {});
  }

  stopTimer() { if (this.timer) { this.clearIntervalFn(this.timer); this.timer = null; } }
  stop() { this.stopTimer(); this.calm(); this.paintBadge(0); }
}

module.exports = { PendingAlert, REPEAT_MS };
