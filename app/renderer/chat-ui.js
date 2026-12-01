// Conversa Simples na barra lateral (v0.9 conversa, E4-T4.2): botão "Nova conversa" sempre à vista e a lista das 3 últimas.
// A conversa em si é um terminal de IA do projeto de sistema "conversa" (abre na área principal como qualquer terminal).
// No celular só vê e abre (o botão some). Todo texto vindo de dados entra por textContent (h).
'use strict';
(function () {
  const { h, ago } = window.UI;
  const B = window.bancada;
  const ICON = { claude: '✳︎', codex: '◎', agy: '✦' };
  let list = [];
  let cb = { open: () => {}, create: () => {}, isOn: () => false, dot: () => null };

  function init(opts) { cb = { ...cb, ...opts }; }
  async function refresh() {
    if (!B.chats) return list;
    try { list = (await B.chats.list()) || []; } catch { list = []; }
    paint();
    return list;
  }
  const titleOf = (id) => { const c = list.find(x => x.id === id); return c ? c.title : null; };
  const has = (id) => list.some(x => x.id === id);

  // desenha o botão e a lista nos lugares fixos do index.html
  function paint() {
    const host = document.getElementById('chat-list'); if (!host) return;
    while (host.firstChild) host.removeChild(host.firstChild);
    if (!list.length) host.appendChild(h('div', { class: 'nav-empty', text: 'Nenhuma conversa ainda.' }));
    for (const c of list.slice(0, 3)) {
      host.appendChild(h('button', { class: `nav-proj chat-item ${cb.isOn(c.id) ? 'on' : ''}`, dataset: { id: c.id }, title: c.title, 'data-help': 'conversas', onclick: () => cb.open(c.id) },
        h('div', { class: 'np-row' }, cb.dot(c.id), h('span', { class: 'chat-ic', text: ICON[c.engine] || '✳︎' }), h('span', { class: 'np-name', text: c.title }), h('span', { class: 'np-when', text: ago(c.last_at) })),
        c.levada_para ? h('div', { class: 'np-next', text: `→ levada para ${c.levada_para}` }) : null));
    }
  }
  function bindButton() {
    const b = document.getElementById('btn-new-chat'); if (!b) return;
    if (window.__REMOTE || !B.chats || !B.chats.create) { b.classList.add('hidden'); return; }
    b.addEventListener('click', () => cb.create());
  }

  window.ChatUI = { init, refresh, paint, titleOf, has, bindButton, list: () => list };
})();
