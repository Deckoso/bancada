// v0.9 nível: ajuda por botão (nível iniciante) e balões de primeira vez.
// - UM elemento de dica reaproveitado (#help-tip), ouvintes delegados no document: nada por botão, nada em laço, e nenhum
//   evento é disparado daqui (não existe caminho de se re-capturar).
// - Intermediário: não faz nada (o `title` nativo dos botões continua valendo).
// - Balões de primeira vez: UM por vez, lembrados em seen_tips (não voltam); "Não mostrar dicas" liga tips_off.
'use strict';
(function () {
  const { h } = window.UI;
  const HT = window.HelpTexts;
  const SHOW_MS = 380;      // espera antes de abrir ao passar o mouse (não pisca ao atravessar a tela)
  const TOUCH_MS = 3500;    // no toque a dica some sozinha
  const MAX_MS = 12000;     // teto: nenhuma dica fica para sempre, mesmo se o botão sumir da tela

  let level = null, tipsOff = false; const seen = new Set();
  let host = null;          // { save(patch) → Promise } entregue pelo app.js
  let tipEl = null, current = null, showTimer = null, hideTimer = null;
  let balEl = null, balTip = null, tourTimer = null;

  const active = () => level === 'iniciante';
  const $ = (s) => document.querySelector(s);

  // ---------- dica de botão ----------
  function ensureTip() {
    if (tipEl) return tipEl;
    tipEl = h('div', { id: 'help-tip', class: 'help-tip hidden', role: 'tooltip' });
    document.body.appendChild(tipEl);
    return tipEl;
  }
  function place(el, anchor, gap) {
    const r = anchor.getBoundingClientRect(); const w = el.offsetWidth, hh = el.offsetHeight;
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    let top = r.bottom + gap; if (top + hh > vh - 6) top = Math.max(6, r.top - hh - gap);
    const left = Math.min(Math.max(6, r.left + r.width / 2 - w / 2), Math.max(6, vw - w - 6));
    el.style.top = `${Math.round(top)}px`; el.style.left = `${Math.round(left)}px`;
  }
  function hideTip() {
    clearTimeout(showTimer); clearTimeout(hideTimer); showTimer = hideTimer = null;
    if (tipEl) tipEl.classList.add('hidden');
    if (current) {
      current.removeAttribute('aria-describedby');
      if (current.dataset.helpTitle != null) { current.setAttribute('title', current.dataset.helpTitle); delete current.dataset.helpTitle; }
    }
    current = null;
  }
  function showTip(el, ms) {
    if (!active() || !el.isConnected) return;
    const text = HT.get(el.getAttribute('data-help'));
    if (!text) return;
    if (current && current !== el) hideTip();
    current = el;
    // o texto nativo (title) repetiria a dica: some enquanto ela está aberta
    if (el.hasAttribute('title')) { el.dataset.helpTitle = el.getAttribute('title'); el.removeAttribute('title'); }
    const t = ensureTip(); t.textContent = text; t.classList.remove('hidden');
    el.setAttribute('aria-describedby', 'help-tip');
    place(t, el, 8);
    clearTimeout(hideTimer); hideTimer = setTimeout(hideTip, ms || MAX_MS);
  }
  const target = (e) => (e.target && e.target.closest ? e.target.closest('[data-help]') : null);

  function bind() {
    document.addEventListener('pointerover', (e) => {
      if (!active() || e.pointerType === 'touch') return;
      const el = target(e); if (!el || el === current) return;
      clearTimeout(showTimer); showTimer = setTimeout(() => showTip(el), SHOW_MS);
    });
    document.addEventListener('pointerout', (e) => {
      const el = target(e); if (!el) return;
      if (e.relatedTarget && el.contains(e.relatedTarget)) return;
      clearTimeout(showTimer); showTimer = null; if (el === current) hideTip();
    });
    document.addEventListener('focusin', (e) => {
      if (!active()) return;
      const el = target(e); if (!el) return;
      let kb = true; try { kb = el.matches(':focus-visible'); } catch {}
      if (kb) showTip(el);
    });
    document.addEventListener('focusout', () => hideTip());
    document.addEventListener('pointerdown', (e) => {
      if (!active()) return;
      if (e.pointerType !== 'touch') { hideTip(); return; }
      const el = target(e);
      if (el && !el.classList.contains('pane-mic')) showTip(el, TOUCH_MS);   // o 🎤 é gesto de segurar: a dica não fica por cima
    }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { hideTip(); } });
    document.addEventListener('scroll', hideTip, true);
    window.addEventListener('blur', hideTip);
    window.addEventListener('resize', () => { hideTip(); if (balEl && !balEl.classList.contains('hidden') && balTip) { const a = $(balTip.anchor); if (a) place(balEl, a, 12); } });
  }

  // ---------- balões de primeira vez ----------
  function visible(sel) {
    const a = $(sel); if (!a) return null;
    const r = a.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? a : null;
  }
  function hideBalloon() { if (balEl) balEl.classList.add('hidden'); balTip = null; }
  function persist(patch) { if (host && host.save) host.save(patch).catch(() => {}); }
  function showBalloon(tip, anchor) {
    if (!balEl) {
      balEl = h('div', { id: 'help-balloon', class: 'help-balloon hidden', role: 'dialog', 'aria-live': 'polite', 'aria-label': 'Dica' });
      document.body.appendChild(balEl);
    }
    balTip = tip;
    balEl.replaceChildren(
      h('strong', { text: tip.title }),
      h('p', { text: HT.get(tip.text) }),
      h('div', { class: 'row end' },
        h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: () => { tipsOff = true; hideBalloon(); persist({ tips_off: true }); } }, 'Não mostrar dicas'),
        h('button', { class: 'aurora-btn aurora-btn--primary sm', onclick: () => {
          seen.add(tip.id); hideBalloon(); persist({ seen_tips: [...seen] });
          clearTimeout(tourTimer); tourTimer = setTimeout(maybeTour, 900);   // o próximo, um por vez
        } }, 'Entendi')));
    balEl.classList.remove('hidden');
    place(balEl, anchor, 12);
  }
  function maybeTour() {
    if (!active() || tipsOff || window.__REMOTE) return;
    if (balEl && !balEl.classList.contains('hidden')) return;                 // já tem um aberto
    const modal = $('#modal'); if (modal && !modal.classList.contains('hidden')) return;
    for (const tip of HT.TIPS) {
      if (seen.has(tip.id)) continue;
      const a = visible(tip.anchor); if (!a) continue;
      showBalloon(tip, a); return;
    }
  }
  // chamado quando a tela muda (trocar de projeto, abrir terminal…): no máximo um agendamento pendente
  function tick() { clearTimeout(tourTimer); tourTimer = setTimeout(maybeTour, 700); }

  // ---------- nível ----------
  function apply(s) {
    level = s && s.level === 'iniciante' ? 'iniciante' : 'intermediario';
    tipsOff = !!(s && s.tips_off);
    seen.clear(); for (const id of (s && s.seen_tips) || []) seen.add(id);
    document.body.classList.toggle('lvl-iniciante', active());
    if (!active()) { hideTip(); hideBalloon(); } else tick();
  }
  function init(h2) { host = h2; bind(); }

  window.HelpUI = { init, apply, tick, hideTip, _active: active };
})();
