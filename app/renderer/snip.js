// Janela de recorte (v0.9, E1): mostra a imagem congelada do monitor, deixa arrastar um retângulo e devolve
// { sel, view } ao processo principal, que recorta em pixels físicos. Esc, botão direito ou clique sem arrastar cancelam.
// Um único resultado por janela (a trava `sent` impede reenvio); nenhum timer, nenhum laço.
'use strict';
(function () {
  const MIN = 6;                      // px de tela: menos que isso é clique
  const $ = (id) => document.getElementById(id);
  const frozen = $('frozen'), veil = $('veil'), box = $('box'), measure = $('measure'), hint = $('hint');
  let rx = 1, ry = 1, sent = false, start = null, cur = null;

  const finish = (fn) => { if (sent) return; sent = true; fn(); };
  const cancel = () => finish(() => window.snipBridge.cancel());

  function rectOf(a, b) { return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }; }
  function paint() {
    const r = rectOf(start, cur);
    box.style.display = 'block';
    box.style.left = r.x + 'px'; box.style.top = r.y + 'px'; box.style.width = r.w + 'px'; box.style.height = r.h + 'px';
    measure.textContent = `${Math.round(r.w * rx)} × ${Math.round(r.h * ry)} px`;
    measure.style.display = 'block';
    const below = r.y + r.h + 30 < window.innerHeight;
    measure.style.left = Math.min(r.x, window.innerWidth - 130) + 'px';
    measure.style.top = (below ? r.y + r.h + 6 : Math.max(4, r.y - 28)) + 'px';
  }

  window.addEventListener('pointerdown', (e) => {
    if (sent) return;
    if (e.button !== 0) { cancel(); return; }
    start = cur = { x: e.clientX, y: e.clientY };
    try { document.documentElement.setPointerCapture(e.pointerId); } catch {}
    veil.style.display = 'none'; hint.classList.add('off');   // a película passa a ser a sombra do próprio retângulo
  });
  window.addEventListener('pointermove', (e) => { if (!start || sent) return; cur = { x: e.clientX, y: e.clientY }; paint(); });
  window.addEventListener('pointerup', (e) => {
    if (!start || sent) return;
    cur = { x: e.clientX, y: e.clientY };
    const r = rectOf(start, cur);
    if (r.w < MIN || r.h < MIN) { cancel(); return; }
    finish(() => window.snipBridge.done({ sel: r, view: { w: window.innerWidth, h: window.innerHeight } }));
  });
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); cancel(); } }, true);
  window.addEventListener('contextmenu', (e) => { e.preventDefault(); cancel(); });

  window.snipBridge.onInit((p) => {
    rx = p.thumbW / Math.max(1, window.innerWidth); ry = p.thumbH / Math.max(1, window.innerHeight);   // px físicos por px de tela, só para a medida mostrada
    frozen.src = p.dataUrl;
  });
})();
