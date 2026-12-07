// Ponte mínima entre a tela e o processo principal (contextBridge). Só esta lista existe para a página.
'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (ch) => async (...args) => {
  const r = await ipcRenderer.invoke(ch, ...args);
  // o contextBridge apaga propriedades extras do Error: o código vai no começo da mensagem, "[CODIGO] texto"
  if (!r || !r.ok) throw new Error(`[${(r && r.code) || 'ERR'}] ${(r && r.error) || 'falha'}`);
  return r.data;
};

// Um único listener por canal no preload; a página registra callbacks aqui (sem vazar ipcRenderer).
const subs = {};
function on(channel) {
  if (!subs[channel]) {
    subs[channel] = new Set();
    ipcRenderer.on(channel, (_e, payload) => { for (const fn of subs[channel]) { try { fn(payload); } catch (err) { console.error(err); } } });
  }
  return (fn) => { subs[channel].add(fn); return () => subs[channel].delete(fn); };
}

contextBridge.exposeInMainWorld('bancada', {
  // v0.7: 'win32' no Windows, 'darwin' no Mac (atalhos com Ctrl × ⌘ e textos "PC" × "Mac")
  platform: process.platform,
  projects: {
    list: call('projects:list'), create: call('projects:create'), update: call('projects:update'),
    swapFocus: call('projects:swapFocus'), discover: call('projects:discover'), git: call('projects:git'),
    setActive: call('projects:setActive'), reorder: call('projects:reorder'),
  },
  items: {
    list: call('items:list'), create: call('items:create'), update: call('items:update'),
    remove: call('items:delete'), today: call('items:today'), reorder: call('items:reorder'),
  },
  terminals: { byIds: call('terminals:byIds'), list: call('terminals:list'), save: call('terminals:save'), remove: call('terminals:remove'), archive: call('terminals:archive'), unarchive: call('terminals:unarchive'), archived: call('terminals:archived'), newConversation: call('terminals:newConversation'), initialPrompt: call('terminals:initialPrompt'), reorder: call('terminals:reorder') },
  engines: { list: call('engines:list'), check: call('engines:check'), details: call('engines:details'), add: call('engines:add'), update: call('engines:update'),
    remove: call('engines:remove'), setDefault: call('engines:setDefault'), suggest: call('engines:suggest'), onChanged: on('engines:changed') },
  pty: {
    create: call('pty:create'), kill: call('pty:kill'), paste: call('pty:paste'), live: call('pty:live'), replay: call('pty:replay'),
    write: (id, data) => ipcRenderer.send('pty:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
    onData: on('pty:data'), onExit: on('pty:exit'), onSize: on('pty:size'), onUrl: on('pty:url'),
  },
  sessions: {
    forProject: call('sessions:forProject'), unassigned: call('sessions:unassigned'),
    assign: call('sessions:assign'), rescan: call('sessions:rescan'), onChanged: on('sessions:changed'),
  },
  summary: { refresh: call('summary:refresh'), status: call('summary:status') },
  today: { suggest: call('today:suggest'), set: call('today:set') },
  settings: { get: call('settings:get'), set: call('settings:set') },
  app: { importPromptPad: call('app:importPromptPad'), pickFolder: call('app:pickFolder'), openInCursor: call('app:openInCursor') },
  capture: { submit: call('capture:submit'), hide: call('capture:hide'), onOpen: on('capture:open') },
  remote: { status: call('remote:status'), enable: call('remote:enable'), disable: call('remote:disable'), devices: call('remote:devices'),
    revoke: call('remote:revoke'), pairStart: call('remote:pairStart'), onClients: on('remote:clients') },
  // v0.9 permissão
  attention: { sources: call('attention:sources'), queue: call('attention:queue'), summary: call('attention:summary'), dismissSummary: call('attention:dismissSummary'), signal: call('attention:signal'),
    onChanged: on('attention:changed'), onSummary: on('attention:summary'), onCrowd: on('attention:crowd'), onOpen: on('attention:open') },   // v0.9 atenção
  perm: { list: call('perm:list'), answer: call('perm:answer'), onChanged: on('perm:changed') },
  // v0.9 codex
  codex: { state: call('codex:state'), onChanged: on('codex:changed') },
  // 1.1 IA local (servidor da rede): ajustes, teste, instalação do pi, ponto de volta e Desfazer
  localai: { get: call('localai:get'), set: call('localai:set'), test: call('localai:test'), install: call('localai:install'), busy: call('localai:busy'),
    checkpoints: call('localai:checkpoints'), undoPreview: call('localai:undoPreview'), undo: call('localai:undo'), protect: call('localai:protect'), onTunnel: on('localai:tunnel') },
  // v0.9 sinais
  sinais: { openingContext: call('sinais:openingContext'), setOpeningContext: call('sinais:setOpeningContext') },
  // v1.0 dash: painel de Produção
  production: { snapshot: call('production:snapshot'), setStuckDays: call('production:setStuckDays') },
  // v1.0 retomar
  retomar: { onde: call('retomar:onde'), ondeFechar: call('retomar:ondeFechar'), ondeAprovar: call('retomar:ondeAprovar'), onChanged: on('retomar:changed'), onDisparou: on('lembretes:disparou') },
  decisoes: { list: call('decisoes:list'), criar: call('decisoes:criar'), apagar: call('decisoes:apagar') },
  lembretes: { list: call('lembretes:list'), parse: call('lembretes:parse'), criar: call('lembretes:criar'), feito: call('lembretes:feito'), adiar: call('lembretes:adiar'), apagar: call('lembretes:apagar') },
  // v1.0 orq
  orq: { list: call('orq:list'), start: call('orq:start'), pasteInstruction: call('orq:pasteInstruction'), askResolve: call('orq:askResolve'), clearConflict: call('orq:clearConflict'), forget: call('orq:forget'), onChanged: on('orq:changed'), onOpen: on('orq:open') },
  asks: { list: call('asks:list'), answer: call('asks:answer'), answerLocal: call('asks:answerLocal'), dismiss: call('asks:dismiss'), onChanged: on('asks:changed') },
  // v0.9 conversa
  chats: { list: call('chats:list'), create: call('chats:create'), onChanged: on('chats:changed'), onWarn: on('chats:warn'), onOpen: on('chat:open') },
  activity: { list: call('activity:list'), onChanged: on('activity:changed') },
  pulse: { list: call('pulse:list'), onChanged: on('pulse:changed') },
  links: { resolve: call('links:resolve'), readMd: call('links:readMd'), openDir: call('links:openDir'), reveal: call('links:reveal'), openUrl: call('links:openUrl') },
  servers: { list: call('servers:list'), refresh: call('servers:refresh'), edit: call('servers:edit'), onChanged: on('servers:changed') },
  claude: { states: call('claude:states'), seen: call('claude:seen'), context: call('claude:context'), onState: on('claude:state') },
  ui: { focusTerm: call('ui:focusTerm'), onGoTerminal: on('ui:goTerminal'), layoutGet: call('ui:layoutGet'), layoutSet: call('ui:layoutSet'), onReport: on('ui:report') },
  diag: { report: call('diag:report') },
  limits: { get: call('limits:get'), onChanged: on('limits:changed') },
  feedback: { current: call('feedback:current'), answer: call('feedback:answer'), dismiss: call('feedback:dismiss'), onCard: on('feedback:card') },
  files: { roots: call('files:roots'), list: call('files:list'), read: call('files:read'), reveal: call('files:reveal'), openInCursor: call('files:openInCursor'),
    // caminho de um arquivo solto do Finder (o Electron não expõe mais File.path)
    pathFor: (file) => { try { return webUtils.getPathForFile(file) || null; } catch { return null; } } },
  git: { status: call('git:status'), diff: call('git:diff'), commit: call('git:commit') },
  changes: { summary: call('changes:summary'), onSummary: on('changes:summary') },   // v1.0 diff
  attach: { clipboard: call('attach:clipboard'), image: call('attach:image') },
  clip: { read: call('clip:read'), write: call('clip:write') },   // 1.0.5 copiar/colar
  // v0.9 recorte: o recorte cai direto no terminal; só resta o Desfazer (send/cancel da prévia saíram)
  shot: { screen: call('shot:screen'), undo: call('shot:undo'), abort: call('shot:abort'), status: call('shot:status') },
  voice: { status: call('voice:status'), download: call('voice:download'), cancel: call('voice:cancel'), setModel: call('voice:setModel'),
    transcribe: call('voice:transcribe'), openHelp: call('voice:openHelp'), onProgress: on('voice:progress') },
  preview: { open: call('preview:open') },
  update: { status: call('update:status'), check: call('update:check'), setAuto: call('update:setAuto'), installNow: call('update:installNow'), openReleases: call('update:openReleases'),
    onChanged: on('update:changed'), onOpen: on('update:open') },
  icon: { get: call('icon:get'), set: call('icon:set') },
  updateRollback: { info: call('update:rollbackInfo'), run: call('update:rollback') },   // v1.0 update
  win: { health: call('win:health') },   // v1.0 win
  ai: { installed: call('ai:installed'), status: call('ai:status'), install: call('ai:install'), update: call('ai:update'), cancel: call('ai:cancel'),
    shellCheck: call('ai:shellCheck'), fixShell: call('ai:fixShell'), firstProject: call('ai:firstProject'), onLog: on('ai:log') },
  // v0.9 tarefa isolada
  tasks: { list: call('tasks:list'), create: call('tasks:create'), summary: call('tasks:summary'), conclude: call('tasks:conclude'), discard: call('tasks:discard') },
  // v0.9 github
  github: { estado: call('github:estado'), guardar: call('github:guardar'), mandar: call('github:mandar'), trazer: call('github:trazer'), criar: call('github:criar'),
    contas: call('github:contas'), trocarConta: call('github:trocarConta'), finishLogin: call('github:finishLogin'), instalar: call('github:instalar'),
    cancelar: call('github:cancelar'), repos: call('github:repos'), raiz: call('github:raiz'), clonar: call('github:clonar'), onLog: on('github:log') },
  // v1.0 perm: propostas da IA que a pessoa aprova (approvals.js)
  denials: { list: call('denials:list'), dismiss: call('denials:dismiss'), allowOnce: call('denials:allowOnce'), onChanged: on('denials:changed') },
  approvals: { list: call('approvals:list'), approve: call('approvals:approve'), discard: call('approvals:discard'), bulkOld: call('approvals:bulkOld'), onChanged: on('approvals:changed') },
  // v0.9 github (fim)
  system: { checkup: call('system:checkup'), installTools: call('system:installTools') },   // v1.0 cel E10
  onDataChanged: on('data:changed'),
  onMorning: on('morning:open'),
});
