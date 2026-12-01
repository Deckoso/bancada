// Cartão "Guardar isto para as próximas conversas?" (v1.0 perm, T3.1). Mostra as propostas da IA (approvals.js) DENTRO do
// painel do terminal que as fez (Mac e celular): Guardar · Editar · Descartar. Nada vira contexto sem este clique (D-1).
// Texto sempre como texto puro (nunca HTML). Botões travados por um instante (um toque onde o cartão aparece não aprova).
// Nunca rouba o foco do terminal. Memória: só as propostas abertas (o processo principal limita a 30 por projeto).
'use strict';
(function () {
  const { h, toast } = window.UI;
  const B = window.bancada;
  const GUARD_MS = 600;
  const LABEL = { pendencia: 'Pendência', pendencia_antiga: 'Pendência antiga (anotada antes da 1.0, pode ter vindo da IA)', decisao: 'Decisão', lembrete: 'Lembrete', nota: 'Anotação' };
  const WITH_DETAIL = new Set(['decisao', 'lembrete']);   // v1.0 retomar: o detalhe é o porquê / a hora entendida (nas notas, é só o rótulo)
  let list = [];
  let goTerm = () => {};
  const shownAt = new Map();
  const drafts = new Map();        // id -> { editing, text }

  function init(opts) {
    if (!B.approvals) return;
    goTerm = (opts && opts.goTerm) || goTerm;
    B.approvals.onChanged((l) => { list = Array.isArray(l) ? l : []; for (const k of [...shownAt.keys()]) if (!list.some(p => p.id === k)) { shownAt.delete(k); drafts.delete(k); } paint(); });
    B.approvals.list().then((l) => { list = l || []; paint(); }).catch(() => {});
  }
  const forTerm = (termId) => list.filter(p => p.term_id === termId);
  const count = () => list.length;
  const label = (p) => (p.payload && p.payload.campo ? p.detail : null) || LABEL[p.type] || 'Sugestão';

  function paint() {
    const panes = [...document.querySelectorAll('#terms .pane')];
    for (const pane of panes) {
      const mine = forTerm(pane.dataset.id); const p = mine[0];
      let el = pane.querySelector(':scope > .apr-card');
      if (!p) { if (el) el.remove(); continue; }
      const d = drafts.get(p.id);
      if (el && el.dataset.apr === p.id && el.dataset.more === String(mine.length) && (!!d && d.editing) === (el.dataset.edit === '1')) continue;
      if (el) el.remove();
      pane.appendChild(build(p, mine.length));
    }
    paintStrip(panes);
  }

  // propostas de terminais que não estão à vista: uma faixa que leva até eles
  function paintStrip(panes) {
    const host = document.getElementById('terms'); if (!host) return;
    let strip = document.getElementById('apr-strip');
    const onScreen = new Set(panes.map(p => p.dataset.id));
    const hidden = list.filter(p => !p.term_id || !onScreen.has(p.term_id));
    if (!hidden.length) { if (strip) strip.remove(); return; }
    if (!strip) { strip = h('div', { id: 'apr-strip' }); host.parentElement.insertBefore(strip, host); }
    while (strip.firstChild) strip.removeChild(strip.firstChild);
    strip.appendChild(h('span', { class: 'apr-strip-t', text: hidden.length === 1 ? '💾 1 sugestão para guardar:' : `💾 ${hidden.length} sugestões para guardar:` }));
    for (const p of hidden.slice(0, 4)) strip.appendChild(h('button', { 'data-help': 'aprov-faixa', class: 'apr-strip-b', onclick: () => goTerm(p.project_id, p.term_id) }, `${label(p)}: ${String(p.text).slice(0, 40)}`));
    // v1.0.1: pendências antigas (anotadas antes da 1.0) resolvidas de uma vez, com confirmação; só no computador; texto novo da IA segue um a um
    const old = list.filter(p => p.type === 'pendencia_antiga').length;
    if (old > 1 && B.approvals.bulkOld && !window.__REMOTE) {
      strip.appendChild(h('button', { 'data-help': 'aprov-todas-guardar', class: 'apr-strip-b apr-strip-all', onclick: () => bulkOld('guardar', old) }, `Guardar todas as antigas (${old})`));
      strip.appendChild(h('button', { 'data-help': 'aprov-todas-descartar', class: 'apr-strip-b apr-strip-all', onclick: () => bulkOld('descartar', old) }, `Descartar todas as antigas (${old})`));
    }
  }

  let bulking = false;
  async function bulkOld(action, n) {
    if (bulking) return;
    const msg = action === 'guardar'
      ? `Guardar as ${n} pendências antigas?\n\nElas passam a valer como suas, de todos os projetos. Isso não pode ser desfeito em lote.`
      : `Descartar as ${n} sugestões de pendência antiga?\n\nAs anotações originais continuam nos projetos; só as sugestões somem.`;
    if (!confirm(msg)) return;
    bulking = true;
    try {
      const r = await B.approvals.bulkOld(action);
      toast(`${action === 'guardar' ? 'Guardadas' : 'Descartadas'}: ${r.feitas} de ${r.total}.${r.falhas ? ` ${r.falhas} não deu (já tinham sido decididas ou sumiram).` : ''}`);
    } catch (e) { toast(e.message); }
    finally { bulking = false; }
  }

  async function act(p, fn, el) {
    for (const b of el.querySelectorAll('button')) b.disabled = true;
    try { await fn(); }
    catch (e) {
      for (const b of el.querySelectorAll('button')) b.disabled = false;
      toast(/GONE/.test(e.message) ? 'Essa sugestão já foi decidida.' : e.message);
    }
  }

  function build(p, more) {
    if (!shownAt.has(p.id)) shownAt.set(p.id, Date.now());
    const d = drafts.get(p.id) || { editing: false, text: p.text };
    drafts.set(p.id, d);
    const guarded = () => Date.now() - shownAt.get(p.id) < GUARD_MS;
    let ta = null;
    const body = d.editing
      ? (ta = h('textarea', { class: 'apr-edit', rows: '3', maxlength: '600', 'aria-label': 'Texto a guardar' }))
      : h('div', { class: 'apr-text' });
    if (d.editing) ta.value = d.text; else body.textContent = p.text;                  // texto puro
    const foot = [];
    foot.push(h('button', { 'data-help': 'aprov-guardar', class: 'ask-send', onclick: () => { if (guarded()) return; act(p, () => B.approvals.approve(p.id, d.editing ? { text: ta.value } : undefined), el); } }, d.editing ? 'Guardar assim' : 'Guardar'));
    if (!d.editing) foot.push(h('button', { 'data-help': 'aprov-editar', class: 'ask-ghost', onclick: () => { d.editing = true; paint(); } }, 'Editar'));
    foot.push(h('button', { 'data-help': 'aprov-descartar', class: 'ask-ghost', onclick: () => { if (guarded()) return; act(p, () => B.approvals.discard(p.id), el); } }, 'Descartar'));
    const el = h('div', { class: 'apr-card', dataset: { apr: p.id, more: String(more), edit: d.editing ? '1' : '0' }, tabindex: '-1', onmousedown: (e) => e.stopPropagation(), onkeydown: (e) => e.stopPropagation() },
      h('div', { class: 'apr-head' }, h('span', { class: 'apr-ic', text: '💾' }),
        h('div', { class: 'apr-title' }, h('b', { text: 'Guardar isto para as próximas conversas?' }), h('span', { class: 'apr-kind', text: label(p) })),
        more > 1 ? h('span', { class: 'ask-more', text: `+${more - 1}` }) : null),
      body,
      WITH_DETAIL.has(p.type) && p.detail ? h('div', { class: 'apr-detail', text: (p.type === 'decisao' ? 'Porquê: ' : '') + p.detail }) : null,
      h('div', { class: 'apr-foot' }, foot, h('span', { class: 'apr-hint', text: 'A IA só vai saber disto se você guardar.' })));
    return el;
  }

  window.ApprovalsUI = { init, paint, count, forTerm };
})();
