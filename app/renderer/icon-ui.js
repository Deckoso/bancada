// Ícone da Bancada (v0.9): seção dos Ajustes com os 6 estilos em grade (prévia real da imagem) + "Padrão do sistema".
// A escolha vale na hora (Dock no Mac, barra de tarefas no Windows) e fica guardada; o ícone do pacote não muda.
// A tela só manda o ID do estilo; o caminho do arquivo é decidido no processo principal (lista branca).
'use strict';
(function () {
  const { h, toast, T } = window.UI;
  const B = window.bancada;
  const clean = (e) => String((e && e.message) || e).replace(/^\[[A-Z_]+\]\s*/, '');

  function settingsSection() {
    const box = h('div', { class: 'icon-pick' });
    if (!B.icon || window.__REMOTE) return box;
    const grid = h('div', { class: 'icon-grid', role: 'radiogroup', 'aria-label': 'Ícone da Bancada' });
    let cur = 'padrao';
    const paint = (opts) => {
      const cell = (id, nome, thumb) => h('button', { class: `icon-opt ${cur === id ? 'on' : ''}`, role: 'radio', 'aria-checked': cur === id ? 'true' : 'false', 'data-help': 'icone-escolher',
        onclick: async () => { try { cur = (await B.icon.set(id)).current; paint(opts); toast(id === 'padrao' ? 'Ícone padrão do sistema' : `Ícone: ${nome}`); } catch (e) { toast(clean(e)); } } },
        thumb, h('span', { class: 'icon-name', text: nome }));
      grid.replaceChildren(
        cell('padrao', 'Padrão do sistema', h('span', { class: 'icon-thumb icon-default', text: 'Aa', 'aria-hidden': 'true' })),
        ...opts.map(o => cell(o.id, o.nome, h('img', { class: 'icon-thumb', src: o.file, alt: '' }))));
    };
    B.icon.get().then((r) => { cur = r.current; paint(r.options); }).catch(() => {});
    box.append(
      h('p', { class: 'muted small', text: `Escolha como o ícone da Bancada aparece ${T.win ? 'na barra de tarefas' : 'no Dock'}. Vale na hora, sem reiniciar. O ícone do atalho e do instalador continua o padrão.` }),
      grid);
    return box;
  }

  window.IconUI = { settingsSection };
})();
