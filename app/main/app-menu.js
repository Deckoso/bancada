// Menu do app (v0.9). Mac: menu "Bancada" com "Buscar atualizações…" (além dos menus padrão que o Electron já dava:
// Editar, Visualizar, Janela). Windows: continua SEM barra de menu (Ctrl+R/Ctrl+W/Alt são do terminal); lá o atalho
// fica na bandeja ("Buscar atualizações…") e no topo dos Ajustes.
'use strict';

function buildTemplate({ isMac, name = 'Bancada', onCheckUpdates }) {
  if (!isMac) return null;
  const buscar = { label: 'Buscar atualizações…', click: onCheckUpdates };
  return [
    { label: name, submenu: [
      { role: 'about', label: `Sobre a ${name}` }, buscar, { type: 'separator' },
      { role: 'services', label: 'Serviços' }, { type: 'separator' },
      { role: 'hide', label: `Ocultar a ${name}` }, { role: 'hideOthers', label: 'Ocultar os outros' }, { role: 'unhide', label: 'Mostrar tudo' },
      { type: 'separator' }, { role: 'quit', label: `Sair da ${name}` },
    ] },
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    { role: 'help', label: 'Ajuda', submenu: [buscar] },
  ];
}

module.exports = { buildTemplate };
