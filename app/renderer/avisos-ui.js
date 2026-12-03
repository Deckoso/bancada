// Avisos: o que antes ficava EM CIMA do terminal e roubava altura dele: "Onde você parou" (retomar-ui.js) e as sugestões
// "Guardar isto para as próximas conversas?" (approvals-ui.js). 1.0.2 pôs isso no topo do painel direito; 1.0.3 virou uma ABA do painel
// ("Avisos · N"), que só aparece quando a pessoa abre a aba (app.js liga body.tab-avisos). A contagem aparece no nome da aba, no botão
// de trazer o painel de volta (quando o painel está recolhido) e no botão "Painel" do celular. Só conta e mostra: quem decide cada aviso
// são os módulos dele.
'use strict';
(function () {
  const $ = (id) => document.getElementById(id);

  function count() {
    const onde = $('avisos-onde') && $('avisos-onde').querySelector('#onde-parei') ? 1 : 0;
    const apr = window.ApprovalsUI ? window.ApprovalsUI.count() : 0;
    return onde + apr;
  }

  function refresh() {
    const n = count();
    const box = $('avisos'); if (box) box.classList.toggle('vazio', n === 0);
    const tab = document.querySelector('#panel-body .panel-seg [data-k="avisos"]');
    if (tab) tab.textContent = n ? `Avisos · ${n > 99 ? '99+' : n}` : 'Avisos';
    const badge = $('pt-badge');
    if (badge) { badge.textContent = n > 99 ? '99+' : String(n); badge.classList.toggle('hidden', !n || !document.body.classList.contains('panel-closed')); }
    const m = $('m-panel-btn'); if (m) m.textContent = n ? `Painel ▸ (${n})` : 'Painel ▸';
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refresh); else refresh();
  window.AvisosUI = { refresh, count };
})();
