// Gesto do 🎤 (v0.9, E2): máquina de estados PURA (sem DOM, sem relógio) — idle → holding → locked → sending | cancelled.
// Feita do zero para a Bancada; a tela (voice-ui.js) só traduz Pointer Events/teclado em chamadas daqui e pinta o resultado.
//  · segurando: arrastar ≥ LOCK_PX para CIMA trava (o cadeado fecha na hora; depois pode soltar);
//  · arrastar ≥ CANCEL_PX para a ESQUERDA arma o cancelamento; só cancela se soltar ainda armado. Histerese: desarma só
//    abaixo de CANCEL_PX − HYST_PX, para o dedo tremendo na linha não ficar ligando e desligando a lixeira;
//  · diagonal: se as duas distâncias passam, o cadeado vence (é a ação que não perde áudio);
//  · soltar rápido (< TAP_MS) = toque: grava até o próximo toque (mesmo estado "travado");
//  · teclado (sem ponteiro): segurar o atalho grava; ↑ trava (lock()); Esc cancela (cancel()).
// Limites (limits): 60 s segurando; 5 min travado, com aviso aos 4:30.
'use strict';
(function (root) {
  const LOCK_PX = 60, CANCEL_PX = 100, HYST_PX = 12, TAP_MS = 350;
  const HOLD_MAX_S = 60, LOCK_MAX_S = 300, WARN_S = 270;
  const clamp01 = (n) => Math.max(0, Math.min(1, n));
  const ok = (n) => typeof n === 'number' && Number.isFinite(n);

  function create() {
    const g = { state: 'idle', by: null, ox: 0, oy: 0, dx: 0, dy: 0, armed: false };

    // by: 'pointer' | 'key'
    g.press = (x, y, by = 'pointer') => {
      if (g.state !== 'idle') return false;
      Object.assign(g, { state: 'holding', by, ox: ok(x) ? x : 0, oy: ok(y) ? y : 0, dx: 0, dy: 0, armed: false });
      return true;
    };

    // → 'lock' | 'arm' | 'disarm' | null
    g.move = (x, y) => {
      if (g.state !== 'holding' || g.by !== 'pointer' || !ok(x) || !ok(y)) return null;
      g.dx = g.ox - x; g.dy = g.oy - y;               // positivo = para a esquerda / para cima
      if (g.dy >= LOCK_PX) { g.state = 'locked'; g.armed = false; return 'lock'; }
      if (!g.armed && g.dx >= CANCEL_PX) { g.armed = true; return 'arm'; }
      if (g.armed && g.dx < CANCEL_PX - HYST_PX) { g.armed = false; return 'disarm'; }
      return null;
    };

    // soltar o botão/tecla. heldMs = quanto tempo ficou apertado. → 'send' | 'cancel' | 'lock' | null
    // canSend=false (o microfone ainda está abrindo): não há o que enviar, então soltar vira "gravar até o próximo toque"
    g.release = (heldMs, canSend = true) => {
      if (g.state !== 'holding') return null;         // travado/enviando: soltar não muda nada
      if (g.armed) { g.state = 'cancelled'; return 'cancel'; }
      if (!canSend || (ok(heldMs) && heldMs < TAP_MS)) { g.state = 'locked'; return 'lock'; }
      g.state = 'sending'; return 'send';
    };

    g.lock = () => { if (g.state !== 'holding') return false; g.state = 'locked'; g.armed = false; return true; };       // ↑
    g.cancel = () => { if (g.state !== 'holding' && g.state !== 'locked') return false; g.state = 'cancelled'; g.armed = false; return true; };   // Esc / Descartar
    g.send = () => { if (g.state !== 'holding' && g.state !== 'locked') return false; g.state = 'sending'; return true; };                      // Enviar / limite
    g.reset = () => { Object.assign(g, { state: 'idle', by: null, dx: 0, dy: 0, armed: false }); };

    // quanto falta para cada ação (0..1), para a animação: o cadeado sobe, a lixeira abre
    g.progress = () => (g.state === 'holding' ? { lock: clamp01(g.dy / LOCK_PX), cancel: clamp01(g.dx / CANCEL_PX), armed: g.armed } : { lock: g.state === 'locked' ? 1 : 0, cancel: 0, armed: false });
    return g;
  }

  // teto por estado, em segundos de gravação
  function limits(state, seconds) {
    if (state === 'holding') return { max: HOLD_MAX_S, warn: false, expired: seconds >= HOLD_MAX_S };
    if (state === 'locked') return { max: LOCK_MAX_S, warn: seconds >= WARN_S && seconds < LOCK_MAX_S, expired: seconds >= LOCK_MAX_S };
    return { max: 0, warn: false, expired: false };
  }

  const api = { create, limits, LOCK_PX, CANCEL_PX, HYST_PX, TAP_MS, HOLD_MAX_S, LOCK_MAX_S, WARN_S };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.VoiceGesture = api;
})(typeof window !== 'undefined' ? window : this);
