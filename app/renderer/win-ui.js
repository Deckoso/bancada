// v1.0 win (H1.3): Ajustes → Windows. Só aparece no Windows (no computador): mostra se o Controle Inteligente de Aplicativos
// vai bloquear a Bancada e o que fazer; o guia do SmartScreen mora em docs/WINDOWS.md. Só lê; não muda nada no sistema.
'use strict';
(function () {
  const { h } = window.UI;
  const B = window.bancada;
  const available = () => !!(B && B.win && window.UI.T.win);

  function settingsSection(checkLine) {
    const box = h('div', { class: 'win-check' });
    const paint = async () => {
      let st; try { st = await B.win.health(); } catch { box.replaceChildren(); return; }
      if (!st || !st.win) { box.replaceChildren(); return; }
      const g = st.guide;
      box.replaceChildren(checkLine({ ok: g.ok, text: g.text, hint: g.hint }),
        h('p', { class: 'muted small', text: 'Aviso azul "O Windows protegeu o computador" (SmartScreen): clique em Mais informações → Executar assim mesmo. Aparece só na primeira vez de cada versão.' }),
        h('div', { class: 'row wrap' }, h('button', { 'data-help': 'win-testar', class: 'aurora-btn aurora-btn--text sm', onclick: paint }, 'Conferir de novo')));
    };
    paint();
    return box;
  }

  window.WinUI = { available, settingsSection };
})();
