// Conversa Simples na barra lateral (v0.9 conversa, E4-T4.2): botão "Nova conversa" sempre à vista e a lista das 3 últimas.
// A conversa em si é um terminal de IA do projeto de sistema "conversa" (abre na área principal como qualquer terminal).
// No celular só vê e abre (o botão some). Todo texto vindo de dados entra por textContent (h).
'use strict';
(function () {
  const { h, ago } = window.UI;
  const B = window.bancada;
  const ICON = { claude: '✳︎', codex: '◎', agy: '✦' };
  let list = [];
  let cb = { open: () => {}, create: () => {}, isOn: () => false, dot: () => null, ais: () => [] };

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
    // 1.1.1: ▾ ao lado = escolher a IA desta conversa (o clique no botão continua abrindo a IA principal)
    const row = h('div', { class: 'chat-new-row' });
    b.parentNode.insertBefore(row, b); row.appendChild(b);
    const pick = h('button', { class: 'nav-item chat-pick', id: 'btn-new-chat-pick', type: 'button', 'aria-haspopup': 'menu', title: 'Escolher a IA desta conversa', 'data-help': 'Escolha com qual IA a conversa nova abre: Claude, Codex ou Google. O botão "Nova conversa" sozinho abre a sua IA principal.' }, '▾');
    pick.addEventListener('click', (e) => { e.stopPropagation(); openPicker(pick); });
    row.appendChild(pick);
  }
  let menu = null;
  function closePicker() { if (menu) { menu.remove(); menu = null; } }
  function openPicker(anchor) {
    if (menu) return closePicker();
    menu = h('div', { class: 'term-menu chat-ai-menu', role: 'menu' },
      h('p', { class: 'term-menu-tip', style: 'border:0;margin-top:0;padding-top:0', text: 'Nova conversa com:' }),
      ...cb.ais().map(a => h('button', { class: 'term-menu-item', role: 'menuitem', 'data-help': a.installed ? `Abre uma conversa nova com ${a.label}.` : `${a.label} não está instalado: instale em Ajustes → Assistentes de IA.`, disabled: !a.installed, onclick: () => { closePicker(); cb.create(a.engine); } },
        `${a.icon}  ${a.label}${a.main ? '  (principal)' : ''}${a.installed ? '' : '  — não instalado'}`)));
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8) + 'px';
  }
  document.addEventListener('mousedown', (e) => { if (menu && !menu.contains(e.target) && e.target.id !== 'btn-new-chat-pick') closePicker(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePicker(); }, true);

  window.ChatUI = { init, refresh, paint, titleOf, has, bindButton, list: () => list };
})();
