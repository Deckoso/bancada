// v1.0 diff (E5-T5.1): cartão "o que mudou" no painel do terminal, ao fim do turno do agente.
// Um cartão por terminal (no máximo 30 guardados); some quando o agente volta a trabalhar ou quando a pessoa fecha.
// Só desenha o que o processo principal mandou (changes:summary); nenhum evento próprio, nenhum temporizador.
'use strict';
(function () {
  const { h } = window.UI;
  const B = window.bancada;
  const MAX = 30;
  const cards = new Map();     // termId → payload
  let ctx = { openChanges: () => {} };

  function drop(termId) {
    cards.delete(termId);
    const pane = document.querySelector(`#terms .pane[data-id="${CSS.escape(termId)}"]`);
    const el = pane && pane.querySelector(':scope > .chg-card'); if (el) el.remove();
  }
  function build(p) {
    const ia = p.source === 'ia';
    return h('div', { class: 'chg-card', role: 'status', dataset: { sig: p.sig || '' } },
      h('div', { class: 'chg-head' },
        h('strong', { text: 'O que mudou' }),
        h('span', { class: 'chip', text: ia ? 'resumo da IA' : 'resumo simples', title: ia ? '' : (p.reason === 'limite' ? 'O limite de resumos por hora foi atingido; este é o resumo local.' : 'Resumo feito na Bancada, sem usar IA.') }),
        h('button', { 'data-help': 'mudou-fechar-cartao', class: 'mini', title: 'Fechar', onclick: () => drop(p.termId) }, '✕')),
      h('ul', {}, (p.lines || []).slice(0, 5).map(l => h('li', { text: l }))),
      h('div', { class: 'row end' }, h('button', { 'data-help': 'mudou-ver', class: 'aurora-btn aurora-btn--glass sm', onclick: () => ctx.openChanges(p.projectId) }, 'Ver mudanças')));
  }
  function paintOne(p) {
    const pane = document.querySelector(`#terms .pane[data-id="${CSS.escape(p.termId)}"]`); if (!pane) return;
    const old = pane.querySelector(':scope > .chg-card');
    if (old && old.dataset.sig === (p.sig || '')) return;
    if (old) old.remove();
    pane.appendChild(build(p));
  }
  function paint() { for (const p of cards.values()) paintOne(p); }

  function init(c) {
    ctx = { ...ctx, ...c };
    if (!B.changes) return;
    B.changes.onSummary((p) => {
      if (!p || typeof p.termId !== 'string' || !Array.isArray(p.lines)) return;
      cards.delete(p.termId); cards.set(p.termId, p);
      if (cards.size > MAX) cards.delete(cards.keys().next().value);
      paintOne(p);
    });
    // o agente voltou a trabalhar: o resumo antigo não vale mais
    if (B.claude && B.claude.onState) B.claude.onState((e) => { if (e && (e.state === 'working' || e.state === 'off')) drop(e.id); });
  }
  window.ChangesUI = { init, paint, _cards: cards };
})();
