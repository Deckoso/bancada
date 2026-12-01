// "Quem precisa de mim" (v0.9, E8): um painel só com tudo que espera pelo usuário, na ordem que importa, e o que vem junto:
//   botão no topo com contador discreto (cinza, nunca vermelho) · atalho T.attnKey · Modo foco (◐) · cartão do resumo em lote ·
//   faixa "agentes demais" · marcador cinza "esfriando". Tom sem culpa: nada de "atrasado", nenhuma cor de alarme.
// No celular: só ver e ir (o painel leva ao terminal; o Foco e o "dispensar" ficam no computador).
// Memória: guarda só a última fila (≤ 50 itens); nenhum timer que se repete (a faixa some por um setTimeout de 20 s).
'use strict';
(function () {
  const { h, clear, $, modal, toast, T } = window.UI;
  const B = window.bancada;
  const REMOTE = !!window.__REMOTE;
  const GROUPS = ['Pede permissão', 'Pergunta com opções', 'Lista para marcar', 'Pergunta aberta', 'Plano para aprovar', 'Erro ou limite', 'Terminou'];
  const SIGNAL_EVERY_MS = 10000;      // sinal "estou digitando" para o Modo foco: no máximo 1 a cada 10 s
  const CROWD_SHOW_MS = 20000;
  let q = { items: [], total: 0, cooling: [] };
  let goTerm = () => {}, goProject = () => {}, onCooling = () => {};
  let focusOn = false, closePanel = null, lastSignal = 0, crowdTimer = null;

  function init(opts) {
    if (!B.attention || !B.attention.queue) return;
    goTerm = (opts && opts.goTerm) || goTerm; goProject = (opts && opts.goProject) || goProject; onCooling = (opts && opts.onCooling) || onCooling;
    const btn = $('#btn-attn'); const key = T.attnKey;
    if (btn) { btn.title = `Tudo que espera por você (${key})`; btn.addEventListener('click', () => open()); }
    const mbtn = $('#m-attn-btn'); if (mbtn) mbtn.addEventListener('click', () => { document.body.classList.remove('m-side-open', 'm-panel-open'); open(); });
    const fbtn = $('#btn-focus');
    if (fbtn) { if (REMOTE) fbtn.classList.add('hidden'); else fbtn.addEventListener('click', toggleFocus); }
    // atalho: captura antes do terminal (xterm) e só abre se não houver outra janela aberta por cima
    document.addEventListener('keydown', (e) => {
      const mod = T.win ? (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) : (e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey);
      if (!mod || e.key.toLowerCase() !== 'p') return;
      e.preventDefault(); e.stopPropagation();
      if (closePanel) { closePanel(); return; }
      if (!$('#modal').classList.contains('hidden')) return;
      open();
    }, true);
    // sinal leve para o Modo foco: "ainda estou aqui digitando" (≤ 1 a cada 10 s; só teclas, nada do conteúdo)
    document.addEventListener('keydown', () => {
      const t = Date.now(); if (t - lastSignal < SIGNAL_EVERY_MS) return;
      lastSignal = t; try { B.attention.signal('type'); } catch {}
    }, true);
    B.attention.onChanged((x) => { setQueue(x); });
    B.attention.onOpen(() => open());
    B.attention.onSummary((c) => summaryCard(c));
    B.attention.onCrowd((c) => crowdStrip(c));
    B.attention.queue().then(setQueue).catch(() => {});
    if (B.attention.summary) B.attention.summary().then((c) => { if (c) summaryCard(c); }).catch(() => {});
    if (!REMOTE) B.settings.get().then((s) => { focusOn = !!s.focus_mode; paintFocus(); }).catch(() => {});
  }

  function setQueue(x) {
    if (!x || !Array.isArray(x.items)) return;
    const before = JSON.stringify((q.cooling || []).map(c => [c.project, c.text]));
    q = x; paintCount();
    if (closePanel && listBox) paintList();
    if (before !== JSON.stringify((q.cooling || []).map(c => [c.project, c.text]))) onCooling();
  }
  const coolingOf = (pid) => (q.cooling || []).find(c => c.project === pid) || null;

  function paintCount() {
    const el = $('#attn-count'); if (!el) return;
    const n = q.total || 0; el.textContent = n ? String(n) : '';
    el.classList.toggle('on', n > 0);
    const m = $('#m-attn-btn'); if (m) m.textContent = n ? `Quem precisa · ${n}` : 'Quem precisa';
  }

  // ---- Modo foco ----
  function paintFocus() { const b = $('#btn-focus'); if (!b) return; b.setAttribute('aria-pressed', String(focusOn)); b.classList.toggle('on', focusOn); }
  async function toggleFocus() {
    const next = !focusOn;
    try { await B.settings.set({ focus_mode: next }); } catch (e) { toast(e.message); return; }
    focusOn = next; paintFocus();
    toast(next ? 'Modo foco ligado: os avisos esperam a sua pausa (as bolinhas continuam acendendo)' : 'Modo foco desligado');
  }

  // ---- painel ----
  let listBox = null;
  async function open() {
    try { setQueueQuiet(await B.attention.queue()); } catch {}
    modal((c, close) => {
      closePanel = () => close();
      c.classList.add('wide');
      listBox = h('div', { class: 'attn-list' });
      c.append(h('h2', { text: 'Quem precisa de mim' }),
        h('p', { class: 'muted small', text: `Do que está esperando há mais tempo para o mais novo. Tecla: ${T.attnKey}.` }),
        listBox,
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Fechar')));
      paintList(close);
    }, { onClose: () => { closePanel = null; listBox = null; } });
  }
  function setQueueQuiet(x) { if (x && Array.isArray(x.items)) { q = x; paintCount(); } }

  function paintList(close) {
    if (!listBox) return;
    const closeFn = close || closePanel;
    clear(listBox);
    if (!q.items.length && !(q.cooling || []).length) { listBox.appendChild(h('p', { class: 'attn-empty', text: 'Ninguém precisa de você agora.' })); return; }
    let last = -1;
    for (const it of q.items) {
      if (it.rank !== last) { last = it.rank; listBox.appendChild(h('div', { class: 'attn-group', text: GROUPS[it.rank] || '' })); }
      const where = [it.projectName, it.termName].filter(Boolean).join(' · ');
      listBox.appendChild(h('button', { class: `attn-item ${it.cooling ? 'cool' : ''}`, 'data-help': 'fila-item', onclick: () => { closeFn(); go(it.project, it.term); } },
        h('span', { class: 'attn-where', text: where || 'Terminal' }),
        h('span', { class: 'attn-title', text: it.title }),
        h('span', { class: 'attn-why', text: it.reason + (it.cooling ? ` · ${it.coolText}` : '') })));
    }
    if (q.total > q.items.length) listBox.appendChild(h('p', { class: 'muted small', text: `+ ${q.total - q.items.length} mais, quando estes saírem da frente.` }));
    if ((q.cooling || []).length) {
      listBox.appendChild(h('div', { class: 'attn-group', text: 'Esfriando' }));
      for (const c of q.cooling) listBox.appendChild(h('button', { class: 'attn-item cool', 'data-help': 'esfriando-projeto', onclick: () => { closeFn(); goProject(c.project); } },
        h('span', { class: 'attn-where', text: c.name }), h('span', { class: 'attn-why', text: c.text })));
    }
  }
  function go(project, term) { if (term) goTerm(project, term); else if (project) goProject(project); }

  // ---- cartão do resumo em lote (3×/dia) ----
  function summaryCard(c) {
    const old = document.getElementById('sum-card'); if (old) old.remove();
    if (!c || !Array.isArray(c.sections)) return;
    const hh = new Date(c.at); const hhmm = `${String(hh.getHours()).padStart(2, '0')}:${String(hh.getMinutes()).padStart(2, '0')}`;
    const dismiss = () => { el.remove(); if (!REMOTE && B.attention.dismissSummary) B.attention.dismissSummary().catch(() => {}); };
    const el = h('div', { id: 'sum-card', class: 'fb-card sum-card', role: 'dialog', 'aria-label': 'Resumo' },
      h('strong', { text: `Resumo das ${hhmm}` }),
      c.sections.map(sec => h('div', { class: 'sum-sec' }, h('div', { class: 'attn-group', text: sec.title }),
        sec.lines.map(l => h('div', { class: 'sum-line', text: l.text })), sec.more ? h('div', { class: 'muted small', text: `+ ${sec.more}` }) : null)),
      h('div', { class: 'row between' },
        h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'resumo-ver', onclick: () => { el.remove(); open(); } }, 'Ver a lista'),
        h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: dismiss }, 'Fechar')));
    document.body.appendChild(el);
  }

  // ---- faixa "agentes demais" (1×/h, some sozinha, nunca bloqueia) ----
  function crowdStrip(c) {
    const old = document.getElementById('crowd-strip'); if (old) old.remove();
    clearTimeout(crowdTimer);
    if (!c || !c.text) return;
    const el = h('div', { id: 'crowd-strip', class: 'crowd-strip', role: 'status' }, h('span', { text: c.text }),
      h('button', { class: 'mini', 'data-help': 'Fecha este aviso. Ele não bloqueia nada e só volta daqui a pelo menos 1 hora.', title: 'Fechar', onclick: () => el.remove() }, '×'));
    const center = $('#center'); if (center) center.prepend(el);
    crowdTimer = setTimeout(() => el.remove(), CROWD_SHOW_MS);
  }

  window.AttentionUI = { init, coolingOf, open };
})();
