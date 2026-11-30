// Cartão de permissão (v0.9, E7/B1): quando o Claude pede permissão, o cartão âmbar aparece DENTRO do painel do terminal que
// pediu (no Mac e no celular), com a ferramenta e o comando INTEIRO (fonte mono, rolável, texto puro). Botões: Permitir ·
// Negar · Sempre nesta sessão (só no Mac). Teclas 1/2/3 valem com o cartão em foco — o cartão NUNCA rouba o foco do terminal
// (digitar "1" no terminal não pode aprovar nada por acidente). Se a resposta for dada no terminal, o cartão some sozinho.
// Memória: só os pedidos abertos (≤ 30, limite do processo principal); nenhum rascunho.
'use strict';
(function () {
  const { h, toast } = window.UI;
  const B = window.bancada;
  const GUARD_MS = 600;               // botões travados por um instante: um toque no lugar onde o cartão aparece não aprova
  let list = [];
  let goTerm = () => {};
  const shownAt = new Map();          // id -> quando apareceu

  function init(opts) {
    if (!B.perm) return;
    goTerm = (opts && opts.goTerm) || goTerm;
    B.perm.onChanged((l) => { list = Array.isArray(l) ? l : []; for (const k of shownAt.keys()) if (!list.some(p => p.id === k)) shownAt.delete(k); paint(); });
    B.perm.list().then((l) => { list = l || []; paint(); }).catch(() => {});
  }
  const forTerm = (termId) => list.filter(p => p.term === termId);
  const count = () => list.length;
  const basename = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';

  function paint() {
    for (const pane of document.querySelectorAll('#terms .pane')) {
      const mine = forTerm(pane.dataset.id); const p = mine[0];
      let el = pane.querySelector(':scope > .perm-card');
      if (!p) { if (el) el.remove(); continue; }
      if (el && el.dataset.perm === p.id && el.dataset.more === String(mine.length)) continue;
      if (el) el.remove();
      pane.appendChild(build(p, mine.length));
    }
    paintStrip();
  }

  // pedidos de terminais que não estão à vista: uma faixa que leva até eles
  function paintStrip() {
    const host = document.getElementById('terms'); if (!host) return;
    let strip = document.getElementById('perm-strip');
    const onScreen = new Set([...document.querySelectorAll('#terms .pane')].map(p => p.dataset.id));
    const hidden = list.filter(p => !onScreen.has(p.term));
    if (!hidden.length) { if (strip) strip.remove(); return; }
    if (!strip) { strip = h('div', { id: 'perm-strip' }); host.parentElement.insertBefore(strip, host); }
    while (strip.firstChild) strip.removeChild(strip.firstChild);
    strip.appendChild(h('span', { class: 'perm-strip-t', text: hidden.length === 1 ? '🔐 1 pedido de permissão esperando:' : `🔐 ${hidden.length} pedidos de permissão esperando:` }));
    for (const p of hidden.slice(0, 4)) strip.appendChild(h('button', { 'data-help': 'Um terminal está pedindo permissão. Clique para ir até ele.', class: 'perm-strip-b', onclick: () => goTerm(p.project, p.term) }, `${p.tool}${p.termName ? ' · ' + p.termName : ''}`));
  }

  async function decide(p, decision, el) {
    for (const b of el.querySelectorAll('button')) b.disabled = true;
    try { await B.perm.answer(p.id, decision); }
    catch (e) {
      for (const b of el.querySelectorAll('button')) b.disabled = false;
      toast(/GONE/.test(e.message) ? 'Esse pedido já foi respondido ou acabou (talvez no terminal).' : e.message);
    }
  }

  function build(p, more) {
    const remote = !!window.__REMOTE;
    if (!shownAt.has(p.id)) shownAt.set(p.id, Date.now());
    const mk = (cls, key, label, decision, title) => h('button', { 'data-help': title, class: cls, title, onclick: () => { if (Date.now() - shownAt.get(p.id) < GUARD_MS) return; decide(p, decision, el); } },
      h('span', { class: 'perm-key', text: key }), ' ' + label);
    const where = [p.projectName, p.termName].filter(Boolean).join(' · ');
    const body = h('pre', { class: 'perm-text', tabindex: '0' }); body.textContent = p.text || '(sem detalhe)';      // texto puro: nunca HTML
    const foot = [mk('perm-allow', '1', 'Permitir', 'allow', 'Permite só esta vez'), mk('perm-deny', '2', 'Negar', 'deny', 'Nega e o Claude segue sem isso')];
    if (!remote && p.canAlways) foot.push(mk('perm-always', '3', 'Sempre nesta sessão', 'always', 'Permite este tipo de pedido até esta conversa acabar (a regra que o próprio Claude sugeriu)'));
    foot.push(h('span', { class: 'perm-hint', text: remote ? 'ou responda no terminal' : 'ou responda no terminal · teclas 1 2 3 com o cartão em foco' }));
    const el = h('div', { class: 'perm-card', dataset: { perm: p.id, more: String(more) }, tabindex: '-1', onmousedown: (e) => e.stopPropagation(), onkeydown: (e) => e.stopPropagation() },
      h('div', { class: 'perm-head' }, h('span', { class: 'perm-ic', text: '🔐' }),
        h('div', { class: 'perm-title' }, h('b', { text: 'Claude pede permissão' }), h('span', { class: 'perm-tool', text: p.tool })),
        more > 1 ? h('span', { class: 'ask-more', text: `+${more - 1}` }) : null),
      h('div', { class: 'perm-sub', text: [where, p.cwd ? basename(p.cwd) : ''].filter(Boolean).join(' · ') }),
      body, h('div', { class: 'perm-foot' }, foot));
    el.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest('button') && e.key === 'Enter') return;
      const k = { '1': 'perm-allow', '2': 'perm-deny', '3': 'perm-always' }[e.key];
      const b = k && el.querySelector('.' + k);
      if (b) { e.preventDefault(); b.click(); }
    });
    return el;
  }

  window.PermUI = { init, paint, count, forTerm };
})();
