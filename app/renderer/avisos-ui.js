// Avisos (1.0.2): a seção do topo do painel direito que junta o que antes ficava EM CIMA do terminal e roubava altura dele:
// "Onde você parou" (retomar-ui.js) e as sugestões "Guardar isto para as próximas conversas?" (approvals-ui.js).
// Abre e fecha pelo título (a escolha fica guardada). A contagem aparece no título, no botão de trazer o painel de volta
// (quando o painel está recolhido) e no botão "Painel" do celular. Só conta e mostra: quem decide cada aviso são os módulos dele.
'use strict';
(function () {
  const KEY = 'bancada.avisosClosed';
  const $ = (id) => document.getElementById(id);
  let closed = false;
  try { closed = JSON.parse(localStorage.getItem(KEY)) === true; } catch {}

  function count() {
    const onde = $('avisos-onde') && $('avisos-onde').querySelector('#onde-parei') ? 1 : 0;
    const apr = window.ApprovalsUI ? window.ApprovalsUI.count() : 0;
    return onde + apr;
  }

  function refresh() {
    const box = $('avisos'); if (!box) return;
    const n = count();
    box.classList.toggle('hidden', n === 0);
    box.classList.toggle('closed', closed);
    const head = $('avisos-head');
    if (head) {
      head.setAttribute('aria-expanded', closed ? 'false' : 'true');
      head.title = closed ? 'Mostrar os avisos' : 'Esconder os avisos (eles continuam aqui, só recolhidos)';
      const chev = head.querySelector('.chev'); if (chev) chev.textContent = closed ? '▸' : '▾';
    }
    const c = $('avisos-count'); if (c) c.textContent = n ? String(n) : '';
    const badge = $('pt-badge');
    if (badge) { badge.textContent = n > 99 ? '99+' : String(n); badge.classList.toggle('hidden', !n || !document.body.classList.contains('panel-closed')); }
    const m = $('m-panel-btn'); if (m) m.textContent = n ? `Painel ▸ (${n})` : 'Painel ▸';
  }

  function toggle() {
    closed = !closed;
    try { localStorage.setItem(KEY, JSON.stringify(closed)); } catch {}
    refresh();
  }

  function init() {
    const head = $('avisos-head');
    if (head && !head.dataset.wired) { head.dataset.wired = '1'; head.addEventListener('click', toggle); }
    refresh();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.AvisosUI = { refresh, count, isClosed: () => closed };
})();
