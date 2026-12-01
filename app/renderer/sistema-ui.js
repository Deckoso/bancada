// v1.0 cel (E10/T10.1): Checagem do computador dentro de Ajustes → Assistentes de IA: macOS 13+ e ferramentas da Apple.
// Só no computador (no celular o canal é bloqueado). O botão abre o instalador OFICIAL da Apple; a Bancada não baixa nada.
'use strict';
(function () {
  const { h, clear, toast } = window.UI;
  const B = window.bancada;

  function line(sp) {
    const mark = sp.ok === true ? '✅' : sp.ok === false ? '❌' : '•';
    return h('div', { class: `small check-step ${sp.ok === true ? 'ok-text' : sp.ok === false ? 'amber-text' : 'muted'}` },
      h('span', { text: `${mark} ${sp.text}` }), sp.hint ? h('span', { class: 'check-hint', text: ` ${sp.hint}` }) : null);
  }

  // devolve um <div> que se preenche sozinho; "Testar" das IAs chama refresh() de novo
  function build() {
    const box = h('div', { class: 'ai-card', id: 'sys-check' });
    const refresh = async () => {
      if (!B.system) return;
      let r = null;
      try { r = await B.system.checkup(); } catch { return; }
      clear(box);
      if (!r || r.na) { box.classList.add('hidden'); return; }
      box.classList.remove('hidden');
      box.append(h('strong', { text: 'Este computador' }), ...r.steps.map(line));
      if (r.steps.some(s => s.fix === 'xcode')) {
        box.appendChild(h('div', { class: 'row wrap' },
          h('button', { class: 'aurora-btn aurora-btn--primary sm', 'data-help': 'Abre o instalador oficial da Apple para as ferramentas de linha de comando (traz o git). É grátis, baixa sozinho e leva alguns minutos.', onclick: async (ev) => {
            ev.currentTarget.disabled = true;
            try {
              const x = await B.system.installTools();
              toast(x && x.already ? 'As ferramentas já estão instaladas.' : 'O sistema abriu uma janela da Apple. Clique em Instalar e espere terminar; depois volte aqui e toque em Testar.', 9000);
            } catch (e) { toast(e.message, 8000); }
            refresh();
          } }, 'Instalar ferramentas da Apple'),
          h('button', { class: 'aurora-btn aurora-btn--text sm', 'data-help': 'Confere de novo se as ferramentas da Apple já estão instaladas.', onclick: refresh }, 'Testar')));
      }
    };
    refresh();
    box.refresh = refresh;
    return box;
  }

  window.SistemaUI = { build };
})();
