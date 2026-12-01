// Cartão "A IA foi barrada" (v1.0 perm, T3.2/T3.3). No modo automático o Claude Code barra o que parece perigoso; este cartão diz,
// em português, o que a IA tentou e por que foi barrada. [Entendi] fecha. [Deixar desta vez] (só no nível intermediário e só no
// computador) cola no terminal uma frase autorizando AQUELA ação — a frase aparece no cartão, é exatamente a que vai ser enviada.
// Texto sempre como texto puro. Nunca rouba o foco do terminal. Memória: só os cartões abertos (o processo principal limita a 20).
'use strict';
(function () {
  const { h, toast } = window.UI;
  const B = window.bancada;
  const GUARD_MS = 600;
  let list = [];
  let goTerm = () => {};
  const shownAt = new Map();

  function init(opts) {
    if (!B.denials) return;
    goTerm = (opts && opts.goTerm) || goTerm;
    B.denials.onChanged((l) => { list = Array.isArray(l) ? l : []; for (const k of [...shownAt.keys()]) if (!list.some(p => p.id === k)) shownAt.delete(k); paint(); });
    B.denials.list().then((l) => { list = l || []; paint(); }).catch(() => {});
  }
  const forTerm = (termId) => list.filter(p => p.term === termId);
  const count = () => list.length;

  function paint() {
    const panes = [...document.querySelectorAll('#terms .pane')];
    for (const pane of panes) {
      const mine = forTerm(pane.dataset.id); const c = mine[mine.length - 1];       // o mais recente
      let el = pane.querySelector(':scope > .den-card');
      if (!c) { if (el) el.remove(); continue; }
      if (el && el.dataset.den === c.id && el.dataset.n === String(c.count) && el.dataset.more === String(mine.length)) continue;
      if (el) el.remove();
      pane.appendChild(build(c, mine.length));
    }
    paintStrip(panes);
  }

  function paintStrip(panes) {
    const host = document.getElementById('terms'); if (!host) return;
    let strip = document.getElementById('den-strip');
    const onScreen = new Set(panes.map(p => p.dataset.id));
    const hidden = list.filter(c => !onScreen.has(c.term));
    if (!hidden.length) { if (strip) strip.remove(); return; }
    if (!strip) { strip = h('div', { id: 'den-strip' }); host.parentElement.insertBefore(strip, host); }
    while (strip.firstChild) strip.removeChild(strip.firstChild);
    strip.appendChild(h('span', { class: 'den-strip-t', text: hidden.length === 1 ? '🛡 A IA foi barrada 1 vez:' : `🛡 A IA foi barrada ${hidden.length} vezes:` }));
    for (const c of hidden.slice(0, 4)) strip.appendChild(h('button', { 'data-help': 'neg-faixa', class: 'den-strip-b', onclick: () => goTerm(c.project, c.term) }, `${c.tool}: ${String(c.what || c.why).slice(0, 40)}`));
  }

  async function act(fn, el) {
    for (const b of el.querySelectorAll('button')) b.disabled = true;
    try { await fn(); }
    catch (e) {
      for (const b of el.querySelectorAll('button')) b.disabled = false;
      toast(/GONE/.test(e.message) ? 'Esse aviso já foi fechado.' : /NO_CLAUDE/.test(e.message) ? 'O Claude não está aberto neste terminal; nada foi enviado.' : e.message);
    }
  }

  function build(c, more) {
    if (!shownAt.has(c.id)) shownAt.set(c.id, Date.now());
    const guarded = () => Date.now() - shownAt.get(c.id) < GUARD_MS;
    const what = h('pre', { class: 'den-what', tabindex: '0' }); what.textContent = c.what || '(sem detalhe)';       // texto puro
    const foot = [h('button', { 'data-help': 'neg-entendi', class: 'ask-send', onclick: () => act(() => B.denials.dismiss(c.id), el) }, 'Entendi')];
    if (c.canAllow && c.say && B.denials.allowOnce) {
      foot.push(h('button', { 'data-help': 'neg-deixar', class: 'ask-ghost', onclick: () => { if (guarded()) return; act(() => B.denials.allowOnce(c.id), el); } }, 'Deixar desta vez'));
    }
    const say = c.canAllow && c.say ? h('div', { class: 'den-say' }, h('span', { class: 'muted small', text: 'Se você clicar em "Deixar desta vez", o Claude recebe: ' }), h('i', { text: c.say })) : null;
    const el = h('div', { class: 'den-card', dataset: { den: c.id, n: String(c.count), more: String(more) }, tabindex: '-1', onmousedown: (e) => e.stopPropagation(), onkeydown: (e) => e.stopPropagation() },
      h('div', { class: 'den-head' }, h('span', { class: 'den-ic', text: '🛡' }),
        h('div', { class: 'den-title' }, h('b', { text: 'A IA foi barrada' }), h('span', { class: 'den-tool', text: c.tool + (c.count > 1 ? ` · ${c.count} vezes` : '') })),
        more > 1 ? h('span', { class: 'ask-more', text: `+${more - 1}` }) : null),
      h('div', { class: 'den-why', text: `Ela tentou fazer isto e foi barrada porque ${c.why}.` }),
      what, say, h('div', { class: 'den-foot' }, foot));
    return el;
  }

  window.DenialsUI = { init, paint, count, forTerm };
})();
