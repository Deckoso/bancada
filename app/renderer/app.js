// Tela principal da Bancada. Princípios (BLUEPRINT): capturar < 2 s · 1 próximo passo · sem culpa · retomar em 1 clique.
// Emenda 1 (2026-11-05): o MOTOR (ex.: athena-os) é o cérebro — terminais de Claude abrem dentro dele, focados no projeto.
// Tudo arrastável: projetos (ordem e foco↔estante), notas/prompts (ordem e entre projetos), abas, cartões do painel, Hoje.
'use strict';
(function () {
  const { h, clear, $, ago, today, toast, modal, editable, errCode, T } = window.UI;
  const { draggable, sortable, dropTarget } = window.DnD;
  const B = window.bancada;
  // v0.7 Windows: Ctrl no lugar do ⌘ (com Shift onde a tecla sozinha é do terminal: Ctrl+T, Ctrl+J… o Claude usa)
  const WIN = T.win;
  const HOST = T.host;
  const HOST_PATH_HINT = T.win ? 'C:\\caminho\\da\\pasta' : '/caminho/da/pasta';   // v0.9 várias pastas
  if (WIN) document.body.classList.add('win');
  const K = WIN ? { n: (i) => `Ctrl+${i}`, t: 'Ctrl+Shift+T', split: 'Ctrl+Shift+\\', enter: 'Ctrl+Enter', note: 'Alt+Espaço' }
    : { n: (i) => `⌘${i}`, t: '⌘T', split: '⌘\\', enter: '⌘↩', note: '⌥Space' };

  const KIND_LABEL = { software: 'Software', live: 'Live', musica: 'Música', outro: 'Outro' };
  const TYPE_LABEL = { note: 'Nota', idea: 'Ideia', prompt: 'Prompt', reminder: 'Lembrete', step: 'Passo' };
  const SRC_LABEL = { user: 'você', heuristic: 'automático', ai: 'IA' };
  const STARTUPS = [
    ['bancada:claude', 'Claude (Anthropic)'],
    ['bancada:codex', 'Codex (ChatGPT), na pasta do projeto'],
    ['bancada:agy', 'Google (Antigravity), na pasta do projeto'],
    ['bancada:local', 'IA local (servidor da sua rede), na pasta do projeto'],
    ['bancada:engine', 'Terminal na pasta do motor'],
    ['', 'Terminal na pasta do projeto'],
    ['npm run dev', 'npm run dev (na pasta do projeto)'],
  ];
  const AI_OF = { 'bancada:claude': 'claude', 'bancada:codex': 'codex', 'bancada:agy': 'google' };
  const AI_ICON = { claude: '✳︎', codex: '◎', google: '✦', local: '⌂' };
  // 1.1 IA local: nome padrão do terminal (⌂ modelo padrão) e se o botão aparece (projeto com pasta + instalada e configurada)
  const localName = () => `${AI_ICON.local} ${(S.localai && S.localai.model) || 'IA local'}`;
  const canLocal = (p) => !!((p.paths || [])[0] && S.localai && S.localai.ready && window.LocalAIUI && window.LocalAIUI.available());
  // 1.0.5: IA principal (Ajustes → Assistentes de IA). Mesma regra do processo principal (app/main/ai-main.js):
  // a escolhida, se instalada; senão o automático de antes (Claude, senão Codex, senão Google).
  const AI_TOKEN = { claude: 'bancada:claude', codex: 'bancada:codex', google: 'bancada:agy' };
  const AI_LABEL = { claude: 'Claude', codex: 'Codex', google: 'Google' };
  // v0.9 github: o quadro 'Nuvem' vem logo depois do próximo passo
  const CARD_IDS = ['where', 'next', 'cloud', 'pending', 'prompts', 'notes', 'commands', 'sessions'];

  const S = {
    projects: [], engines: [], view: 'project', activeId: null, settings: {}, aiInstalled: {}, localai: { ready: false, model: '' },
    layout: {}, activeTab: {}, shelfOpen: false, archivedN: {},   // v0.9 permissão: archivedN = quantos terminais arquivados por projeto
    tree: null, focusTerm: null, cst: {}, ctx: {}, urls: {}, panelTab: load('bancada.panelTab', 'project'),
    cardOrder: load('bancada.cardOrder', CARD_IDS), collapsed: load('bancada.collapsed', { sessions: false, commands: true }),
  };
  // v0.9 tarefa isolada: tarefas abertas por projeto (a lista vem do banco; o chip da aba cruza pelo caminho da cópia)
  S.tasks = {}; S.orphanSeen = {};
  function load(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v || d; } catch { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }

  const proj = (id) => S.projects.find(p => p.id === id);
  const focusProjects = () => S.projects.filter(p => p.status === 'focus').sort((a, b) => a.position - b.position);
  const shelfProjects = () => S.projects.filter(p => p.status === 'shelf').sort((a, b) => a.position - b.position);
  const defaultEngine = () => S.engines.find(e => e.is_default) || null;
  function engineFor(p) {
    if (!p || p.engine_id === 'none') return null;
    return (p.engine_id && S.engines.find(e => e.id === p.engine_id)) || defaultEngine();
  }
  const CHAT_ID = 'conversa';   // v0.9 conversa: projeto de sistema que guarda os terminais da Conversa Simples
  const newId = () => 't' + Math.random().toString(36).slice(2, 12);

  // ---------------- carga ----------------
  async function loadProjects() { S.projects = await B.projects.list(); }
  async function loadEngines() { S.engines = await B.engines.list(); }

  async function boot() {
    if (window.__REMOTE) document.body.classList.add('remote');
    window.Terminals.init($('#terms'), { onFocus: (id) => focusPane(id) });
    S.settings = await B.settings.get();
    applyTheme(S.settings.theme);
    // v0.9 nível: dicas por botão e balões de primeira vez (só no nível iniciante)
    if (window.HelpUI) { window.HelpUI.init({ save: saveSettings }); window.HelpUI.apply(S.settings); }
    // v0.9 nível (fim)
    await Promise.all([loadProjects(), loadEngines(), refreshAiInstalled(), refreshLocalAi()]);
    bindChrome();
    bindLive();
    bindChats();   // v0.9 conversa
    window.AskUI.init({ goTerm: (pid, tid) => goTerminal(pid, tid) });
    // v1.0 diff: cartão "o que mudou" ao fim do turno; "Ver mudanças" abre a aba Mudanças do projeto
    if (window.LocalAIUI) window.LocalAIUI.init({ info: (id) => { const m = meta(id); return m ? { startup: m.t.startup, projectId: m.p.id } : null; }, openChanges: (pid) => { if (pid && S.activeId !== pid) { S.activeId = pid; B.projects.setActive(pid).catch(() => {}); renderHead(); } S.panelTab = 'changes'; save('bancada.panelTab', 'changes'); renderPanel(); } });
    if (window.ChangesUI) window.ChangesUI.init({ openChanges: (pid) => { if (pid && S.activeId !== pid) { S.activeId = pid; B.projects.setActive(pid).catch(() => {}); renderHead(); } S.panelTab = 'changes'; save('bancada.panelTab', 'changes'); renderPanel(); } });
    if (window.PermUI) window.PermUI.init({ goTerm: (pid, tid) => goTerminal(pid, tid) });   // v0.9 permissão
    if (window.RetomarUI) window.RetomarUI.init();   // v1.0 retomar
    if (window.PendingUI) window.PendingUI.init();   // v1.0 perm: destaque da fila quando a IA espera você
    if (window.DenialsUI) window.DenialsUI.init({ goTerm: (pid, tid) => goTerminal(pid, tid) });   // v1.0 perm: IA barrada
    // v1.0 perm: sugestões da IA para guardar · 1.0.2: na seção Avisos do painel direito, dizendo de qual terminal veio
    if (window.ApprovalsUI) window.ApprovalsUI.init({ goTerm: (pid, tid) => goTerminal(pid, tid), activeProject: () => S.activeId,
      where: (a) => {
        const pr = proj(a.project_id); const t = a.term_id ? (S.layout[a.project_id] || []).find(x => x.id === a.term_id) : null;
        if (a.project_id === S.activeId) return t ? t.name : '';
        return [pr ? pr.name : null, t ? t.name : null].filter(Boolean).join(' · ');
      } });
    bindPanelToggle();   // 1.0.2
    if (window.ProductionUI) window.ProductionUI.init({ goProject: (pid) => go('project', pid) });   // v1.0 dash
    if (window.AcabouUI && window.AcabouUI.init) window.AcabouUI.init({ state: (id) => S.cst[id] || null, hhmm });   // v1.0 cel T10.4
    if (window.CelUI) window.CelUI.init({ goTerm: (pid, tid) => goTerminal(pid, tid) });   // v1.0 cel: selo e "Pedir tarefa" (só no celular)
    // v1.0 orq: Tarefa dividida (aba "Dividida", botão "Dividir em tarefas"; as tarefas de cada parte são as Tarefas isoladas de sempre)
    if (window.OrqUI) window.OrqUI.init({ activeProject: () => S.activeId, goTerm: (pid, tid) => goTerminal(pid, tid),
      onTabsChange: () => { if (S.view === 'project') { if (S.panelTab === 'split' && !window.OrqUI.hasFor(S.activeId)) { S.panelTab = 'project'; save('bancada.panelTab', 'project'); } renderPanel(); } },
      onOpen: async ({ projectId, termIds }) => { await loadProjects(); delete S.layout[projectId]; S.panelTab = 'split'; save('bancada.panelTab', 'split'); await goTerminal(projectId, (termIds || [])[0]); },
      reopenTerm: async (pid, task, name) => { const p = proj(pid); if (!p) return; await openTaskClaude(p, task, name); await goTerminal(pid, S.activeTab[pid]); },
      concludeTask: (task) => concludeModal(task), discardTask: (task) => discardTask(task) });
    // v0.9 atenção: painel "Quem precisa de mim", Modo foco, resumo em lote, agentes demais e "esfriando"
    if (window.AttentionUI) window.AttentionUI.init({ goTerm: (pid, tid) => goTerminal(pid, tid), goProject: (pid) => go('project', pid), onCooling: () => renderSide() });
    // v0.8: 🎤 no cabeçalho do painel (o texto cai no terminal sem Enter)
    if (window.CameraUI) window.CameraUI.init({ currentTerm: () => S.focusTerm, termName: (id) => { const m = meta(id); return m ? `${shortName(m.p.name)} · ${m.t.name}` : null; } });
    if (window.UpdateUI) window.UpdateUI.init();
    if (window.VoiceUI) window.VoiceUI.init({ currentTerm: () => S.focusTerm, termName: (id) => { const m = meta(id); return m ? `${shortName(m.p.name)} · ${m.t.name}` : null; } });
    // v0.6: .md clicado no terminal abre na prévia de arquivo (a mesma janela da aba Arquivos), formatado
    if (window.MdView) window.MdView.setTarget((doc) => {
      const L = B.links || {}; let body = null;
      modal((c, close) => {
        c.classList.add('xwide');
        const kb = doc.size > 1048576 ? `${(doc.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(doc.size / 1024))} KB`;
        const actions = h('div', { class: 'row wrap' },
          window.MdView.canBack() ? h('button', { 'data-help': 'voltar', class: 'aurora-btn aurora-btn--glass sm', onclick: () => { close(); window.MdView.back(); } }, '← Voltar') : null,
          L.reveal ? h('button', { 'data-help': 'arquivo-revelar', class: 'aurora-btn aurora-btn--glass sm', onclick: () => L.reveal(doc.path).catch(e => toast(e.message)) }, T.reveal) : null,
          h('button', { 'data-help': 'arquivo-colar', class: 'aurora-btn aurora-btn--glass sm', title: 'Cola o caminho no terminal em foco', onclick: async () => { if (await pasteToTerminal(window.Terminals.quote(doc.path) + ' ')) close(); } }, 'Colar caminho no terminal'),
          h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: close }, 'Fechar'));
        body = h('div', { class: 'md-body md-modal' });
        c.append(h('div', { class: 'fp-head' }, h('h2', { class: 'mono', title: doc.path, text: doc.name }), h('span', { class: 'muted small', text: `${doc.dir.replace(/^\/Users\/[^/]+/, '~')} · ${kb}` })), actions, body);
      });
      return body ? { body } : null;
    });
    if (window.ActivityUI) window.ActivityUI.init({ goTerm: (pid, tid) => goTerminal(pid, tid), terms: officeTerms, projects: officeProjects, termInfo: (id) => { const m = meta(id); return m && m.p ? { projectId: m.p.id } : null; },
      openOffice: () => { S.panelTab = 'office'; save('bancada.panelTab', 'office'); renderPanel(); document.body.classList.add('m-panel-open'); },
      // v0.6: quadro de pendências na parede do Escritório 3D (só o texto curto; clique leva ao painel Projeto)
      pending: async () => { const l = (await B.items.list(S.activeId)).filter(i => i.type === 'pending' && i.state === 'active'); return { items: l.slice(0, 4).map(i => String(i.text || '').slice(0, 80)), total: l.length }; },
      openPending: () => { S.panelTab = 'project'; save('bancada.panelTab', 'project'); renderPanel(); } });
    await loadLive();
    await restoreTree().catch(() => {});
    B.onDataChanged(async (ev) => {
      // v0.9 tarefa isolada: tarefa criada/juntada/descartada (aqui ou em outro aparelho)
      if (ev.kind === 'tasks' && ev.project_id) { await afterTaskChange(ev.project_id).catch(() => {}); return; }
      if (ev.kind === 'project' || ev.kind === 'items') {
        await loadProjects(); renderSide();
        if (S.view === 'project' && (!ev.project_id || ev.project_id === S.activeId)) { renderHead(); renderPanel(); }
        if (S.view === 'inbox') renderInbox();
        if (S.view === 'today') renderToday();
      }
    });
    B.sessions.onChanged(async ({ projects }) => { await loadProjects(); renderSide(); if (projects.includes(S.activeId)) renderPanel(); });
    B.engines.onChanged(async () => { await loadEngines(); if (S.view === 'project') { renderHead(); renderPanel(); } toast('Motor atualizado: comandos e skills relidos'); });
    B.onMorning(() => go('today'));

    if (!S.settings.onboarded) { renderSide(); go('today'); welcome(); return; }
    // v0.9 nível: quem já usava a Bancada responde uma vez qual é o nível (o celular só segue o que o computador escolheu)
    if (S.settings.level_ask && !window.__REMOTE) setTimeout(levelAsk, 600);
    // v0.9 nível (fim)
    const bad = S.engines.filter(e => e.status && !e.status.ok);
    if (bad.length) toast(`Motor "${bad[0].name}" não encontrado em ${bad[0].path}. Confira em Ajustes.`, 7000);
    const fromTree = S.focusTerm && meta(S.focusTerm);
    const first = fromTree ? fromTree.p : focusProjects()[0];
    const seen = localStorage.getItem('bancada.today_seen');
    if (seen !== today()) { localStorage.setItem('bancada.today_seen', today()); go('today'); }
    else if (first) go('project', first.id); else go('today');
  }

  function applyTheme(t) {
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  }

  // ---------------- v0.9 conversa: Conversa Simples ----------------
  // Cada conversa é um terminal do projeto de sistema CHAT_ID; a lateral lista as 3 últimas.
  async function openChat(id) {
    await loadProjects();
    const p = proj(CHAT_ID); if (!p) return;
    S.layout[p.id] = await B.terminals.list(p.id);
    if (!S.layout[p.id].some(t => t.id === id)) { toast('Essa conversa não está mais aqui.'); if (window.ChatUI) window.ChatUI.refresh(); return; }
    S.activeTab[p.id] = id;
    await go('project', p.id, { fromTab: true });
  }
  let creatingChat = false;
  // 1.1.1: engine = 'claude' | 'codex' | 'agy' escolhida pela pessoa; sem engine = IA principal (⌘N, botão da lateral)
  async function newChat(engine) {
    if (window.__REMOTE || !B.chats || !B.chats.create || creatingChat) return;
    creatingChat = true;   // um clique por vez: a conversa nova abre antes de aceitar outro pedido
    try {
      const r = await B.chats.create(engine ? { engine } : {});
      if (window.ChatUI) await window.ChatUI.refresh();
      await openChat(r.chat.id);
    } catch (e) { toast(String(e.message || e).replace(/^\[[A-Z_]+\]\s*/, '')); }
    finally { creatingChat = false; }
  }
  // a rotação tirou conversas da lista: some o terminal delas da tela
  async function onChatsChanged(ev) {
    for (const id of (ev && ev.removed) || []) await forgetTerminal(CHAT_ID, { id }).catch(() => {});
    if (window.ChatUI) await window.ChatUI.refresh();
    if (ev && ev.removed && ev.removed.length && S.activeId === CHAT_ID) { S.layout[CHAT_ID] = await B.terminals.list(CHAT_ID).catch(() => S.layout[CHAT_ID] || []); await renderPanes(); renderTabs(); }
    renderSide();
  }
  // levar/criar projeto: abre o terminal novo no projeto de destino
  async function onChatOpen({ projectId, termId }) {
    await loadProjects(); delete S.layout[projectId];
    await goTerminal(projectId, termId);
  }
  function bindChats() {
    if (!window.ChatUI) return;
    window.ChatUI.init({ open: (id) => openChat(id), create: (engine) => newChat(engine),
      ais: () => { const main = mainAi(); return [main, ...['claude', 'codex', 'google'].filter(x => x !== main)].map(id => ({ id, engine: id === 'google' ? 'agy' : id, label: AI_LABEL[id], icon: AI_ICON[id], installed: !!S.aiInstalled[id], main: id === main })); },   // 1.1.1
      isOn: (id) => S.view === 'project' && S.activeId === CHAT_ID && S.focusTerm === id, dot: (id) => dotFor(id) });
    window.ChatUI.bindButton();
    const kbd = document.getElementById('chat-kbd'); if (kbd && !window.__REMOTE) kbd.textContent = WIN ? 'Ctrl+Shift+N' : '⌘N';
    if (B.chats) {
      B.chats.onChanged((ev) => onChatsChanged(ev).catch(() => {}));
      B.chats.onWarn((ev) => toast((ev && ev.message) || 'Não consegui arrumar a lista de conversas.', 8000));
      B.chats.onOpen((ev) => onChatOpen(ev).catch(() => {}));
    }
    window.ChatUI.refresh();
  }
  // v0.9 conversa (fim)

  // ---------------- navegação ----------------
  async function go(view, projectId, opts) {
    S.view = view;
    document.body.classList.remove('m-side-open');
    if (projectId) { S.activeId = projectId; B.projects.setActive(projectId).catch(() => {}); }
    for (const v of ['project', 'today', 'inbox']) $(`#view-${v}`).classList.toggle('hidden', v !== view);
    $('#view-prod').classList.toggle('hidden', view !== 'prod');   // v1.0 dash
    if (view !== 'prod' && window.ProductionUI) window.ProductionUI.unmount();   // v1.0 dash
    $('#panel').classList.toggle('hidden', view !== 'project');
    $('#panel-toggle').classList.toggle('hidden', view !== 'project');   // 1.0.2
    renderSide();
    if (window.RetomarUI) { if (view === 'project' && projectId !== CHAT_ID) window.RetomarUI.mountOnde(S.activeId); else window.RetomarUI.unmountOnde(); }   // v1.0 retomar: "onde parei em 3 linhas"
    if (view === 'project') { renderHead(); renderPanel(); await showTerminals(opts); }
    else { clear($('#proj-head')).appendChild(h('div', { class: 'head-title' }, h('h1', { text: view === 'today' ? 'Hoje' : view === 'prod' ? 'Produção' : 'Inbox' }))); }
    if (view === 'prod' && window.ProductionUI) window.ProductionUI.mount($('#view-prod'));   // v1.0 dash
    if (view === 'today') renderToday();
    if (view === 'inbox') renderInbox();
    if (window.HelpUI) window.HelpUI.tick();   // v0.9 nível: talvez seja hora de um balão de primeira vez
  }

  // 1.0.2: painel direito recolhível. A seta na borda recolhe; recolhido, fica um botão fino (com a contagem de avisos) que traz de volta.
  // Recolhido = nada montado lá dentro (o Escritório 3D e a lista de arquivos param), e o terminal ganha a largura do painel.
  // No celular o painel já é gaveta: a seta não existe e o estado não se aplica.
  function applyPanelClosed() {
    const closed = !!S.panelClosed && !window.__REMOTE;
    document.body.classList.toggle('panel-closed', closed);
    const t = $('#panel-toggle'); if (!t) return;
    const label = closed ? 'Mostrar o painel' : 'Recolher o painel';
    t.title = label; t.setAttribute('aria-label', label);
    $('#pt-arrow').textContent = closed ? '‹' : '›';
    if (window.AvisosUI) window.AvisosUI.refresh();
  }
  function bindPanelToggle() {
    S.panelClosed = load('bancada.panelClosed', false) === true;
    applyPanelClosed();
    $('#panel-toggle').addEventListener('click', () => {
      S.panelClosed = !S.panelClosed; save('bancada.panelClosed', S.panelClosed);
      applyPanelClosed();
      if (!S.panelClosed && S.view === 'project') renderPanel();
      else if (S.panelClosed) { if (window.ActivityUI) window.ActivityUI.Office.unmount(); if (window.FilesPanel) window.FilesPanel.stop(); }
    });
  }

  // celular/iPad: gavetas e barra de teclas do terminal
  const KEYS = { esc: '\x1b', tab: '\t', stab: '\x1b[Z', up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D', enter: '\r', ctrlc: '\x03', slash: '/' };
  function bindMobile() {
    $('#m-side-btn').addEventListener('click', () => { document.body.classList.toggle('m-side-open'); document.body.classList.remove('m-panel-open'); });
    $('#m-panel-btn').addEventListener('click', () => { document.body.classList.toggle('m-panel-open'); document.body.classList.remove('m-side-open'); });
    $('#m-scrim').addEventListener('click', () => document.body.classList.remove('m-side-open', 'm-panel-open'));
    for (const b of document.querySelectorAll('#keybar button')) {
      // pointerdown + preventDefault: não tira o foco do terminal (o teclado do celular continua aberto)
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const tid = focusedTerminal();
        if (tid) { B.pty.write(tid, KEYS[b.dataset.seq]); window.Terminals.focus(tid); }
      });
    }
  }

  function bindChrome() {
    bindMobile();
    $('#nav-today').addEventListener('click', () => go('today'));
    $('#nav-inbox').addEventListener('click', () => go('inbox'));
    $('#nav-prod').addEventListener('click', () => go('prod'));   // v1.0 dash
    { const pk = document.getElementById('prod-kbd'); if (pk && !window.__REMOTE) pk.textContent = T.prodKey; }   // v1.0 dash
    $('#shelf-toggle').addEventListener('click', () => { S.shelfOpen = !S.shelfOpen; renderSide(); });
    $('#btn-new-project').addEventListener('click', () => newProjectModal());
    $('#btn-guided').addEventListener('click', () => guidedModal());
    $('#btn-settings').addEventListener('click', () => settingsModal());
    document.addEventListener('keydown', (e) => {
      if (!(WIN ? e.ctrlKey && !e.altKey : e.metaKey) || !$('#modal').classList.contains('hidden')) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const sh = !WIN || e.shiftKey;          // Windows: letras só com Ctrl+Shift
      if (!(WIN && e.shiftKey) && ['1', '2', '3', '4', '5'].includes(k)) { const p = focusProjects()[Number(k) - 1]; if (p) { e.preventDefault(); go('project', p.id); } }
      if (sh && k === 't' && S.view === 'project') { e.preventDefault(); newTerminalModal(); }
      if (sh && k === 'j') { e.preventDefault(); go('today'); }
      if (sh && k === 'd' && e.shiftKey) { e.preventDefault(); go('prod'); }   // v1.0 dash: Produção (⌘⇧D)
      if (sh && k === 'l' && window.RetomarUI) { e.preventDefault(); window.RetomarUI.openLembretes(S.view === 'project' ? proj(S.activeId) : null); }   // v1.0 retomar
      if (sh && k === 'n' && !window.__REMOTE) { e.preventDefault(); newChat(); }   // v0.9 conversa
      if (sh && (k === '\\' || (WIN && k === '|')) && S.view === 'project') { e.preventDefault(); splitMenu(); }
    });

    // arrastar: projetos entre Foco e Estante (os contêineres são fixos — registra uma vez só)
    const onProjectDrop = (target) => async (ids, payload) => {
      const p = proj(payload.id); if (!p) return;
      try {
        if (p.status !== target) await B.projects.update(p.id, { status: target });
        const other = target === 'focus' ? shelfProjects() : focusProjects();
        await B.projects.reorder([...ids, ...other.map(x => x.id).filter(id => !ids.includes(id))]);
      } catch (e) {
        if (errCode(e) === 'FOCUS_FULL') { await loadProjects(); bringToFocus(p); return; }
        toast(e.message);
      }
      await loadProjects(); renderSide(); if (S.activeId === p.id) renderHead();
    };
    sortable($('#focus-list'), { accepts: (d) => d.kind === 'project', itemSelector: '.nav-proj', onDrop: onProjectDrop('focus') });
    sortable($('#shelf-list'), { accepts: (d) => d.kind === 'project', itemSelector: '.nav-proj', onDrop: onProjectDrop('shelf') });
    dropTarget($('#shelf-toggle'), { accepts: (d) => d.kind === 'project', onDrop: (d) => { S.shelfOpen = true; onProjectDrop('shelf')([...shelfProjects().map(x => x.id), d.id], d); } });
    // soltar uma nota/prompt no Hoje ou na Inbox
    dropTarget($('#nav-today'), { accepts: (d) => d.kind === 'item', onDrop: (d) => addItemToToday(d.id) });
    dropTarget($('#nav-inbox'), { accepts: (d) => d.kind === 'item', onDrop: (d) => moveItem(d.id, 'inbox') });
    // abas de terminal
    sortable($('#tabs'), { accepts: (d) => d.kind === 'tab', itemSelector: '.tab[data-id]', axis: 'x', onDrop: async (ids) => {
      const p = proj(S.activeId); if (!p) return;
      S.layout[p.id] = ids.map(id => S.layout[p.id].find(t => t.id === id)).filter(Boolean);
      await B.terminals.reorder(p.id, ids).catch(e => toast(e.message)); renderTabs();
    } });
    // cartões do painel
    sortable($('#panel-body'), { accepts: (d) => d.kind === 'card', itemSelector: '.card[data-id]', onDrop: (ids) => { S.cardOrder = ids; save('bancada.cardOrder', ids); renderPanel(); } });
  }

  async function moveItem(itemId, projectId) {
    try { await B.items.update(itemId, { project_id: projectId }); } catch (e) { toast(e.message); return; }
    const p = proj(projectId); toast(`Movido para ${p ? p.name : 'Inbox'}`);
    if (S.view === 'project') renderPanel(); if (S.view === 'inbox') renderInbox(); renderSide();
  }

  // ---------------- barra lateral ----------------
  function renderSide() {
    const fl = clear($('#focus-list'));
    const limit = S.settings.focus_limit || 3;
    for (const [i, p] of focusProjects().entries()) fl.appendChild(projectNav(p, K.n(i + 1)));
    $('#focus-hint').textContent = `${focusProjects().length}/${limit}`;
    if (!focusProjects().length) fl.appendChild(h('div', { class: 'nav-empty', text: 'Nada em foco. Arraste um projeto da estante para cá.' }));
    const sl = clear($('#shelf-list'));
    sl.classList.toggle('collapsed', !S.shelfOpen);
    $('#shelf-toggle').classList.toggle('open', S.shelfOpen);
    for (const p of shelfProjects()) sl.appendChild(projectNav(p));
    if (!shelfProjects().length) sl.appendChild(h('div', { class: 'nav-empty', text: 'Estante vazia.' }));
    if (window.ChatUI) window.ChatUI.paint();   // v0.9 conversa
    $('#nav-today').classList.toggle('on', S.view === 'today');
    $('#nav-prod').classList.toggle('on', S.view === 'prod');   // v1.0 dash
    $('#nav-inbox').classList.toggle('on', S.view === 'inbox');
    B.items.list('inbox').then(items => { $('#inbox-count').textContent = items.length || ''; }).catch(() => {});
    B.items.today(today()).then(items => { const open = items.filter(i => i.state !== 'done').length; $('#today-count').textContent = items.length ? `${items.length - open}/${items.length}` : ''; }).catch(() => {});
  }

  function projectNav(p, kbd) {
    const live = window.Terminals.liveCount(p.id);
    const st = projectState(p.id);
    const el = h('button', { 'data-help': 'projeto-item', class: `nav-proj ${S.view === 'project' && S.activeId === p.id ? 'on' : ''}`, dataset: { id: p.id }, onclick: () => go('project', p.id) },
      h('div', { class: 'np-row' },
        h('span', { class: `dot ${st ? 'st-' + st : live ? 'live' : ''}`, title: st ? `Claude: ${STATE_LABEL[st]}` : live ? `${live} terminal(is) aberto(s)` : '' }),
        h('span', { class: 'np-name', text: p.name }),
        kbd ? h('span', { class: 'kbd', text: kbd }) : h('span', { class: 'np-when', text: ago(p.last_touched_at) })),
      // v0.9 atenção: "esfriando há 2 dias" (cinza, sem contador, sem cor de alarme)
      p.status === 'focus' && window.AttentionUI && window.AttentionUI.coolingOf(p.id) ? h('div', { class: 'np-cool', text: window.AttentionUI.coolingOf(p.id).text }) : null,
      p.status === 'focus' && p.next_step ? h('div', { class: 'np-next', text: '→ ' + p.next_step }) : null);
    draggable(el, { kind: 'project', id: p.id, text: p.name });
    dropTarget(el, { accepts: (d) => d.kind === 'item', onDrop: (d) => moveItem(d.id, p.id) });
    return el;
  }

  // ---------------- cabeçalho do projeto ----------------
  function renderHead() {
    const p = proj(S.activeId); const head = clear($('#proj-head'));
    if (!p) return;
    // v0.9 conversa: a Conversa Simples não é um projeto: só o título
    if (p.id === CHAT_ID) { head.appendChild(h('div', { class: 'head-title' }, h('h1', { text: 'Conversa Simples' }), h('span', { class: 'muted small', text: 'sem projeto, sem pasta para escolher' }))); return; }
    const dir = (p.paths || [])[0];
    const eng = engineFor(p);
    const engChip = eng
      ? h('button', { 'data-help': 'motor', class: `chip engine ${eng.status && !eng.status.ok ? 'bad' : ''}`, title: eng.status && eng.status.ok ? `Motor: ${eng.path}\n${eng.status.commands} comandos · ${eng.status.skills} skills` : `Motor não encontrado: ${eng.path}`, onclick: () => commandsModal(p) },
        `◆ ${eng.name}${eng.status && eng.status.version ? ' ' + eng.status.version : ''}`)
      : h('span', { class: 'chip', title: 'Sem motor: terminais abrem na pasta do projeto', text: 'sem motor' });
    head.appendChild(h('div', { class: 'head-title' },
      h('h1', { text: p.name }), h('span', { class: 'chip', text: KIND_LABEL[p.kind] || p.kind }), engChip,
      dir ? h('span', { class: 'path', title: dir, text: dir.replace(/^\/Users\/[^/]+/, '~') }) : null));
    const actions = h('div', { class: 'head-actions no-drag' });
    if (p.status === 'focus') actions.appendChild(h('button', { 'data-help': 'estacionar', class: 'aurora-btn aurora-btn--glass sm', onclick: () => park(p) }, 'Estacionar'));
    else actions.appendChild(h('button', { 'data-help': 'trazer-foco', class: 'aurora-btn aurora-btn--primary sm', onclick: () => bringToFocus(p) }, 'Trazer para o foco'));
    // v0.9 tarefa isolada: sempre à vista, com a explicação (data-help) — nunca escondido para quem está começando
    if (dir && !window.__REMOTE) actions.appendChild(h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': TASK_HELP, title: TASK_HELP, onclick: () => newTaskModal(p) }, '+ Tarefa isolada'));
    const myTasks = S.tasks[p.id] || [];
    if (myTasks.length) {
      const orph = myTasks.filter(k => k.status === 'orphan').length;
      actions.appendChild(h('button', { 'data-help': 'tarefas-abertas', class: `aurora-btn aurora-btn--glass sm ${orph ? 'task-warn' : ''}`, title: 'Tarefas isoladas deste projeto', onclick: () => tasksModal(p) }, `Tarefas · ${myTasks.length}${orph ? ` (${orph} sem pasta)` : ''}`));
    }
    if (dir && !window.__REMOTE) actions.appendChild(h('button', { 'data-help': 'abrir-cursor', class: 'aurora-btn aurora-btn--glass sm', onclick: () => B.app.openInCursor(dir).catch(e => toast(e.message)) }, 'Abrir no Cursor'));
    if (window.OrqUI && dir) { const bd = window.OrqUI.dividirButton(p); if (bd) actions.appendChild(bd); }   // v1.0 orq
    if (window.RetomarUI) actions.appendChild(window.RetomarUI.lembrarButton(p));   // v1.0 retomar
    actions.appendChild(h('button', { 'data-help': 'ajustes-projeto', class: 'aurora-btn aurora-btn--glass sm icon', title: 'Ajustes do projeto', onclick: () => projectSettingsModal(p) }, '⋯'));
    head.appendChild(actions);
  }

  // ---------------- terminais ----------------
  // v0.2 (BP-2026-11-05-001): os terminais vivem em PAINÉIS (S.tree, até 4, de projetos diferentes). A barra de abas
  // mostra os terminais do projeto do painel em foco. Clicar numa aba troca o terminal do painel em foco; arrastar a
  // aba para a borda de um painel divide a tela. Cada aba/painel/projeto mostra o estado do Claude (E1).
  const L = window.Layout;
  // v0.9 sinais: + limite, login, erro e encerrada (StopFailure/SessionEnd)
  const STATE_LABEL = { working: 'trabalhando', waiting: 'esperando você', background: 'acompanhando o que roda em segundo plano', done: 'terminou', unknown: 'sem notícia há 10 min (talvez interrompido)', idle: 'parado',
    limit: 'limite de uso atingido', auth: 'precisa entrar de novo (login)', error: 'erro na resposta', ended: 'conversa encerrada' };
  const STATE_RANK = { waiting: 6, auth: 5, limit: 5, error: 5, working: 4, background: 3, done: 2, unknown: 1, ended: 0.5 };

  function mainAi() {
    const has = (id) => !!S.aiInstalled[id]; const pref = S.settings && S.settings.ai_main;
    if (pref && pref !== 'auto' && AI_TOKEN[pref] && has(pref)) return pref;
    return has('claude') || (!has('codex') && !has('google')) ? 'claude' : has('codex') ? 'codex' : 'google';
  }
  function defaultTerminal(p) {
    if (p.id === CHAT_ID) return null;   // v0.9 conversa: conversa nasce pelo botão Nova conversa
    const eng = engineFor(p);
    const main = mainAi();   // 1.0.5: o motor é do Claude; com outra IA principal o 1º terminal é ela, na pasta do projeto
    if (eng && (main === 'claude' || !(p.paths || [])[0])) return { id: newId(), project_id: p.id, name: 'claude', cwd: null, startup: 'bancada:claude', skip_perms: !!S.settings.claude_skip_default && !isBeginner() };
    // sem nenhum motor (quem está começando): o primeiro terminal já é a IA, na pasta do projeto
    if ((p.paths || [])[0] && (!S.engines.length || main !== 'claude')) {
      return { id: newId(), project_id: p.id, name: main, cwd: null, startup: AI_TOKEN[main], skip_perms: false };
    }
    if ((p.paths || [])[0]) return { id: newId(), project_id: p.id, name: 'terminal', cwd: p.paths[0], startup: null };
    return null;
  }
  // dá para abrir Claude neste projeto: no motor, ou (sem motor) direto na pasta do projeto
  function canClaude(p) { return !!engineFor(p) || !!(p && (p.paths || [])[0]); }

  // terminal por id, em qualquer projeto já carregado
  function meta(id) {
    for (const [pid, list] of Object.entries(S.layout)) { const t = (list || []).find(x => x.id === id); if (t) return { t, p: proj(pid) }; }
    return null;
  }

  async function ensureLayout(p) {
    if (!S.tasks[p.id]) await loadTasks(p.id);   // v0.9 tarefa isolada
    if (!S.layout[p.id]) {
      S.layout[p.id] = await B.terminals.list(p.id);
      refreshArchived(p.id);   // v0.9 permissão
      if (!S.layout[p.id].length) {
        const t = defaultTerminal(p);
        if (t) { await B.terminals.save(t); S.layout[p.id] = [t]; }
      }
    }
    return S.layout[p.id];
  }

  // v0.9 permissão (B3): terminais arquivados (somem das abas, a conversa fica guardada)
  function refreshArchived(pid) {
    if (!B.terminals.archived) return Promise.resolve();
    return B.terminals.archived(pid).then((l) => { const n = (l || []).length; if (S.archivedN[pid] !== n) { S.archivedN[pid] = n; if (S.activeId === pid) renderTabs(); } }).catch(() => {});
  }
  function archivedModal(p) {
    modal((c, close) => {
      const list = h('div', { class: 'park-list' });
      const fill = async () => {
        clear(list);
        const rows = await B.terminals.archived(p.id).catch(() => []);
        if (!rows.length) list.appendChild(h('div', { class: 'muted small', text: 'Nenhum terminal arquivado.' }));
        for (const t of rows) {
          list.appendChild(h('div', { class: 'row between' }, h('span', { text: `${t.name}${t.archived_at ? ' · arquivado ' + ago(t.archived_at) : ''}` }),
            h('button', { 'data-help': 'Volta este terminal para as abas, com a mesma conversa.', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => {
              try { await B.terminals.unarchive(t.id); S.layout[p.id] = await B.terminals.list(p.id); await refreshArchived(p.id); renderTabs(); await renderPanes(); await fill(); toast(`"${t.name}" voltou para as abas.`); }
              catch (e) { toast(e.message); }
            } }, 'Desarquivar')));
        }
      };
      c.append(h('h2', { text: 'Terminais arquivados' }), h('p', { class: 'muted small', text: 'Arquivar esconde o terminal das abas e fecha o processo; a conversa do Claude fica guardada e continua de onde parou ao desarquivar.' }), list,
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Fechar')));
      fill();
    });
  }

  function saveTree() { if (!window.__REMOTE) B.ui.layoutSet(S.tree).catch(() => {}); }

  // restaura a divisão salva (só no Mac): carrega os terminais e os projetos de cada painel
  async function restoreTree() {
    if (window.__REMOTE) return;
    const raw = await B.ui.layoutGet().catch(() => null);
    if (!raw) return;
    const rows = await B.terminals.byIds(L.leaves(raw)).catch(() => []);
    for (const pid of [...new Set(rows.map(r => r.project_id))]) { const p = proj(pid); if (p) await ensureLayout(p); }
    S.tree = L.sanitize(raw, new Set(rows.filter(r => meta(r.id)).map(r => r.id)));
    if (S.tree) { S.focusTerm = L.leaves(S.tree)[0]; const m = meta(S.focusTerm); if (m) S.activeTab[m.p.id] = m.t.id; }
  }

  async function showTerminals({ fromTab = false } = {}) {
    const p = proj(S.activeId); if (!p) return;
    const layout = await ensureLayout(p);
    const empty = $('#terms-empty');
    if (!layout.length) {
      renderTabs();
      empty.classList.remove('hidden');
      clear(empty).appendChild(h('div', {},
        h('p', { text: 'Este projeto ainda não tem terminal.' }),
        h('button', { 'data-help': 'abrir-terminal', class: 'aurora-btn aurora-btn--glass sm', onclick: () => newTerminalModal() }, '+ Abrir um terminal')));
      return;
    }
    empty.classList.add('hidden');
    const inTree = L.leaves(S.tree).filter(id => layout.some(t => t.id === id));
    if (!S.activeTab[p.id] || !layout.some(t => t.id === S.activeTab[p.id])) S.activeTab[p.id] = inTree[0] || layout[0].id;
    // pela barra lateral: se o projeto já tem painel à vista, só foca; pela aba: o terminal entra no painel em foco
    if (!fromTab && !L.has(S.tree, S.activeTab[p.id]) && inTree.length) S.activeTab[p.id] = inTree[0];
    const id = S.activeTab[p.id];
    if (window.__REMOTE || !S.tree) S.tree = L.leaf(id);
    else if (!L.has(S.tree, id)) {
      const target = L.has(S.tree, S.focusTerm) ? S.focusTerm : L.leaves(S.tree)[0];
      S.tree = L.place(S.tree, target, id, 'center').tree;
      saveTree();
    }
    S.focusTerm = id;
    await renderPanes();
    renderTabs(); renderSide();
  }

  function stateOf(id) { const s = S.cst[id]; return s && s.state !== 'idle' && s.state !== 'off' ? s.state : null; }
  // v0.9 sinais: o texto do estado deste terminal ("compactando", "limite atingido · zera às 17:40")
  function stateLabel(id) {
    const s = S.cst[id]; const st = stateOf(id); if (!st) return '';
    if (st === 'working' && s.compacting) return 'compactando a conversa';
    if (st === 'limit') { const at = s.resetsAt ? hhmm(s.resetsAt) : s.reset; return `limite atingido${at ? ` · zera às ${at}` : ''}`; }
    return STATE_LABEL[st] || st;
  }
  function dotFor(id) {
    const st = stateOf(id);
    const alive = window.Terminals.isAlive(id);
    return h('span', { class: `dot ${st ? 'st-' + st : alive ? 'live' : ''}`, title: st ? `Claude: ${stateLabel(id)}` : alive ? 'rodando' : 'parado' });
  }
  function projectState(pid) {
    let best = null;
    for (const [id, s] of Object.entries(S.cst)) {
      if (s.projectId !== pid) continue;
      const st = stateOf(id); if (st && (!best || STATE_RANK[st] > STATE_RANK[best])) best = st;
    }
    return best;
  }

  function ctxChip(id) {
    const c = S.ctx[id]; if (!c) return null;
    const k = (n) => n >= 1000000 ? `${(n / 1000000).toFixed(1)} M` : `${Math.round(n / 1000)} k`;
    const level = c.pct >= 90 ? 'red' : c.pct >= 75 ? 'amber' : '';
    return h('span', { class: `ctx ${level}`, title: `Contexto da conversa: ${k(c.tokens)} de ${k(c.window)} tokens${c.pct >= 75 ? '\nQuase cheio: rode /compact ou comece uma conversa nova (duplo clique na aba).' : ''}` }, `${c.pct}%`);
  }

  // v1.0 perm (T3.2, D-3): o botão ⚡ "sem permissões" some no nível iniciante e pede confirmação no intermediário
  const isBeginner = () => (S.settings && S.settings.level) !== 'intermediario';
  const confirmSkip = () => confirm('⚡ Sem permissões\n\nO Claude vai fazer tudo sem pedir confirmação: apagar arquivos, rodar comandos, mexer no que quiser. Só use em pasta que você tem cópia.\n\nContinuar?');
  // v1.0 perm (T3.2): modo de permissão do Claude neste terminal, na faixa (o que o próprio Claude informa; antes do 1º evento, o que a Bancada pediu ao abrir)
  const MODE_LABEL = { auto: ['🤖 automático', 'Modo automático: o Claude trabalha sem pedir a cada passo e uma segunda IA barra o que parece perigoso.'],
    default: ['🔐 pergunta antes', 'O Claude pergunta antes de mexer em arquivos ou rodar comandos.'], manual: ['🔐 pergunta antes', 'O Claude pergunta antes de mexer em arquivos ou rodar comandos.'],
    acceptEdits: ['✏️ edições liberadas', 'O Claude pode editar arquivos sem perguntar; comandos ainda pedem permissão.'], plan: ['🗺 só planejando', 'O Claude só lê e propõe um plano: não muda nada até você aprovar.'],
    dontAsk: ['🚫 só o liberado', 'Só roda o que já foi liberado antes; o resto é negado sem perguntar.'], bypassPermissions: ['⚡ sem permissões', 'O Claude faz tudo sem pedir confirmação.'] };
  function modeChip(id) {
    const m = meta(id); if (!m || m.t.startup !== 'bancada:claude') return null;
    const mode = (S.cst[id] && S.cst[id].mode) || (S.modeHint || {})[id]; const d = MODE_LABEL[mode]; if (!d) return null;
    return h('span', { class: `mode-chip ${mode}`, title: d[1] }, d[0]);
  }

  function urlChips(id) {
    if (window.__REMOTE || !B.preview) return [];
    return (S.urls[id] || []).map(u => h('button', { 'data-help': 'previa', class: 'urlchip', title: `Abrir prévia de ${u.url}`, onmousedown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); B.preview.open(u.url).catch(er => toast(er.message)); } }, `▶ :${u.port}`));
  }

  function paneHead(id) {
    const m = meta(id);
    const n = L.count(S.tree);
    return h('div', { class: 'pane-head' },
      dotFor(id),
      h('span', { class: 'pane-title', text: m ? (m.p.id === CHAT_ID && window.ChatUI && window.ChatUI.titleOf(id) ? shortName(window.ChatUI.titleOf(id)) : `${shortName(m.p.name)} · ${m.t.name}`) : id }),
      stateOf(id) ? h('span', { class: `pane-state st-${stateOf(id)}`, text: stateLabel(id) }) : null,
      m && taskOf(m.t) ? taskChip(taskOf(m.t)) : null,   // v0.9 tarefa isolada
      modeChip(id),   // v1.0 perm
      h('span', { class: 'pane-extras' }, urlChips(id), ctxChip(id), window.AcabouUI && window.AcabouUI.button ? window.AcabouUI.button(id) : null, window.CameraUI ? window.CameraUI.button(id) : null, window.VoiceUI ? window.VoiceUI.button(id) : null,
        n > 1 ? h('button', { 'data-help': 'fechar-painel', class: 'pane-x', title: 'Fechar painel (o terminal continua rodando na aba)', onmousedown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); closePane(id); } }, '×') : null));
  }

  function paintPaneHeads() {
    for (const el of document.querySelectorAll('#terms .pane')) {
      const id = el.dataset.id; const old = el.querySelector(':scope > .pane-head');
      if (old) old.replaceWith(paneHead(id));
      el.classList.toggle('focus', id === S.focusTerm);
    }
    if (window.ActivityUI) window.ActivityUI.paintStrips();
  }

  let paneSeq = 0;
  async function renderPanes() {
    const host = $('#terms');
    const seq = ++paneSeq;
    const ids = L.leaves(S.tree).filter(id => meta(id));
    window.Terminals.stashExcept([]);                 // tira os xterm dos painéis antigos antes de redesenhar
    clear(host);
    if (!ids.length) return;
    host.dataset.panes = String(ids.length);
    const bodies = {};
    const build = (node, pathStr) => {
      if (L.isLeaf(node)) {
        if (!meta(node.t)) return null;
        const body = h('div', { class: 'pane-body' });
        bodies[node.t] = body;
        const el = h('div', { class: `pane ${node.t === S.focusTerm ? 'focus' : ''}`, dataset: { id: node.t } }, paneHead(node.t), body, h('div', { class: 'pane-drop hidden' }));
        el.addEventListener('mousedown', () => focusPane(node.t));
        bindPaneDrop(el, node.t);
        return el;
      }
      const a = build(node.a, pathStr + 'a'), b = build(node.b, pathStr + 'b');
      if (!a) return b; if (!b) return a;
      const box = h('div', { class: `split ${node.d}` });
      a.style.flex = `${node.r} 1 0`; b.style.flex = `${1 - node.r} 1 0`;
      const div = h('div', { class: `divider ${node.d}`, title: 'Arraste para ajustar' });
      bindDivider(div, box, a, b, node.d, pathStr);
      box.append(a, div, b);
      return box;
    };
    const rootEl = build(S.tree, '');
    if (rootEl) host.appendChild(rootEl);
    for (const id of ids) {
      if (seq !== paneSeq) return;                     // outro desenho começou: este para
      const { t, p } = meta(id);
      const r = await window.Terminals.open({ id: t.id, projectId: p.id, name: t.name, cwd: t.cwd, startup: t.startup, container: bodies[id] });
      if (r && r.warning) toast(r.warning, 6000);
      if (r && r.permissionMode) (S.modeHint = S.modeHint || {})[t.id] = r.permissionMode;   // v1.0 perm
    }
    window.Terminals.focus(S.focusTerm);
    paintPaneHeads();
    window.AskUI.paint();
    if (window.PermUI) window.PermUI.paint();   // v0.9 permissão
    if (window.ChangesUI) window.ChangesUI.paint();   // v1.0 diff
    if (window.LocalAIUI) window.LocalAIUI.paint();   // 1.1 IA local: faixa do terminal
    if (window.ApprovalsUI) window.ApprovalsUI.paint();   // v1.0 perm
    if (window.DenialsUI) window.DenialsUI.paint();
  }

  function bindDivider(div, box, a, b, d, pathStr) {
    div.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      div.setPointerCapture(e.pointerId);
      const rect = box.getBoundingClientRect();
      const size = d === 'row' ? rect.width : rect.height;
      const min = Math.min(0.45, 320 / Math.max(1, size));
      let r = null;
      const move = (ev) => {
        r = d === 'row' ? (ev.clientX - rect.left) / rect.width : (ev.clientY - rect.top) / rect.height;
        r = Math.min(1 - min, Math.max(min, r));
        a.style.flex = `${r} 1 0`; b.style.flex = `${1 - r} 1 0`;
      };
      const up = () => {
        div.removeEventListener('pointermove', move); div.removeEventListener('pointerup', up); div.removeEventListener('pointercancel', up);
        if (r != null) { S.tree = L.setRatio(S.tree, pathStr, r); saveTree(); }
      };
      div.addEventListener('pointermove', move); div.addEventListener('pointerup', up); div.addEventListener('pointercancel', up);
    });
  }

  // soltar no painel: aba (divide/troca) ou arquivo da árvore (cola o caminho)
  function bindPaneDrop(el, id) {
    const ov = el.querySelector('.pane-drop');
    const accepts = (c) => c && (c.kind === 'tab' || c.kind === 'file');
    el.addEventListener('dragover', (e) => {
      const c = window.DnD.current(); if (!accepts(c)) return;
      e.preventDefault(); e.stopPropagation();
      const zone = c.kind === 'file' || window.__REMOTE ? 'center' : L.zoneAt(el.getBoundingClientRect(), e.clientX, e.clientY);
      ov.className = `pane-drop z-${zone}`;
    });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) ov.className = 'pane-drop hidden'; });
    el.addEventListener('drop', (e) => {
      const c = window.DnD.current(); if (!accepts(c)) return;
      e.preventDefault(); e.stopPropagation();
      ov.className = 'pane-drop hidden';
      if (c.kind === 'file') { window.Terminals.paste(id, window.Terminals.quote(c.path) + ' '); return; }
      const zone = window.__REMOTE ? 'center' : L.zoneAt(el.getBoundingClientRect(), e.clientX, e.clientY);
      placeTab(c.id, id, zone);
    });
  }

  function placeTab(tabId, targetId, zone) {
    const r = L.place(S.tree, targetId, tabId, zone);
    if (r.error === 'MAX') { toast(`Máximo de ${L.MAX} painéis. Feche um (×) para abrir outro.`); return; }
    S.tree = r.tree; S.focusTerm = tabId; saveTree();
    const m = meta(tabId); if (m) S.activeTab[m.p.id] = tabId;
    renderPanes().then(() => { renderTabs(); renderSide(); });
  }

  function closePane(id) {
    S.tree = L.remove(S.tree, id);
    if (S.focusTerm === id || !L.has(S.tree, S.focusTerm)) S.focusTerm = L.leaves(S.tree)[0] || null;
    saveTree();
    const m = S.focusTerm && meta(S.focusTerm);
    if (m && m.p.id !== S.activeId) { S.activeId = m.p.id; S.activeTab[m.p.id] = m.t.id; renderHead(); renderPanel(); }
    renderPanes().then(() => { renderTabs(); renderSide(); });
  }

  // painel em foco = projeto ativo (cabeçalho, abas e painel lateral seguem o painel que você clicou)
  function focusPane(id) {
    if (!id) return;
    const m = meta(id); if (!m) return;
    const changed = S.focusTerm !== id;
    S.focusTerm = id; S.activeTab[m.p.id] = id;
    if (window.__REMOTE) B.claude.seen(id).catch(() => {}); else B.ui.focusTerm(id).catch(() => {});
    if (!changed) return;
    if (S.activeId !== m.p.id) { S.activeId = m.p.id; B.projects.setActive(m.p.id).catch(() => {}); renderHead(); renderPanel(); }
    paintPaneHeads(); renderTabs(); renderSide();
    if (!S.ctx[id] && m.t.startup === 'bancada:claude') B.claude.context(id).then(c => { if (c) { S.ctx[id] = c; paintPaneHeads(); } }).catch(() => {});
  }

  function tabLabel(p, t) {
    const icon = t.startup === 'bancada:claude' ? (t.skip_perms ? '⚡ ' : '✳︎ ') : t.startup === 'bancada:engine' ? '◆ ' : '';
    if (p.id === CHAT_ID && window.ChatUI) return `${icon}${shortName(window.ChatUI.titleOf(t.id) || 'Conversa')}`;   // v0.9 conversa
    return `${icon}${shortName(p.name)} · ${t.name}`;
  }

  function renderTabs() {
    const p = proj(S.activeId); const tabs = clear($('#tabs'));
    if (!p) return;
    const visible = new Set(L.leaves(S.tree));
    for (const t of S.layout[p.id] || []) {
      const on = S.focusTerm === t.id;
      const st = stateOf(t.id);
      const el = h('div', { class: `tab ${on ? 'on' : ''} ${visible.has(t.id) && !on ? 'shown' : ''}`, dataset: { id: t.id },
        title: `${t.startup === 'bancada:claude' ? 'Claude rodando no motor, focado neste projeto.' : ''}${st ? ` Agora: ${STATE_LABEL[st]}.` : ''}\nArraste para a borda de um painel para dividir · botão direito: abrir ao lado · duplo clique: ajustes`,
        onclick: () => { S.activeTab[p.id] = t.id; showTerminals({ fromTab: true }); }, ondblclick: () => terminalModal(t),
        oncontextmenu: (e) => { e.preventDefault(); tabMenu(t); } },
        dotFor(t.id),
        h('span', { text: tabLabel(p, t) }),
        taskOf(t) ? taskChip(taskOf(t)) : null,   // v0.9 tarefa isolada
        h('button', { 'data-help': 'fechar-terminal', class: 'tab-x', title: 'Fechar terminal', onclick: (e) => { e.stopPropagation(); closeTerminal(t); } }, '×'));
      draggable(el, { kind: 'tab', id: t.id, text: t.name });
      tabs.appendChild(el);
    }
    if (p.id === CHAT_ID) {   // v0.9 conversa: aqui só se abre conversa nova (pelo botão da lateral)
      if (!window.__REMOTE) {
        // 1.1.1: uma conversa nova com cada IA instalada (a principal primeiro)
        const main = mainAi();
        for (const id of [main, ...['claude', 'codex', 'google'].filter(x => x !== main)]) {
          if (!S.aiInstalled[id]) continue;
          tabs.appendChild(h('button', { class: 'tab add claude', 'data-help': `Nova conversa com ${AI_LABEL[id]}.${id === main ? ' É a sua IA principal.' : ''}`, title: `Nova conversa com ${AI_LABEL[id]}`, onclick: () => newChat(id === 'google' ? 'agy' : id) }, `+ ${AI_ICON[id]} ${AI_LABEL[id]}`));
        }
        if (!['claude', 'codex', 'google'].some(x => S.aiInstalled[x])) tabs.appendChild(h('button', { class: 'tab add', title: 'Nova conversa', 'data-help': 'conversa-nova', onclick: () => newChat() }, '+ Nova conversa'));
      }
      return;
    }
    const main = mainAi();   // 1.0.5: o botão rápido abre a IA principal
    if (main !== 'claude' && (p.paths || [])[0]) {
      tabs.appendChild(h('button', { 'data-help': `Abre um ${AI_LABEL[main]} novo na pasta do projeto. Esta é a sua IA principal (troque em Ajustes → Assistentes de IA).`, class: 'tab add claude', title: `Novo ${AI_LABEL[main]} na pasta do projeto (IA principal)`, onclick: () => quickClaude(false, main) }, `+ ${AI_ICON[main]} ${AI_LABEL[main]}`));
    } else if (canClaude(p)) {
      const where = engineFor(p) ? 'no motor' : 'na pasta do projeto';
      tabs.appendChild(h('button', { 'data-help': 'novo-claude', class: 'tab add claude', title: `Novo Claude ${where}, com permissões normais (pede confirmação)`, onclick: () => quickClaude(false) }, '+ ✳︎ Claude'));
      if (!isBeginner()) tabs.appendChild(h('button', { 'data-help': 'novo-claude-livre', class: 'tab add claude skip', title: `Novo Claude ${where} com --dangerously-skip-permissions (não pede confirmação de nada)`, onclick: () => quickClaude(true) }, '+ ⚡ sem permissões'));
    }
    tabs.appendChild(h('button', { 'data-help': 'novo-terminal', class: 'tab add', title: `Novo terminal (${K.t})`, onclick: () => newTerminalModal() }, '+'));
    if (S.archivedN[p.id] > 0 && !window.__REMOTE) tabs.appendChild(h('button', { 'data-help': 'Terminais arquivados: somem das abas, mas a conversa fica guardada. Clique para ver e reabrir.', class: 'tab add', title: 'Terminais arquivados', onclick: () => archivedModal(p) }, `🗄 ${S.archivedN[p.id]}`));   // v0.9 permissão
    if (!window.__REMOTE) tabs.appendChild(h('button', { 'data-help': 'dividir', class: 'tab add split-btn', title: `Dividir a tela: abrir outro terminal ao lado (${K.split}). Também dá para arrastar uma aba para a borda do painel.`, onclick: () => splitMenu() }, '◫ Dividir'));
  }
  function shortName(n) { return n.length > 14 ? n.slice(0, 13) + '…' : n; }

  // menu do botão Dividir: outro terminal deste projeto, ou um novo, abre à direita do painel em foco
  function splitMenu() {
    const p = proj(S.activeId); if (!p || S.view !== 'project') return;
    if (L.count(S.tree) >= L.MAX) { toast(`Já são ${L.MAX} painéis. Feche um (×) para abrir outro.`); return; }
    const visible = new Set(L.leaves(S.tree));
    const others = (S.layout[p.id] || []).filter(t => !visible.has(t.id));
    modal((c, close) => {
      const pick = (id, zone = 'right') => { close(); placeTab(id, S.focusTerm, zone); };
      const add = async (t, zone) => {
        // v0.9 várias pastas: terminal novo da divisão também pergunta a pasta
        if ((p.paths || []).length > 1 && (/^bancada:(claude|codex|agy|local)$/.test(t.startup || '') || t.cwd === p.paths[0])) { const f = await pickProjectFolder(p); if (f === undefined) return; if (f) t.cwd = f; }
        try { await B.terminals.save(t); } catch (e) { toast(e.message); return; } S.layout[p.id] = [...(S.layout[p.id] || []), t]; pick(t.id, zone); };
      const newClaude = (skip) => ({ id: newId(), project_id: p.id, name: skip ? 'claude ⚡' : 'claude', cwd: null, startup: 'bancada:claude', skip_perms: !!skip });
      const zone = h('select', { class: 'aurora-input sm' }, h('option', { value: 'right', text: 'à direita' }), h('option', { value: 'bottom', text: 'abaixo' }));
      c.append(h('h2', { text: 'Dividir a tela' }),
        h('div', { class: 'row' }, h('span', { class: 'muted small', text: 'Abrir' }), zone, h('span', { class: 'muted small', text: 'do painel em foco:' })),
        h('div', { class: 'park-list' },
          others.map(t => h('button', { class: 'park-opt', onclick: () => pick(t.id, zone.value) }, h('strong', { text: tabLabel(p, t) }), h('span', { class: 'muted small', text: 'terminal deste projeto que não está à vista' }))),
          canClaude(p) ? h('button', { class: 'park-opt', onclick: () => add(newClaude(false), zone.value) }, h('strong', { text: '+ ✳︎ Claude novo' }), h('span', { class: 'muted small', text: 'permissões normais' })) : null,
          canClaude(p) && !isBeginner() ? h('button', { class: 'park-opt', onclick: () => { if (confirmSkip()) add(newClaude(true), zone.value); } }, h('strong', { text: '+ ⚡ Claude sem permissões' }), h('span', { class: 'muted small', text: '--dangerously-skip-permissions' })) : null,
          (p.paths || [])[0] && S.aiInstalled.codex ? h('button', { class: 'park-opt', onclick: () => add({ id: newId(), project_id: p.id, name: 'codex', cwd: null, startup: 'bancada:codex' }, zone.value) }, h('strong', { text: '+ ◎ Codex' }), h('span', { class: 'muted small', text: 'ChatGPT, na pasta do projeto' })) : null,
          (p.paths || [])[0] && S.aiInstalled.google ? h('button', { class: 'park-opt', onclick: () => add({ id: newId(), project_id: p.id, name: 'google', cwd: null, startup: 'bancada:agy' }, zone.value) }, h('strong', { text: '+ ✦ Google' }), h('span', { class: 'muted small', text: 'Antigravity, na pasta do projeto' })) : null,
          canLocal(p) ? h('button', { class: 'park-opt', onclick: () => add({ id: newId(), project_id: p.id, name: localName(), cwd: null, startup: 'bancada:local' }, zone.value) }, h('strong', { text: '+ ⌂ IA local' }), h('span', { class: 'muted small', text: 'IA do servidor da sua rede, na pasta do projeto' })) : null,
          (p.paths || [])[0] ? h('button', { class: 'park-opt', onclick: () => add({ id: newId(), project_id: p.id, name: 'terminal', cwd: p.paths[0], startup: null }, zone.value) }, h('strong', { text: '+ Terminal na pasta do projeto' })) : null),
        h('p', { class: 'muted small', text: 'Para pôr um terminal de OUTRO projeto ao lado: abra o projeto na barra lateral e arraste a aba dele para a borda do painel.' }),
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar')));
    });
  }

  function tabMenu(t) {
    if (window.__REMOTE) return;
    const shown = L.has(S.tree, t.id);
    modal((c, close) => {
      const go2 = (zone) => { close(); placeTab(t.id, S.focusTerm, zone); };
      c.append(h('h2', { text: t.name }), h('div', { class: 'park-list' },
        t.id !== S.focusTerm ? h('button', { class: 'park-opt', onclick: () => go2('right') }, h('strong', { text: 'Abrir à direita do painel em foco' })) : null,
        t.id !== S.focusTerm ? h('button', { class: 'park-opt', onclick: () => go2('bottom') }, h('strong', { text: 'Abrir abaixo do painel em foco' })) : null,
        shown && L.count(S.tree) > 1 ? h('button', { class: 'park-opt', onclick: () => { close(); closePane(t.id); } }, h('strong', { text: 'Fechar o painel (o terminal continua na aba)' })) : null,
        // v0.9 tarefa isolada
        !window.__REMOTE && taskOf(t) ? h('button', { class: 'park-opt', onclick: () => { close(); concludeModal(taskOf(t)); } }, h('strong', { text: 'Concluir a tarefa…' }), h('span', { class: 'muted small', text: `junta ${taskOf(t).branch} na ${taskOf(t).base_branch}` })) : null,
        !window.__REMOTE && taskOf(t) ? h('button', { class: 'park-opt', onclick: () => { close(); discardTask(taskOf(t)); } }, h('strong', { text: 'Descartar a tarefa…' }), h('span', { class: 'muted small', text: 'apaga a cópia e a branch' })) : null,
        h('button', { class: 'park-opt', onclick: () => { close(); terminalModal(t); } }, h('strong', { text: 'Ajustes do terminal…' })),
        // v0.9 permissão: arquivar = some das abas, a conversa fica guardada
        h('button', { class: 'park-opt', onclick: () => { close(); closeTerminal(t, { archive: true }); } }, h('strong', { text: 'Arquivar (some das abas; a conversa fica guardada)' }))),
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar')));
    });
  }

  async function quickClaude(skip, ai = 'claude') {   // 1.0.5: ai = codex | google abre a IA principal (sem ⚡, que é só do Claude)
    const p = proj(S.activeId); if (!p) return;
    if (ai !== 'claude') skip = false;
    if (skip && (isBeginner() || !confirmSkip())) return;   // v1.0 perm (D-3)
    const folder = await pickProjectFolder(p);   // v0.9 várias pastas: pergunta quando há mais de uma
    if (folder === undefined) return;
    const tok = AI_TOKEN[ai] || 'bancada:claude';
    const n = (S.layout[p.id] || []).filter(t => t.startup === tok && !!t.skip_perms === !!skip).length;
    const t = { id: newId(), project_id: p.id, name: skip ? `claude ⚡${n ? ' ' + (n + 1) : ''}` : `${ai}${n ? ' ' + (n + 1) : ''}`, cwd: folder || null, startup: tok, skip_perms: !!skip };
    try { await B.terminals.save(t); } catch (e) { toast(e.message); return; }
    S.layout[p.id] = [...(S.layout[p.id] || []), t]; S.activeTab[p.id] = t.id; showTerminals({ fromTab: true });
  }

  function newTerminalModal() {
    const p = proj(S.activeId); if (!p) return;
    const eng = engineFor(p);
    modal((card, close) => {
      const name = h('input', { class: 'aurora-input', placeholder: 'nome (ex.: claude, dev, testes)', autofocus: true });
      const hasDir = !!(p.paths || [])[0];
      const allowed = ([v]) => v === 'bancada:engine' ? !!eng : v === 'bancada:claude' ? canClaude(p) : v === 'bancada:local' ? hasDir && !!(window.LocalAIUI && window.LocalAIUI.available()) : AI_OF[v] ? hasDir : true;
      const sel = h('select', { class: 'aurora-input' }, STARTUPS.filter(allowed).map(([v, l]) => h('option', { value: v, text: AI_OF[v] && !S.aiInstalled[AI_OF[v]] ? `${l} — não instalado` : v === 'bancada:local' && !S.localai.ready ? `${l} — não configurada` : l, selected: v === AI_TOKEN[mainAi()] })));   // 1.0.5: já vem na IA principal
      // v0.9 várias pastas: com mais de uma pasta no projeto, a pessoa escolhe em qual o terminal abre
      const multi = (p.paths || []).length > 1;
      const cwd = multi
        ? h('select', { class: 'aurora-input' }, p.paths.map((d, i) => h('option', { value: d, text: `${folderName(d)}${i === 0 ? ' (principal)' : ''} — ${shortPath(d)}` })))
        : h('input', { class: 'aurora-input', value: (p.paths || [])[0] || '', placeholder: '/caminho/da/pasta' });
      const cwdField = field(multi ? 'Em qual pasta do projeto abrir?' : 'Pasta', cwd);
      const skip = h('input', { type: 'checkbox', checked: !!S.settings.claude_skip_default });
      const skipField = h('label', { class: 'field check' }, skip, h('span', { text: 'Sem permissões (--dangerously-skip-permissions): o Claude não pede confirmação de nada' }));
      const hint = h('p', { class: 'muted small' });
      const sync = () => {
        const tok = sel.value.startsWith('bancada:');
        cwdField.classList.toggle('hidden', multi ? sel.value === 'bancada:engine' : tok);
        skipField.classList.toggle('hidden', sel.value !== 'bancada:claude' || isBeginner());   // v1.0 perm (D-3)
        const ai = AI_OF[sel.value];
        hint.textContent = ai && !S.aiInstalled[ai] ? 'Esta IA ainda não está instalada: abra Ajustes → Assistentes de IA e clique em Instalar.'
          : sel.value === 'bancada:claude' ? (eng ? `Abre o claude em ${eng.path.replace(/^\/Users\/[^/]+/, '~')} com acesso à pasta do projeto e avisado de que o foco é ${p.name}. Reabrir o app retoma a mesma conversa.`
            : `Abre o claude direto na pasta do projeto. Reabrir o app retoma a mesma conversa.`)
          : sel.value === 'bancada:codex' ? 'Abre o Codex (ChatGPT) na pasta do projeto.'
          : sel.value === 'bancada:agy' ? 'Abre a IA do Google (Antigravity CLI) na pasta do projeto.'
          : sel.value === 'bancada:local' ? (S.localai.ready ? 'Abre a IA do servidor na pasta do projeto. A 1ª resposta pode levar 1–3 min (o servidor lê as instruções); as seguintes são rápidas.' : 'Configure em Ajustes → IA local (servidor).')
          : sel.value === 'bancada:engine' ? 'Shell na pasta do motor.' : '';
        const auto = { 'bancada:claude': 'claude', 'bancada:codex': 'codex', 'bancada:agy': 'google', 'bancada:engine': 'motor' };
        auto['bancada:local'] = localName();
        if (!name.value || ['claude', 'codex', 'google', 'motor', 'terminal'].includes(name.value) || name.value.startsWith(`${AI_ICON.local} `)) name.value = auto[sel.value] || 'terminal';
      };
      sel.addEventListener('change', sync); sync();
      const ok = async () => {
        if (sel.value === 'bancada:claude' && skip.checked && !isBeginner() && !confirmSkip()) return;   // v1.0 perm (D-3)
        const t = { id: newId(), project_id: p.id, name: name.value.trim() || 'terminal', cwd: sel.value === 'bancada:engine' || (!multi && sel.value.startsWith('bancada:')) ? null : (cwd.value.trim() || null), startup: sel.value || null, skip_perms: sel.value === 'bancada:claude' && skip.checked && !isBeginner() };
        try { await B.terminals.save(t); } catch (e) { toast(e.message); return; }
        S.layout[p.id] = [...(S.layout[p.id] || []), t]; S.activeTab[p.id] = t.id; close(); showTerminals({ fromTab: true });
      };
      name.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); });
      card.append(h('h2', { text: `Novo terminal em ${p.name}` }), field('Abrir como', sel), hint, skipField, field('Nome', name), cwdField,
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar'), h('button', { class: 'aurora-btn aurora-btn--primary', onclick: ok }, 'Abrir')));
    });
  }

  function terminalModal(t) {
    modal((card, close) => {
      const name = h('input', { class: 'aurora-input', value: t.name, autofocus: true });
      const ok = async () => { t.name = name.value.trim() || t.name; await B.terminals.save(t).catch(e => toast(e.message)); close(); renderTabs(); paintPaneHeads(); };
      name.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); });
      card.append(h('h2', { text: 'Terminal' }), field('Nome', name));
      if (t.startup === 'bancada:claude') {
        card.append(h('div', { class: 'row wrap' },
          h('span', { class: `chip ${t.skip_perms ? 'warn' : ''}`, text: t.skip_perms ? '⚡ sem permissões' : '✳︎ permissões normais' }),
          (t.skip_perms || !isBeginner()) ? h('button', { 'data-help': 'terminal-sem-permissoes', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => {
            if (!t.skip_perms && !confirmSkip()) return;   // v1.0 perm (D-3)
            t.skip_perms = !t.skip_perms;
            await B.terminals.save(t).catch(e => toast(e.message));
            close(); renderTabs();
            await window.Terminals.restart(t.id);      // reabre o claude no modo novo, mesma conversa
            toast(t.skip_perms ? 'Claude reaberto sem permissões (mesma conversa)' : 'Claude reaberto com permissões normais (mesma conversa)');
          } }, t.skip_perms ? 'Voltar para permissões normais' : 'Reabrir sem permissões') : null));
        card.append(h('p', { class: 'muted small', text: 'Este terminal guarda a conversa do Claude: fechar e reabrir o app continua de onde parou.' }),
          h('button', { 'data-help': 'terminal-conversa-nova', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => {
            if (!confirm('Começar uma conversa nova neste terminal? A atual continua salva no histórico do Claude (/resume).')) return;
            await B.terminals.newConversation(t.id); delete S.ctx[t.id]; await window.Terminals.close(t.id); close(); renderPanes();
          } }, 'Começar conversa nova'));
      }
      card.append(h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--primary', onclick: ok }, 'Salvar')));
    });
  }

  async function closeTerminal(t, { archive = false } = {}) {
    const m = meta(t.id); if (!m) return;
    if (window.Terminals.isAlive(t.id) && !confirm(archive ? `Arquivar o terminal "${t.name}"? O processo dentro dele será encerrado; a conversa fica guardada e volta ao desarquivar.` : `Fechar o terminal "${t.name}"? O processo dentro dele será encerrado.`)) return;
    await window.Terminals.close(t.id);
    if (archive) { await B.terminals.archive(t.id); S.archivedN[m.p.id] = (S.archivedN[m.p.id] || 0) + 1; } else await B.terminals.remove(t.id);   // v0.9 permissão
    S.layout[m.p.id] = S.layout[m.p.id].filter(x => x.id !== t.id);
    delete S.cst[t.id]; delete S.ctx[t.id]; delete S.urls[t.id];
    if (L.has(S.tree, t.id)) {
      // o painel fica: entra outro terminal do mesmo projeto, se houver; senão o painel fecha
      const next = S.layout[m.p.id].find(x => !L.has(S.tree, x.id));
      S.tree = next ? L.replace(S.tree, t.id, next.id) : L.remove(S.tree, t.id);
      if (S.focusTerm === t.id) S.focusTerm = next ? next.id : (L.leaves(S.tree)[0] || null);
      if (next) S.activeTab[m.p.id] = next.id;
      saveTree();
    }
    if (S.activeTab[m.p.id] === t.id) delete S.activeTab[m.p.id];
    const f = S.focusTerm && meta(S.focusTerm);
    if (f && f.p.id !== S.activeId) { S.activeId = f.p.id; renderHead(); renderPanel(); }
    await renderPanes();
    showTerminals();
  }

  function focusedTerminal() {
    if (S.focusTerm && window.Terminals.isAlive(S.focusTerm)) return S.focusTerm;
    const p = proj(S.activeId); const tid = p && S.activeTab[p.id];
    return tid && window.Terminals.isAlive(tid) ? tid : null;
  }

  async function pasteToTerminal(text) {
    const tid = focusedTerminal();
    if (!tid) { toast('Abra um terminal deste projeto primeiro'); return false; }
    await B.pty.paste(tid, text); window.Terminals.focus(tid);
    return true;
  }

  // ---- estado do Claude (E1), contexto (E5) e servidores locais (E5) chegando do processo principal ----
  function bindLive() {
    if (B.ui.onReport) B.ui.onReport(() => reportModal());
    if (B.limits) { B.limits.onChanged(renderLimits); B.limits.get().then(renderLimits).catch(() => {}); }
    if (B.codex) { B.codex.onChanged(renderCodex); B.codex.state().then(renderCodex).catch(() => {}); }   // v0.9 codex
    if (B.feedback) { B.feedback.onCard((c) => feedbackCard(c)); B.feedback.current().then(feedbackCard).catch(() => {}); }
    B.claude.onState((e) => {
      if (e.state === 'off') delete S.cst[e.id]; else S.cst[e.id] = e;
      if (e.ctx) S.ctx[e.id] = e.ctx;
      // você está olhando este terminal: "terminou" não precisa ficar aceso
      if (e.state === 'done' && e.id === S.focusTerm && document.hasFocus() && S.view === 'project') {
        if (window.__REMOTE) B.claude.seen(e.id).catch(() => {}); else B.ui.focusTerm(e.id).catch(() => {});
      }
      renderTabs(); renderSide(); paintPaneHeads(); paintTitle();
      if (window.ActivityUI) window.ActivityUI.Office.sync();
      if (e.state === 'done' && e.projectId === S.activeId && window.FilesPanel && S.panelTab !== 'project') window.FilesPanel.refresh();
      if (window.__REMOTE) remoteNotice(e);
    });
    B.pty.onUrl((e) => { const list = S.urls[e.id] = S.urls[e.id] || []; if (!list.some(u => u.port === e.port)) list.push(e); paintPaneHeads(); toast(`Servidor local no ar: ${e.url}${window.__REMOTE ? '' : ' (▶ no painel abre a prévia)'}`); });
    B.ui.onGoTerminal((e) => goTerminal(e.projectId, e.id));
  }
  // terminais que aparecem no Escritório: os de IA (ou com estado de Claude) deste projeto ou dos projetos em foco
  const officeLoading = new Set();
  function officeProjects(scope) { return scope === 'all' ? [...new Set([...focusProjects().map(p => p.id), ...Object.keys(S.layout)])] : [S.activeId]; }
  function officeTerms(scope) {
    const pids = scope === 'all' ? [...focusProjects().map(p => p.id), ...Object.keys(S.layout)] : [S.activeId];
    const out = []; const seen = new Set();
    for (const pid of pids) {
      if (seen.has(pid)) continue; seen.add(pid);
      const p = proj(pid); if (!p) continue;
      // projeto em foco que ainda não foi aberto: busca os terminais salvos (sem criar nenhum) e redesenha a sala
      if (!S.layout[pid] && !officeLoading.has(pid)) {
        officeLoading.add(pid);
        if (!S.tasks[pid]) loadTasks(pid).then(() => { if (window.ActivityUI) window.ActivityUI.Office.sync(); });
        B.terminals.list(pid).then((l) => { if (!S.layout[pid] && l && l.length) S.layout[pid] = l; if (window.ActivityUI) window.ActivityUI.Office.sync(); }).catch(() => {});   // uma vez por projeto: sem isso, projeto sem terminal buscaria em laço
      }
      for (const t of S.layout[pid] || []) {
        const st = S.cst[t.id] && S.cst[t.id].state;
        if (!st && !/^bancada:/.test(t.startup || '')) continue;
        const tk = taskOf(t);   // v0.9 tarefa isolada: plaquinha da branch na mesa do Escritório
        const cs = S.cst[t.id] || {};   // v0.9 sinais: hora em que o limite zera, para o boneco do Escritório
        out.push({ id: t.id, name: t.name, projectId: p.id, projectName: shortName(p.name), state: st && st !== 'off' ? st : null, branch: tk ? tk.branch : null, reset: cs.resetsAt ? hhmm(cs.resetsAt) : cs.reset || null });
      }
    }
    return out.slice(0, 16);
  }

  async function goTerminal(projectId, termId) {
    const p = proj(projectId); if (!p) return;
    await ensureLayout(p);
    S.activeTab[p.id] = termId;
    go('project', p.id, { fromTab: true });
  }
  async function loadLive() {
    try { for (const s of await B.claude.states()) { S.cst[s.id] = s; if (s.ctx) S.ctx[s.id] = s.ctx; } } catch {}
    try { for (const t of await B.pty.live()) if (t.urls && t.urls.length) S.urls[t.id] = t.urls; } catch {}
    paintTitle();
  }
  function paintTitle() {
    const n = Object.keys(S.cst).filter(id => stateOf(id) === 'waiting').length;
    document.title = n ? `(${n}) Bancada` : 'Bancada';
  }
  // no celular não há notificação do sistema (Safari exige HTTPS): aviso na própria página
  function remoteNotice(e) {
    // v0.9 sinais: limite e login também avisam
    if (!(e.state === 'waiting' || e.state === 'limit' || e.state === 'auth' || (e.state === 'done' && e.workedMs >= 20000))) return;
    if (e.id === S.focusTerm && document.hasFocus()) return;
    const m = meta(e.id); const where = m ? `${m.p.name} · ${m.t.name}` : 'Claude';
    toast(e.state === 'waiting' ? `⏳ ${where}: esperando você` : e.state === 'limit' || e.state === 'auth' ? `⏸ ${where}: ${stateLabel(e.id)}` : `✓ ${where}: terminou`, 8000);
    try { if (navigator.vibrate) navigator.vibrate(e.state === 'waiting' ? [80, 60, 80] : 60); } catch {}
  }

  // ---------------- painel lateral (cartões arrastáveis e recolhíveis) ----------------
  async function renderPanel() {
    const p0 = proj(S.activeId);
    // 1.0.4: o Escritório 3D não é redesenhado por avisos de fundo (sessões relidas a cada 30 s, itens, projeto). Antes cada aviso
    // arrancava a sala do painel e punha de volta: "piscava como se desconectasse". Ele se atualiza sozinho pelos eventos de atividade.
    const orqOn = !!(p0 && window.OrqUI && window.OrqUI.hasFor(p0.id));
    const shownKey = p0 && !(S.panelClosed && !window.__REMOTE) && p0.id !== CHAT_ID ? `${p0.id}|${S.panelTab}|${orqOn}` : '';
    if (shownKey && S.panelTab === 'office' && S.panelShown === shownKey && document.querySelector('#panel-body .office-host .office-root')) { if (window.ActivityUI) window.ActivityUI.Office.sync(); if (window.AvisosUI) window.AvisosUI.refresh(); return; }
    S.panelShown = shownKey;
    const p = p0; const panel = clear($('#panel-body'));   // 1.0.2: o bloco Avisos fica fora do que é redesenhado aqui
    document.body.classList.remove('tab-avisos');   // 1.0.3: Avisos é uma aba; só aparece com ela aberta
    if (!p) return;
    if (S.panelClosed && !window.__REMOTE) { if (window.ActivityUI) window.ActivityUI.Office.unmount(); if (window.FilesPanel) window.FilesPanel.stop(); return; }   // 1.0.2: recolhido
    // v0.9 conversa: painel simples (nada de cartões de projeto)
    if (p.id === CHAT_ID) {
      if (window.ActivityUI) window.ActivityUI.Office.unmount(); if (window.FilesPanel) window.FilesPanel.stop();
      panel.appendChild(h('section', { class: 'card aurora-glass' }, h('div', { class: 'card-head' }, h('span', { class: 'card-title', text: 'Como funciona' })),
        h('div', { class: 'card-body' }, h('p', { text: 'Pergunte, pesquise ou comece uma ideia. Se o assunto for de um projeto seu, o guia oferece levar a conversa para lá. Se virar projeto, ele prepara a pasta e você confirma.' }),
          h('p', { class: 'muted small', text: 'Ficam as 3 últimas conversas; a mais antiga sai (o resumo dela fica guardado).' }))));
      return;
    }
    // abas do painel: Projeto (cartões) · Arquivos · Mudanças (E2)
    const seg = h('div', { class: 'panel-seg' });
    const tabsDef = [['avisos', 'Avisos'], ['project', 'Projeto'], ['files', 'Arquivos'], ['changes', 'Mudanças'], ['office', 'Escritório'], ['decisions', 'Decisões']];   // v1.0 retomar: + Decisões
    if (window.OrqUI && window.OrqUI.hasFor(p.id)) tabsDef.push(['split', 'Dividida']);   // v1.0 orq: só enquanto o projeto tem tarefa dividida aberta
    else if (S.panelTab === 'split') S.panelTab = 'project';
    for (const [k, l] of tabsDef) seg.appendChild(h('button', { 'data-help': 'aba-' + k, class: `seg-btn ${S.panelTab === k ? 'on' : ''}`, dataset: { k }, onclick: () => { S.panelTab = k; save('bancada.panelTab', k); renderPanel(); } }, l));
    panel.appendChild(seg);
    if (window.AvisosUI) window.AvisosUI.refresh();   // 1.0.3: põe a contagem no nome da aba
    if (S.panelTab === 'avisos') {   // 1.0.3: os cartões moram em #avisos (fora do #panel-body) e continuam vivos entre trocas de aba
      if (window.ActivityUI) window.ActivityUI.Office.unmount(); if (window.FilesPanel) window.FilesPanel.stop();
      document.body.classList.add('tab-avisos');
      return;
    }
    if (S.panelTab === 'split' && window.OrqUI) {   // v1.0 orq
      if (window.ActivityUI) window.ActivityUI.Office.unmount(); if (window.FilesPanel) window.FilesPanel.stop();
      const host = h('div', { class: 'orq-host' });
      panel.appendChild(host);
      window.OrqUI.renderPanel(host, p);
      return;
    }
    if (S.panelTab === 'decisions' && window.RetomarUI) {   // v1.0 retomar
      if (window.ActivityUI) window.ActivityUI.Office.unmount(); if (window.FilesPanel) window.FilesPanel.stop();
      const host = h('div', { class: 'dec-host' });
      panel.appendChild(host);
      window.RetomarUI.renderDecisoes(host, p);
      return;
    }
    if (S.panelTab === 'office' && window.ActivityUI) {
      if (window.FilesPanel) window.FilesPanel.stop();
      const host = h('div', { class: 'office-host' });
      panel.appendChild(host);
      window.ActivityUI.Office.mount(host);
      return;
    }
    if (window.ActivityUI) window.ActivityUI.Office.unmount();
    if (S.panelTab === 'files' || S.panelTab === 'changes') {
      const host = h('div', { class: 'fp' });
      panel.appendChild(host);
      window.FilesPanel.render(host, S.panelTab, { project: p, pasteToTerminal, onCount: (n) => { const b = seg.querySelector('[data-k="changes"]'); if (b) b.textContent = n ? `Mudanças · ${n}` : 'Mudanças'; } });
      return;
    }
    if (window.FilesPanel) window.FilesPanel.stop();
    const items = await B.items.list(p.id);
    const sessions = await B.sessions.forProject(p.id, 5).catch(() => []);
    const builders = {
      where: () => cardWhere(p), next: () => cardNext(p), pending: () => cardPending(p, items), prompts: () => cardPrompts(p, items),
      notes: () => cardNotes(p, items), commands: () => cardCommands(p), sessions: () => cardSessions(p, sessions),
      // v0.9 github: quadro Nuvem (só projeto com pasta; no celular só mostra o estado)
      cloud: () => {
        if (!window.GitHubUI || !(p.paths || [])[0] || !B.github) return null;
        const c = window.GitHubUI.cloudCard(p, { level: () => S.settings && S.settings.level, paste: pasteToTerminal, afterChange: () => {} });
        return card('cloud', 'Nuvem', c.extras, c.body);
      },
      // v0.9 github (fim)
    };
    const order = S.cardOrder.filter(id => builders[id]);
    // cartão novo (ex.: Pendências, v0.4) entra no lugar dele na ordem padrão, não no fim
    CARD_IDS.forEach((id, i) => { if (!order.includes(id)) { const prev = CARD_IDS.slice(0, i).reverse().find(x => order.includes(x)); order.splice(prev ? order.indexOf(prev) + 1 : 0, 0, id); } });
    for (const id of order) { const c = builders[id](); if (c) panel.appendChild(c); }
  }

  function card(id, title, extras, body) {
    const collapsed = !!S.collapsed[id];
    const el = h('section', { class: `card aurora-glass ${collapsed ? 'collapsed' : ''}`, dataset: { id } },
      h('div', { class: 'card-head' },
        h('span', { class: 'grip', title: 'Arraste para reorganizar', text: '⠿' }),
        h('button', { 'data-help': 'cartao-titulo', class: 'card-title', title: collapsed ? 'Abrir' : 'Recolher', onclick: () => { S.collapsed[id] = !collapsed; save('bancada.collapsed', S.collapsed); renderPanel(); } }, title),
        h('span', { class: 'card-extras' }, collapsed ? [] : extras)),
      collapsed ? null : body);
    draggable(el, { kind: 'card', id }, { handle: '.card-head' });
    return el;
  }

  function cardWhere(p) {
    const ws = h('div', { class: 'card-body ws' }, p.where_stopped ? p.where_stopped : h('span', { class: 'muted', text: 'Ainda não há registro. Trabalhe numa sessão do Claude/Codex neste projeto ou escreva aqui.' }));
    editable(ws, p.where_stopped, async (val) => { await B.projects.update(p.id, { where_stopped: val || null }); await loadProjects(); renderPanel(); }, { placeholder: 'Onde você parou?' });
    return card('where', 'Onde parei', [
      p.where_stopped_src ? h('span', { class: `src src-${p.where_stopped_src}`, text: SRC_LABEL[p.where_stopped_src] }) : null,
      p.where_stopped_at ? h('span', { class: 'when', text: ago(p.where_stopped_at) }) : null,
      h('button', { 'data-help': 'resumo-atualizar', class: 'mini', title: 'Atualizar com a última sessão', onclick: async (e) => { e.target.disabled = true; try { await B.summary.refresh(p.id); toast('Atualizando a partir da última sessão…'); } catch (er) { toast(er.message); } } }, '↻'),
    ], ws);
  }

  function cardNext(p) {
    const ns = h('div', { class: 'card-body next' }, p.next_step ? h('span', { text: p.next_step }) : h('span', { class: 'muted', text: 'Qual é a próxima ação? Uma só.' }));
    editable(ns, p.next_step, async (val) => { await B.projects.update(p.id, { next_step: val || null }); await loadProjects(); renderPanel(); renderSide(); }, { multiline: false, placeholder: 'Verbo + coisa. Ex.: testar o login no tablet' });
    return card('next', 'Próximo passo', [
      p.next_step_src ? h('span', { class: `src src-${p.next_step_src}`, text: SRC_LABEL[p.next_step_src] }) : null,
      p.next_step ? h('button', { 'data-help': 'colar-terminal', class: 'mini', title: 'Mandar para o terminal', onclick: () => pasteToTerminal(p.next_step) }, '⚡') : null,
      p.next_step ? h('button', { 'data-help': 'passo-feito', class: 'mini ok', title: 'Feito! Qual é o próximo?', onclick: () => stepDone(p) }, '✓') : null,
      p.next_step ? h('button', { 'data-help': 'por-hoje', class: 'mini', title: 'Pôr no Hoje', onclick: () => addStepToToday(p) }, '☀︎') : null,
    ], ns);
  }

  function itemList(list, rowFn) {
    const box = h('div', { class: 'item-list' }, list.map(rowFn));
    sortable(box, { accepts: (d) => d.kind === 'item' && list.some(i => i.id === d.id), itemSelector: '.item[data-id]', onDrop: async (ids) => { await B.items.reorder(ids).catch(e => toast(e.message)); renderPanel(); } });
    return box;
  }

  function cardPrompts(p, items) {
    const prompts = items.filter(i => i.type === 'prompt' && i.state === 'active');
    return card('prompts', `Fila de prompts${prompts.length ? ` · ${prompts.length}` : ''}`, [], h('div', { class: 'card-body list' },
      prompts.length ? itemList(prompts, promptRow) : h('div', { class: 'muted', text: 'Prompts que você anotar aqui vão para o terminal com um clique.' }),
      addBox(p.id, 'prompt', `Novo prompt… (${K.enter})`)));
  }

  function cardNotes(p, items) {
    const notes = items.filter(i => i.type !== 'prompt' && i.type !== 'step' && i.type !== 'pending' && i.state === 'active');
    return card('notes', 'Notas e ideias', [], h('div', { class: 'card-body list' }, notes.length ? itemList(notes, noteRow) : null, addBox(p.id, 'note', `Anotar… (${K.enter})`)));
  }

  // Pendências (v0.4): o que o usuário marcou "Adiar" nos cartões, ou o Claude anotou. Sem aviso (decisão dele).
  function cardPending(p, items) {
    const list = items.filter(i => i.type === 'pending' && i.state === 'active');
    if (!list.length) return null;
    const row = (it) => h('div', { class: 'item pend', dataset: { id: it.id } },
      h('button', { 'data-help': 'item-feito', class: 'mini ok', title: 'Feito', onclick: async () => { await B.items.update(it.id, { state: 'done' }).catch(e => toast(e.message)); renderPanel(); } }, '✓'),
      h('span', { class: 'item-text', text: it.text }),
      h('span', { class: 'when', text: ago(it.created_at) }),
      h('button', { 'data-help': 'colar-terminal', class: 'mini', title: 'Mandar para o terminal', onclick: () => pasteToTerminal(it.text) }, '⚡'),
      h('button', { 'data-help': 'apagar', class: 'mini', title: 'Apagar', onclick: async () => { await B.items.remove(it.id).catch(e => toast(e.message)); renderPanel(); } }, '✕'));
    return card('pending', `Pendências · ${list.length}`, [
      h('button', { 'data-help': 'o-que-resta', class: 'mini', title: 'Pedir ao Claude para mostrar o que resta em lista (Já fiz / Adiar / Fazer agora)', onclick: () => pasteToTerminal('o que resta? mostre em lista para eu marcar') }, '☰'),
    ], h('div', { class: 'card-body list' }, itemList(list, row)));
  }

  // Novo projeto guiado (v0.4): abre um Claude que entrevista o usuário, uma pergunta por vez, e no fim leva à forja
  function guidedModal() {
    const all = [...focusProjects(), ...shelfProjects()].filter(p => canClaude(p));
    const inbox = proj('inbox');
    const choices = [...all, ...(inbox && canClaude(inbox) ? [inbox] : [])];
    if (!choices.length) { toast('Primeiro conecte o Claude (Ajustes → Assistentes de IA) e crie um projeto.'); return; }
    modal((card, close) => {
      const what = h('textarea', { class: 'aurora-input', rows: '3', maxlength: '1500', autofocus: true, placeholder: 'Ex.: um setor novo no sistema da empresa para o almoxarifado. Pode deixar em branco: a primeira pergunta é essa.' });
      const cur = proj(S.activeId);
      const sel = h('select', { class: 'aurora-input' }, choices.map(p => h('option', { value: p.id, selected: cur && p.id === cur.id, text: p.id === 'inbox' ? 'Ainda não existe (começa pelo Inbox)' : p.name })));
      const ok = async () => {
        const p = proj(sel.value); if (!p) return;
        await ensureLayout(p);
        const t = { id: newId(), project_id: p.id, name: 'entrevista', cwd: null, startup: 'bancada:claude', skip_perms: false };
        try {
          await B.terminals.save(t);
          await B.terminals.initialPrompt(t.id, `/bancada:entrevista ${what.value.replace(/\s+/g, ' ').trim()}`.trim());
        } catch (e) { toast(e.message); return; }
        S.layout[p.id] = [...(S.layout[p.id] || []), t]; close();
        goTerminal(p.id, t.id);
      };
      what.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) ok(); });
      card.append(h('h2', { text: 'Novo projeto guiado' }),
        h('p', { class: 'muted small', text: 'O Claude te faz uma pergunta por vez, com opções para tocar, até entender de verdade o que você quer. No fim mostra o resumo para você confirmar e, se o seu motor tiver um comando de planejamento, já manda para ele.' }),
        field('O que vamos criar?', what), field('Em qual projeto?', sel),
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar'), h('button', { class: 'aurora-btn aurora-btn--primary', onclick: ok }, 'Começar')));
    });
  }

  function cardSessions(p, sessions) {
    if (!sessions.length) return null;
    return card('sessions', 'Sessões recentes', [], h('div', { class: 'card-body list sessions' }, sessions.map(s =>
      h('div', { class: 'sess' },
        h('div', { class: 'sess-top' }, h('span', { class: 'chip', text: s.source === 'codex' ? 'Codex' : 'Claude' }), h('span', { class: 'when', text: ago(s.last_at) }),
          h('button', { 'data-help': 'sessao-tirar', class: 'mini', title: 'Esta sessão não é deste projeto', onclick: async () => { await B.sessions.assign(s.source, s.session_id, null); toast('Sessão tirada deste projeto'); renderPanel(); } }, '✕')),
        h('div', { class: 'sess-title', text: s.title || s.last_prompt || '(sem título)' })))));
  }

  // Comandos e skills do motor: clicar cola no terminal ("/ATHENA:tasks:forge-blueprint "), sem Enter.
  function cardCommands(p) {
    const eng = engineFor(p);
    if (!eng) return null;
    const body = h('div', { class: 'card-body list' });
    const search = h('input', { class: 'aurora-input sm full', placeholder: 'buscar comando ou skill…' });
    const out = h('div', { class: 'cmd-list' });
    body.append(search, out);
    let all = [];
    const paint = () => {
      const qv = search.value.trim().toLowerCase();
      clear(out);
      const list = all.filter(c => !qv || c.name.toLowerCase().includes(qv) || (c.description || '').toLowerCase().includes(qv)).slice(0, qv ? 30 : 12);
      for (const c of list) out.appendChild(h('button', { 'data-help': 'comando', class: 'cmd', title: c.description || '', onclick: () => pasteToTerminal(c.kind === 'skill' ? `use a skill ${c.name}: ` : c.name + ' ') },
        h('span', { class: `cmd-name ${c.kind}`, text: c.name }), h('span', { class: 'cmd-desc', text: (c.description || '').slice(0, 90) })));
      if (!list.length) out.appendChild(h('div', { class: 'muted small', text: 'Nada encontrado.' }));
    };
    search.addEventListener('input', paint);
    if (!S.collapsed.commands) {
      B.engines.details(eng.id).then(d => {
        all = [...(d.commands || []).map(c => ({ ...c, kind: 'cmd' })), ...(d.skills || []).map(s => ({ ...s, kind: 'skill' }))];
        paint();
      }).catch(e => { out.textContent = e.message; });
    }
    return card('commands', `Comandos do motor · ${eng.name}`, [h('button', { 'data-help': 'comandos-todos', class: 'mini', title: 'Ver todos', onclick: () => commandsModal(p) }, '⤢')], body);
  }

  function commandsModal(p) {
    const eng = engineFor(p); if (!eng) return;
    modal((c, close) => {
      c.classList.add('wide');
      const st = eng.status || {};
      const search = h('input', { class: 'aurora-input', placeholder: 'buscar…', autofocus: true });
      const list = h('div', { class: 'cmd-list tall' });
      c.append(h('h2', { text: `Motor: ${eng.name}${st.version ? ' ' + st.version : ''}` }),
        h('p', { class: 'muted small', text: `${eng.path} · ${st.ok ? `${st.commands} comandos · ${st.skills} skills · verificado ${ago(st.checked_at)}${st.updated_at ? ` · atualizado ${ago(st.updated_at)}` : ''}` : (st.error || 'não verificado')}` }),
        search, list, h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Fechar')));
      let all = [];
      const paint = () => {
        const qv = search.value.trim().toLowerCase(); clear(list);
        for (const x of all.filter(v => !qv || v.name.toLowerCase().includes(qv) || (v.description || '').toLowerCase().includes(qv))) {
          list.appendChild(h('button', { 'data-help': 'comando', class: 'cmd', title: x.description || '', onclick: async () => { if (await pasteToTerminal(x.kind === 'skill' ? `use a skill ${x.name}: ` : x.name + ' ')) close(); } },
            h('span', { class: `cmd-name ${x.kind}`, text: x.name }), h('span', { class: 'cmd-desc', text: (x.description || '').slice(0, 160) })));
        }
      };
      search.addEventListener('input', paint);
      B.engines.details(eng.id).then(d => { all = [...((d && d.commands) || []).map(v => ({ ...v, kind: 'cmd' })), ...((d && d.skills) || []).map(v => ({ ...v, kind: 'skill' }))]; paint(); }).catch(() => {});
    });
  }

  function promptRow(it) {
    const el = h('div', { class: 'item prompt', dataset: { id: it.id } },
      h('div', { class: 'item-text', text: it.text }),
      h('div', { class: 'item-actions' },
        h('button', { 'data-help': 'colar-terminal', class: 'mini neon', title: 'Colar no terminal ativo (você confere e aperta Enter)', onclick: async () => {
          if (await pasteToTerminal(it.text)) { await B.items.update(it.id, { state: 'sent' }); renderPanel(); }
        } }, '⚡ enviar'),
        h('button', { 'data-help': 'copiar', class: 'mini', title: 'Copiar', onclick: () => { navigator.clipboard.writeText(it.text); toast('Copiado'); } }, '⧉'),
        h('button', { 'data-help': 'arquivar', class: 'mini', title: 'Arquivar', onclick: async () => { await B.items.update(it.id, { state: 'archived' }); renderPanel(); } }, '✕')));
    draggable(el, { kind: 'item', id: it.id, text: it.text });
    return el;
  }

  function noteRow(it) {
    const txt = h('div', { class: 'item-text', text: it.text });
    editable(txt, it.text, async (val) => { if (val) await B.items.update(it.id, { text: val }); renderPanel(); });
    const el = h('div', { class: `item t-${it.type}`, dataset: { id: it.id } },
      h('span', { class: 'type-dot', title: TYPE_LABEL[it.type] }), txt,
      h('div', { class: 'item-actions' },
        it.remind_at ? h('span', { class: 'when', text: new Date(it.remind_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) }) : null,
        h('button', { 'data-help': 'virar-prompt', class: 'mini', title: 'Virar prompt', onclick: async () => { await B.items.update(it.id, { type: 'prompt' }); renderPanel(); } }, '↑⚡'),
        h('button', { 'data-help': 'por-hoje', class: 'mini', title: 'Pôr no Hoje', onclick: () => addItemToToday(it.id) }, '☀︎'),
        h('button', { 'data-help': 'arquivar', class: 'mini', title: 'Arquivar', onclick: async () => { await B.items.update(it.id, { state: 'archived' }); renderPanel(); } }, '✕')));
    draggable(el, { kind: 'item', id: it.id, text: it.text });
    return el;
  }

  function addBox(projectId, type, placeholder) {
    const ta = h('textarea', { class: 'aurora-input add', rows: 1, placeholder });
    ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; });
    ta.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        const text = ta.value.trim(); if (!text) return;
        await B.items.create({ project_id: projectId, text, type }); ta.value = '';
        if (S.view === 'inbox') renderInbox(); else renderPanel();
        renderSide();
      }
    });
    return ta;
  }

  async function stepDone(p) {
    await B.items.create({ project_id: p.id, text: p.next_step, type: 'step' }).then(it => B.items.update(it.id, { state: 'done' }));
    await B.projects.update(p.id, { next_step: null });
    await loadProjects(); renderPanel(); renderSide();
    toast('Feito. Qual é o próximo passo?');
    const ns = document.querySelector('#panel .next'); if (ns) ns.click();
  }

  async function addStepToToday(p) {
    const it = await B.items.create({ project_id: p.id, text: p.next_step, type: 'step' });
    await addItemToToday(it.id);
  }

  async function addItemToToday(id) {
    const cur = await B.items.today(today());
    if (cur.some(i => i.id === id)) { toast('Já está no Hoje'); return; }
    if (cur.filter(i => i.state !== 'done').length >= 3) { toast('O Hoje já tem 3 coisas. Tire uma para pôr esta.'); return; }
    await B.today.set([...cur.map(i => i.id), id]);
    toast('No Hoje ☀︎'); renderSide(); if (S.view === 'today') renderToday();
  }

  // ---------------- foco / estante (D11) ----------------
  async function bringToFocus(p) {
    try { await B.projects.update(p.id, { status: 'focus' }); await loadProjects(); go('project', p.id); }
    catch (e) {
      if (errCode(e) !== 'FOCUS_FULL') { toast(e.message); return; }
      modal((c, close) => {
        c.append(h('h2', { text: `Já tem ${S.settings.focus_limit || 3} projetos em foco` }),
          h('p', { class: 'muted', text: `Para trazer ${p.name}, estacione um. O "onde parei" dele fica guardado.` }),
          h('div', { class: 'park-list' }, focusProjects().map(f => h('button', { class: 'park-opt', onclick: async () => { await B.projects.swapFocus(f.id, p.id); close(); await loadProjects(); go('project', p.id); } },
            h('strong', { text: f.name }), h('span', { class: 'muted', text: f.where_stopped ? f.where_stopped.slice(0, 120) : 'sem registro' }),
            f.last_touched_at ? h('span', { class: 'when', text: `mexido ${ago(f.last_touched_at)}` }) : null))),
          h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Deixar como está')));
      });
    }
  }

  async function park(p) {
    modal((c, close) => {
      const ws = h('textarea', { class: 'aurora-input', rows: 3 }); ws.value = p.where_stopped || '';
      const ns = h('input', { class: 'aurora-input', placeholder: 'Quando voltar, o primeiro passo é…' }); ns.value = p.next_step || '';
      c.append(h('h2', { text: `Estacionar ${p.name}` }), h('p', { class: 'muted', text: 'Confira o registro antes de guardar. Os terminais continuam abertos até você fechar.' }),
        field('Onde parei', ws), field('Ao voltar, o primeiro passo', ns),
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar'),
          h('button', { class: 'aurora-btn aurora-btn--primary', onclick: async () => {
            const patch = { status: 'shelf' };
            if (ws.value.trim() !== (p.where_stopped || '')) patch.where_stopped = ws.value.trim() || null;
            if (ns.value.trim() !== (p.next_step || '')) patch.next_step = ns.value.trim() || null;
            await B.projects.update(p.id, patch); close(); await loadProjects(); renderSide(); renderHead();
          } }, 'Estacionar')));
    });
  }

  // ---------------- Hoje (D12) ----------------
  async function renderToday() {
    const v = clear($('#view-today'));
    const s = await B.today.suggest();
    const chosen = s.chosen;
    const wrap = h('div', { class: 'today' });
    wrap.appendChild(h('p', { class: 'lead', text: chosen.length ? 'Suas coisas de hoje. Só isso. (arraste para mudar a ordem)' : 'Escolha até 3 coisas para hoje. O resto espera, sem problema.' }));
    const slots = h('div', { class: 'slots' });
    for (let i = 0; i < 3; i++) {
      const it = chosen[i];
      if (it) {
        const done = it.state === 'done';
        const el = h('div', { class: `slot aurora-glass ${done ? 'done' : ''}`, dataset: { id: it.id } },
          h('button', { 'data-help': 'hoje-feito', class: `check ${done ? 'on' : ''}`, title: done ? 'Desfazer' : 'Feito', onclick: async () => { await B.items.update(it.id, { state: done ? 'active' : 'done' }); renderToday(); renderSide(); } }, done ? '✓' : ''),
          h('div', { class: 'slot-body' }, h('div', { class: 'slot-text', text: it.text }), h('button', { 'data-help': 'hoje-projeto', class: 'slot-proj', text: it.project_name, onclick: () => go('project', it.project_id) })),
          h('button', { 'data-help': 'hoje-tirar', class: 'mini', title: 'Tirar do Hoje (volta para o projeto)', onclick: async () => { await B.today.set(chosen.filter(x => x.id !== it.id).map(x => x.id)); renderToday(); renderSide(); } }, '✕'));
        draggable(el, { kind: 'today', id: it.id, text: it.text });
        slots.appendChild(el);
      } else slots.appendChild(h('div', { class: 'slot empty-slot', text: `${i + 1}` }));
    }
    sortable(slots, { accepts: (d) => d.kind === 'today', itemSelector: '.slot[data-id]', onDrop: async (ids) => { await B.today.set(ids).catch(e => toast(e.message)); renderToday(); } });
    dropTarget(slots, { accepts: (d) => d.kind === 'item', onDrop: (d) => addItemToToday(d.id) });
    wrap.appendChild(slots);
    const free = 3 - chosen.length;
    const sugg = s.suggestions.filter(x => !chosen.some(c => c.text === x.text));
    if (free > 0 && sugg.length) {
      wrap.appendChild(h('h3', { text: 'Sugestões dos seus projetos em foco' }));
      wrap.appendChild(h('div', { class: 'sugg' }, sugg.map(x => h('button', { 'data-help': 'hoje-sugestao', class: 'sugg-item aurora-glass', onclick: async () => {
        let id = x.item_id;
        if (!id) id = (await B.items.create({ project_id: x.project_id, text: x.text, type: 'step' })).id;
        await B.today.set([...chosen.map(c => c.id), id]); renderToday(); renderSide();
      } }, h('span', { class: 'plus', text: '+' }), h('span', { text: x.text }), h('span', { class: 'chip', text: x.project_name })))));
    } else if (free > 0 && !chosen.length) {
      wrap.appendChild(h('p', { class: 'muted', text: 'Nenhum projeto em foco tem próximo passo ainda. Abra um projeto e escreva o próximo passo no painel.' }));
    }
    v.appendChild(wrap);
  }

  // ---------------- Inbox ----------------
  async function renderInbox() {
    const v = clear($('#view-inbox'));
    const items = await B.items.list('inbox');
    const wrap = h('div', { class: 'inbox' });
    wrap.appendChild(h('p', { class: 'lead', text: items.length ? 'O que você anotou sem projeto. Arraste cada um para um projeto da barra lateral, quando der.' : `Inbox vazia. ${K.note} anota de qualquer lugar.` }));
    wrap.appendChild(addBox('inbox', 'note', `Anotar… (${K.enter})`));
    const list = h('div', { class: 'item-list' });
    for (const it of items) {
      const sel = h('select', { class: 'aurora-input sm', title: 'Mover para projeto' }, h('option', { value: '', text: 'mover para…' }),
        S.projects.filter(p => !p.system).map(p => h('option', { value: p.id, text: p.name })));
      sel.addEventListener('change', () => { if (sel.value) moveItem(it.id, sel.value); });
      const type = h('select', { class: 'aurora-input sm' }, ['note', 'idea', 'prompt', 'reminder'].map(t => h('option', { value: t, text: TYPE_LABEL[t], selected: it.type === t })));
      type.addEventListener('change', async () => { await B.items.update(it.id, { type: type.value }); renderInbox(); });
      const txt = h('div', { class: 'item-text', text: it.text });
      editable(txt, it.text, async (val) => { if (val) await B.items.update(it.id, { text: val }); renderInbox(); });
      const el = h('div', { class: `item big t-${it.type}`, dataset: { id: it.id } }, h('span', { class: 'type-dot' }), txt,
        h('div', { class: 'item-actions' }, h('span', { class: 'when', text: ago(it.created_at) }), type, sel,
          h('button', { 'data-help': 'por-hoje', class: 'mini', title: 'Pôr no Hoje', onclick: () => addItemToToday(it.id) }, '☀︎'),
          h('button', { 'data-help': 'arquivar', class: 'mini', title: 'Arquivar', onclick: async () => { await B.items.update(it.id, { state: 'archived' }); renderInbox(); renderSide(); } }, '✕')));
      draggable(el, { kind: 'item', id: it.id, text: it.text });
      list.appendChild(el);
    }
    sortable(list, { accepts: (d) => d.kind === 'item' && items.some(i => i.id === d.id), itemSelector: '.item[data-id]', onDrop: async (ids) => { await B.items.reorder(ids); renderInbox(); } });
    wrap.appendChild(list);
    v.appendChild(wrap);
  }

  // ---------------- modais ----------------
  function field(label, input) { return h('label', { class: 'field' }, h('span', { text: label }), input); }

  function engineSelect(current) {
    const def = defaultEngine();
    return h('select', { class: 'aurora-input' },
      h('option', { value: '', text: def ? `Padrão (${def.name})` : 'Padrão (nenhum configurado)', selected: !current }),
      S.engines.map(e => h('option', { value: e.id, text: e.name, selected: current === e.id })),
      h('option', { value: 'none', text: 'Nenhum: terminais na pasta do projeto', selected: current === 'none' }));
  }

  function newProjectModal() {
    modal((c, close) => {
      const name = h('input', { class: 'aurora-input', placeholder: 'Nome do projeto', autofocus: true });
      const kind = h('select', { class: 'aurora-input' }, Object.entries(KIND_LABEL).map(([k, l]) => h('option', { value: k, text: l })));
      const dir = h('input', { class: 'aurora-input', placeholder: 'Pasta (opcional para live/música)' });
      const eng = engineSelect(null);
      const pick = h('button', { 'data-help': 'pasta-escolher', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => { const d = await B.app.pickFolder(); if (d) { dir.value = d; if (!name.value) name.value = d.split('/').pop(); } } }, 'Escolher…');
      const ok = async () => {
        try {
          const p = await B.projects.create({ name: name.value, kind: kind.value, paths: dir.value.trim() ? [dir.value.trim()] : [] });
          if (eng.value) await B.projects.update(p.id, { engine_id: eng.value });
          close(); await loadProjects(); go('project', p.id);
        } catch (e) { toast(e.message); }
      };
      // v0.9 github: atalho para quem já tem o projeto no GitHub
      const fromGh = window.GitHubUI && !window.__REMOTE ? h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'Baixa para este computador um projeto que já está na sua conta do GitHub e abre aqui.', onclick: () => { close(); openGitHubProject(false); } }, 'Abrir projeto do GitHub…') : null;
      // v0.9 github (fim)
      c.append(h('h2', { text: 'Novo projeto' }), fromGh, field('Nome', name), field('Tipo', kind), field('Pasta do projeto', h('div', { class: 'row' }, dir, pick)), field('Motor', eng),
        h('p', { class: 'muted small', text: 'Entra na estante. Arraste para "Em foco" quando for trabalhar nele.' }),
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar'), h('button', { class: 'aurora-btn aurora-btn--primary', onclick: ok }, 'Criar')));
    });
  }

  // ================= v0.9 várias pastas =================
  const shortPath = (d) => String(d).replace(/^(\/Users\/|[A-Za-z]:\\Users\\)[^/\\]+/, '~');
  const folderName = (d) => String(d).split(/[\\/]/).filter(Boolean).pop() || String(d);

  // pergunta em qual pasta abrir; com 0 ou 1 pasta não pergunta. Devolve o caminho, null (sem pasta) ou undefined (cancelou)
  function pickProjectFolder(p) {
    const paths = p.paths || [];
    if (paths.length < 2) return Promise.resolve(paths[0] || null);
    return new Promise((resolve) => {
      let chosen; // undefined = cancelou
      modal((c, close) => {
        c.append(h('h2', { text: 'Em qual pasta abrir?' }), h('p', { class: 'muted small', text: `${p.name} tem ${paths.length} pastas.` }),
          h('div', { class: 'park-list' }, paths.map((d, i) => h('button', { class: 'park-opt', onclick: () => { chosen = d; close(); } },
            h('strong', { text: `${folderName(d)}${i === 0 ? ' (principal)' : ''}` }), h('span', { class: 'muted small', text: shortPath(d) })))),
          h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar')));
      }, { onClose: () => resolve(chosen) });
    });
  }

  // editor das pastas do projeto: cada mudança é gravada na hora e validada no processo principal (pasta local que existe,
  // nunca de rede). A 1ª é a principal (onde os terminais abrem por padrão).
  function foldersEditor(p0) {
    const box = h('div', { class: 'folders' });
    const typed = h('input', { class: 'aurora-input', placeholder: HOST_PATH_HINT });
    const apply = async (next) => {
      try { await B.projects.update(p0.id, { paths: next }); }
      catch (e) { toast(e.message, 5000); return false; }
      await loadProjects(); renderSide(); renderHead(); renderPanel(); paint(); return true;
    };
    const add = async (d) => {
      d = String(d || '').trim(); if (!d) return;
      if (/^[\\/]{2}/.test(d)) { toast('Pasta de rede não serve: use uma pasta do disco deste ' + HOST); return; }
      const cur = (proj(p0.id) || p0).paths || [];
      if (cur.includes(d)) { toast('Esta pasta já está no projeto'); return; }
      if (cur.length >= 10) { toast('No máximo 10 pastas por projeto'); return; }
      if (await apply([...cur, d])) typed.value = '';
    };
    function paint() {
      const cur = (proj(p0.id) || p0).paths || [];
      clear(box);
      if (!cur.length) box.appendChild(h('p', { class: 'muted small', text: 'Sem pasta (projeto de live, música ou outro).' }));
      cur.forEach((d, i) => box.appendChild(h('div', { class: 'folder-row' },
        h('div', { class: 'folder-name' }, h('strong', { text: folderName(d) }), i === 0 ? h('span', { class: 'chip neon', text: 'principal' }) : null),
        h('span', { class: 'muted small mono folder-path', title: d, text: shortPath(d) }),
        i > 0 ? h('button', { 'data-help': 'pasta-principal', class: 'mini', title: 'Tornar principal: os terminais novos abrem nela', onclick: () => apply([d, ...cur.filter(x => x !== d)]) }, '↑ principal') : null,
        h('button', { 'data-help': 'pasta-tirar', class: 'mini', title: 'Tirar do projeto (não apaga nada do disco)', onclick: () => apply(cur.filter(x => x !== d)) }, '×'))));
      box.appendChild(h('div', { class: 'row' }, typed,
        h('button', { 'data-help': 'pasta-adicionar', class: 'aurora-btn aurora-btn--glass sm', onclick: () => add(typed.value) }, 'Adicionar'),
        window.__REMOTE ? null : h('button', { 'data-help': 'pasta-escolher', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => { const d = await B.app.pickFolder().catch(() => null); if (d) add(d); } }, 'Escolher…')));
      box.appendChild(h('p', { class: 'muted small', text: 'As pastas são salvas na hora. Terminais novos perguntam em qual pasta abrir; Arquivos e Mudanças têm um seletor de pasta.' }));
    }
    typed.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(typed.value); } });
    paint();
    return box;
  }

  // ================= v0.9 tarefa isolada =================
  const TASK_HELP = 'Cria uma cópia do projeto numa branch própria para o Claude trabalhar sem mexer no que você tem aberto. Quando terminar, você junta o resultado (Concluir) ou joga fora (Descartar). Nada vai para a internet.';
  const TASK_CODE = { M: 'modificado', A: 'novo', D: 'apagado', R: 'renomeado', C: 'copiado', '?': 'novo', U: 'conflito' };

  async function loadTasks(pid) {
    try { S.tasks[pid] = await B.tasks.list(pid); } catch { S.tasks[pid] = []; }
    const orph = S.tasks[pid].filter(k => k.status === 'orphan');
    if (orph.length && !S.orphanSeen[pid]) { S.orphanSeen[pid] = true; const p = proj(pid); toast(`${p ? p.name + ': ' : ''}${orph.length} tarefa(s) isolada(s) sem a pasta (${orph.map(k => k.name).join(', ')}). Veja em Tarefas.`, 8000); }
    return S.tasks[pid];
  }
  // a tarefa a que um terminal pertence: ele abre DENTRO da cópia (cwd = pasta da tarefa)
  function taskOf(t) { return t && t.cwd ? (S.tasks[t.project_id] || []).find(k => k.path === t.cwd && k.status === 'active') || null : null; }
  function taskChip(task) {
    const text = `⎇ ${task.branch} · :${task.port}`;
    const title = `Tarefa isolada "${task.name}": cópia do projeto na branch ${task.branch} (saiu de ${task.base_branch}), porta ${task.port} na variável PORT.${window.__REMOTE ? '' : ' Clique para concluir ou descartar.'}`;
    if (window.__REMOTE) return h('span', { class: 'chip task', title, text });
    return h('button', { 'data-help': 'tarefa-chip', class: 'chip task', title, onmousedown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); taskModal(task); } }, text);
  }

  // terminais que sumiram no processo principal (tarefa juntada/descartada): tira da tela sem perguntar nada
  async function forgetTerminal(pid, t) {
    await window.Terminals.close(t.id);
    S.layout[pid] = (S.layout[pid] || []).filter(x => x.id !== t.id);
    delete S.cst[t.id]; delete S.ctx[t.id]; delete S.urls[t.id];
    if (L.has(S.tree, t.id)) {
      const next = S.layout[pid].find(x => !L.has(S.tree, x.id));
      S.tree = next ? L.replace(S.tree, t.id, next.id) : L.remove(S.tree, t.id);
      if (S.focusTerm === t.id) S.focusTerm = next ? next.id : (L.leaves(S.tree)[0] || null);
      if (next) S.activeTab[pid] = next.id;
      saveTree();
    }
    if (S.activeTab[pid] === t.id) delete S.activeTab[pid];
  }
  async function afterTaskChange(pid) {
    await loadTasks(pid);
    let dropped = false;
    if (S.layout[pid]) {
      const rows = await B.terminals.list(pid).catch(() => null);
      if (rows) {
        const keep = new Set(rows.map(r => r.id));
        for (const t of S.layout[pid].filter(x => !keep.has(x.id))) { await forgetTerminal(pid, t); dropped = true; }
      }
    }
    if (S.view === 'project' && S.activeId === pid) { renderTabs(); renderHead(); renderPanel(); if (dropped) { await renderPanes(); showTerminals(); } }
    if (window.ActivityUI) window.ActivityUI.Office.sync();
  }

  async function openTaskClaude(p, task, name) {
    await ensureLayout(p);
    const t = { id: newId(), project_id: p.id, name: name || `tarefa ${task.name}`, cwd: task.path, startup: 'bancada:claude', skip_perms: false };
    await B.terminals.save(t);
    S.layout[p.id] = [...(S.layout[p.id] || []), t]; S.activeTab[p.id] = t.id;
    return t;
  }

  function newTaskModal(p) {
    if (window.__REMOTE) return;
    modal((c, close) => {
      const paths = p.paths || [];
      const name = h('input', { class: 'aurora-input', placeholder: 'ex.: login-novo', autofocus: true, maxlength: 40 });
      const folder = paths.length > 1 ? h('select', { class: 'aurora-input' }, paths.map((d, i) => h('option', { value: i, text: `${folderName(d)} — ${shortPath(d)}` }))) : null;
      const env = h('input', { type: 'checkbox', checked: true });
      const deps = h('input', { type: 'checkbox' });
      const hint = h('p', { class: 'muted small' });
      const err = h('p', { class: 'small danger hidden' });
      const btn = h('button', { class: 'aurora-btn aurora-btn--primary' }, 'Criar e abrir o Claude');
      const valid = () => /^[a-z0-9][a-z0-9-]{0,39}$/.test(name.value);
      const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
      const sync = () => { hint.textContent = valid() ? `Branch tarefa/${name.value}. A Bancada escolhe uma porta própria (variável PORT) para o servidor da tarefa não brigar com o seu.` : 'Dê um nome curto: letras minúsculas, números e hífen.'; btn.disabled = !valid(); err.classList.add('hidden'); };
      name.addEventListener('input', sync);
      name.addEventListener('blur', () => { name.value = norm(name.value); sync(); });
      const ok = async () => {
        name.value = norm(name.value); sync(); if (!valid()) return;
        btn.disabled = true; btn.textContent = 'Criando…';
        try {
          const r = await B.tasks.create({ projectId: p.id, name: name.value, copyEnv: env.checked, installDeps: deps.checked, repoIdx: folder ? Number(folder.value) : 0 });
          close();
          await loadTasks(p.id);
          const t = await openTaskClaude(p, r.task);
          if (r.installCommand) {   // o usuário vê a instalação rodando no terminal da própria tarefa
            const ti = { id: newId(), project_id: p.id, name: 'instalar', cwd: r.task.path, startup: r.installCommand, skip_perms: false };
            await B.terminals.save(ti); S.layout[p.id] = [...S.layout[p.id], ti];
          }
          if (r.dirtyMain) toast(`A pasta principal tem ${r.dirtyMain} mudança(s) não salva(s): a tarefa parte do último commit e não leva elas.`, 8000);
          if (S.activeId !== p.id) S.activeId = p.id;
          renderHead(); await showTerminals({ fromTab: true });
        } catch (e) { err.textContent = String(e.message).replace(/^\[[A-Z_]+\]\s*/, ''); err.classList.remove('hidden'); btn.textContent = 'Criar e abrir o Claude'; btn.disabled = !valid(); }
      };
      btn.addEventListener('click', ok);
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
      c.append(h('h2', { text: `Nova tarefa isolada em ${p.name}` }),
        h('p', { class: 'muted small', text: TASK_HELP }),
        field('Nome da tarefa', name), hint, folder ? field('Repositório (pasta do projeto)', folder) : null,
        h('label', { class: 'field check' }, env, h('span', { text: 'Copiar os arquivos .env (segredos de desenvolvimento que o git ignora e não vêm junto)' })),
        h('label', { class: 'field check' }, deps, h('span', { text: 'Instalar as dependências (npm, pnpm ou yarn) num terminal da tarefa, à vista' })),
        err, h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar'), btn));
      sync();
    });
  }

  function tasksModal(p) {
    modal((c, close) => {
      const list = S.tasks[p.id] || [];
      c.append(h('h2', { text: `Tarefas isoladas de ${p.name}` }),
        list.length ? h('div', { class: 'park-list' }, list.map(k => h('button', { class: 'park-opt', onclick: () => { close(); taskModal(k); } },
          h('strong', { text: `${k.name}${k.status === 'orphan' ? ' — sem pasta' : ''}` }), h('span', { class: 'muted small', text: `${k.branch} · saiu de ${k.base_branch} · porta ${k.port}` }))))
          : h('p', { class: 'muted', text: 'Nenhuma tarefa aberta.' }),
        h('div', { class: 'row end' }, h('button', { 'data-help': 'tarefa-isolada', class: 'aurora-btn aurora-btn--text', onclick: close }, 'Fechar'), h('button', { 'data-help': 'tarefa-isolada', class: 'aurora-btn aurora-btn--primary', onclick: () => { close(); newTaskModal(p); } }, '+ Tarefa isolada')));
    });
  }

  function taskModal(task) {
    if (window.__REMOTE) return;
    const p = proj(task.project_id); if (!p) return;
    modal((c, close) => {
      const orphan = task.status === 'orphan';
      c.append(h('h2', { text: `Tarefa ${task.name}` }),
        h('p', { class: 'muted small', text: orphan ? 'A pasta desta tarefa não existe mais (foi apagada fora da Bancada). Só dá para descartar o registro.' : `Cópia do projeto na branch ${task.branch}, que saiu de ${task.base_branch}. Porta ${task.port} (variável PORT).` }),
        h('div', { class: 'muted small mono', text: shortPath(task.path) }),
        h('div', { class: 'row wrap' },
          orphan ? null : h('button', { 'data-help': 'tarefa-concluir', class: 'aurora-btn aurora-btn--primary sm', onclick: () => { close(); concludeModal(task); } }, 'Concluir…'),
          orphan ? null : h('button', { 'data-help': 'tarefa-claude', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => { close(); try { await openTaskClaude(p, task, `tarefa ${task.name} ${((S.layout[p.id] || []).filter(t => t.cwd === task.path).length) + 1}`); S.activeId = p.id; await showTerminals({ fromTab: true }); } catch (e) { toast(e.message); } } }, 'Abrir outro Claude aqui'),
          h('button', { class: 'aurora-btn aurora-btn--text danger sm', onclick: () => { close(); discardTask(task); } }, orphan ? 'Descartar o registro' : 'Descartar…'),
          h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: close }, 'Fechar')));
    });
  }

  async function discardTask(task) {
    if (!confirm(`Descartar a tarefa "${task.name}"?\n\nA cópia e a branch ${task.branch} serão apagadas, com tudo que o Claude fez nela e não foi juntado. Isso não pode ser desfeito.`)) return;
    try { await B.tasks.discard(task.id); toast('Tarefa descartada'); } catch (e) { toast(e.message, 6000); }
    await afterTaskChange(task.project_id);
  }

  async function concludeModal(task) {
    let sum;
    try { sum = await B.tasks.summary(task.id); } catch (e) { toast(e.message, 6000); return; }
    modal((c, close) => {
      const dirty = sum.dirty || []; const files = sum.files || [];
      const nothing = !sum.ahead && !dirty.length;
      const msg = h('input', { class: 'aurora-input', value: `Tarefa ${task.name}` });
      const out = h('div', { class: 'task-out' });
      const list = (arr) => h('div', { class: 'task-files mono small' }, arr.slice(0, 60).map(f => h('div', { title: TASK_CODE[f.code] || f.code }, h('span', { class: `fc c-${f.code === '?' ? 'u' : f.code}`, text: f.code }), ' ' + f.path)),
        arr.length > 60 ? h('div', { class: 'muted', text: `… e mais ${arr.length - 60}` }) : null);
      const go = h('button', { 'data-help': 'tarefa-juntar', class: 'aurora-btn aurora-btn--primary', disabled: nothing }, `Juntar em ${sum.baseBranch}`);
      const say = (cls, text, extra) => { clear(out); out.appendChild(h('p', { class: `small ${cls}`, text })); if (extra) out.appendChild(extra); };
      go.addEventListener('click', async () => {
        go.disabled = true; go.textContent = 'Juntando…';
        try {
          const r = await B.tasks.conclude(task.id, dirty.length ? { commitMessage: msg.value } : {});
          if (r.merged) { close(); toast(`Juntado em ${r.base} (${r.hash}).${r.cleaned ? ' A cópia da tarefa foi apagada.' : ' A cópia ficou no disco: dá para apagar à mão.'}`, 7000); await afterTaskChange(task.project_id); return; }
          if (r.conflict) say('amber-text', r.message, list(r.files.map(f => ({ code: 'U', path: f }))));
          else say('muted', r.message || 'Nada para juntar.');
        } catch (e) { say('danger', String(e.message).replace(/^\[[A-Z_]+\]\s*/, '')); }
        go.disabled = nothing; go.textContent = `Juntar em ${sum.baseBranch}`;
      });
      c.classList.add('wide');
      c.append(h('h2', { text: `Concluir a tarefa ${task.name}` }),
        h('p', { class: 'muted small', text: `Junta a branch ${task.branch} na ${sum.baseBranch}, só aqui neste ${HOST} (nada é enviado para a internet). Se houver conflito, a Bancada desfaz e não altera nada.` }),
        nothing ? h('p', { class: 'muted', text: 'A tarefa ainda não tem nenhuma mudança. Se não vai usar, descarte.' }) : null,
        sum.ahead ? h('p', { class: 'small' }, h('strong', { text: `${sum.ahead} commit(s) salvos na tarefa` }), sum.shortstat ? ` · ${sum.shortstat}` : '') : null,
        files.length ? list(files) : null,
        dirty.length ? h('div', {}, h('p', { class: 'small amber-text', text: `${dirty.length} arquivo(s) ainda não salvos (commit) na tarefa. Para juntar, a Bancada salva eles primeiro, com esta mensagem:` }), list(dirty), msg) : null,
        out,
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar'), go));
    });
  }
  // ================= fim v0.9 =================

  // v0.9 github: baixa um projeto do GitHub e abre. fromWelcome: se a pessoa desistir, volta às boas-vindas.
  function openGitHubProject(fromWelcome) {
    window.GitHubUI.openFromGitHub({ onOpened: async (project) => {
      if (!S.settings.onboarded) { await B.settings.set({ onboarded: true }); S.settings = await B.settings.get(); }
      await loadProjects(); renderSide(); if (project) go('project', project.id);
    } });
  }

  function projectSettingsModal(p) {
    modal((c, close) => {
      const name = h('input', { class: 'aurora-input', value: p.name });
      const kind = h('select', { class: 'aurora-input' }, Object.entries(KIND_LABEL).map(([k, l]) => h('option', { value: k, text: l, selected: p.kind === k })));
      const folders = foldersEditor(p);   // v0.9 várias pastas: editor com validação na hora
      const aliases = h('input', { class: 'aurora-input', value: (p.aliases || []).join(', '), placeholder: 'outros nomes: meuapp, meu app' });
      const eng = engineSelect(p.engine_id);
      // v0.9 sinais: o Claude abre sabendo onde parou (padrão ligado); só no computador
      const openCtx = h('input', { type: 'checkbox', checked: true });
      const openCtxRow = window.__REMOTE || !B.sinais || !B.sinais.setOpeningContext ? null
        : h('label', { class: 'row small', title: 'O Claude abre sabendo o "onde parei", o próximo passo e até 5 pendências deste projeto.' }, openCtx, h('span', { text: ' Claude abre sabendo onde parei' }));
      c.append(h('h2', { text: p.name }), field('Nome', name), field('Tipo', kind), field('Motor (onde o Claude deste projeto roda)', eng), ...(openCtxRow ? [openCtxRow] : []),
        h('div', { class: 'field' }, h('span', { text: 'Pastas do projeto' }), folders), field(`Apelidos (ajudam a achar as sessões e o #tag do ${K.note})`, aliases),
        h('div', { class: 'row between' },
          h('button', { class: 'aurora-btn aurora-btn--text danger', onclick: async () => { if (!confirm(`Apagar ${p.name}? As notas somem da lista.`)) return; await B.projects.update(p.id, { deleted: true }); close(); await loadProjects(); go(focusProjects()[0] ? 'project' : 'today', focusProjects()[0] && focusProjects()[0].id); } }, 'Apagar projeto'),
          h('div', { class: 'row' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar'),
            h('button', { class: 'aurora-btn aurora-btn--primary', onclick: async () => {
              try {
                if (openCtxRow) await B.sinais.setOpeningContext(p.id, openCtx.checked);
                await B.projects.update(p.id, { name: name.value, kind: kind.value, engine_id: eng.value || null, aliases: aliases.value.split(',').map(s => s.trim()).filter(Boolean) });
                close(); await loadProjects(); renderSide(); renderHead(); renderPanel();
              } catch (e) { toast(e.message); }
            } }, 'Salvar'))));
    });
  }

  // Seção "Motores" dos Ajustes: escolher a pasta-cérebro (ex.: athena-os), ver se está ok, trocar o padrão.
  function enginesSection(onChange) {
    const box = h('div', { class: 'engines' });
    const paint = async () => {
      S.engines = await B.engines.check();      // verifica de novo cada pasta
      const sugg = await B.engines.suggest().catch(() => []);
      clear(box);
      if (!S.engines.length) box.appendChild(h('p', { class: 'muted small', text: 'Nenhum motor. Sem motor, os terminais abrem na pasta de cada projeto.' }));
      for (const e of S.engines) {
        const st = e.status || {};
        box.appendChild(h('div', { class: `engine-row ${st.ok ? '' : 'bad'}` },
          h('input', { type: 'radio', name: 'eng-default', checked: e.is_default, title: 'Motor padrão', onchange: async () => { await B.engines.setDefault(e.id); paint(); onChange(); } }),
          h('div', { class: 'engine-info' },
            h('div', { class: 'row' }, h('strong', { text: e.name }), st.version ? h('span', { class: 'chip', text: st.version }) : null, e.is_default ? h('span', { class: 'chip neon', text: 'padrão' }) : null),
            h('div', { class: 'muted small', text: e.path.replace(/^\/Users\/[^/]+/, '~') }),
            h('div', { class: `small ${st.ok ? 'ok-text' : 'danger'}`, text: st.ok ? `✓ ${st.commands} comandos · ${st.skills} skills · verificado ${ago(st.checked_at)}${st.updated_at ? ` · atualizado ${ago(st.updated_at)}` : ''}` : `✕ ${st.error || 'com problema'}` }),
            ...(st.warnings || []).map(w => h('div', { class: 'small amber-text', text: w }))),
          h('button', { 'data-help': 'motor-remover', class: 'mini', title: 'Remover motor', onclick: async () => { if (!confirm(`Remover o motor ${e.name}? A pasta não é apagada.`)) return; await B.engines.remove(e.id); paint(); onChange(); } }, '✕')));
      }
      const add = async (p, n) => { try { await B.engines.add({ path: p, name: n }); paint(); onChange(); } catch (er) { toast(er.message); } };
      box.appendChild(h('div', { class: 'row wrap' },
        h('button', { 'data-help': 'motor-selecionar', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => { const d = await B.app.pickFolder(); if (d) add(d); } }, '+ Selecionar motor…'),
        ...sugg.map(s => h('button', { class: 'aurora-btn aurora-btn--text sm', title: s.path, onclick: () => add(s.path, s.name) }, `+ ${s.name}`))));
    };
    paint();
    return box;
  }

  // Acesso remoto: só pelo Tailscale do Mac. Liga/desliga, pareia aparelho por QR, revoga.
  function remoteSection() {
    const box = h('div', { class: 'engines' });
    const paint = async () => {
      const st = await B.remote.status(); const devs = await B.remote.devices();
      clear(box);
      box.appendChild(h('p', { class: 'muted small', text: `Use a Bancada pelo celular ou iPad como se estivesse aqui, terminais incluídos. Só funciona pelo Tailscale (seus aparelhos); nada fica aberto no Wi-Fi. Enquanto estiver ligado, o ${HOST} não entra em repouso.` }));
      const toggle = h('input', { type: 'checkbox', checked: st.enabled, onchange: async () => {
        const r = toggle.checked ? await B.remote.enable() : await B.remote.disable();
        if (r && r.error) toast(r.error, 6000);
        paint();
      } });
      box.appendChild(h('label', { class: 'field check' }, toggle, h('span', { text: st.running ? `Ligado em ${st.url} · ${st.clients} aparelho(s) conectado(s)` : st.enabled ? `Ligado, esperando o Tailscale${st.tailscale ? '' : ` (desligado neste ${HOST})`}` : 'Desligado' })));
      // v1.0 cel (T9.3): a conexão é pelo Tailscale (VPN própria, 100.64.0.0/10)? E o guia de "usar fora de casa"
      if (st.running) box.appendChild(h('p', { class: 'small', text: st.viaTailscale ? `✅ Conexão pelo Tailscale (${st.ip}): só os seus aparelhos entram, de casa ou de fora.` : `⚠️ Este endereço (${st.ip}) não é do Tailscale. Só pareie se você sabe o que está fazendo.` }));
      box.appendChild(h('details', { class: 'small' }, h('summary', { 'data-help': 'Passo a passo para usar a Bancada no celular fora de casa, pela sua VPN (Tailscale), sem abrir nenhuma porta.', text: 'Como usar fora de casa (pela sua VPN)' }),
        h('ol', {}, h('li', { text: `Instale o Tailscale no ${HOST} e no celular (loja de apps) e entre com a mesma conta nos dois.` }),
          h('li', { text: `Deixe o ${HOST} ligado e acordado, com o Tailscale conectado.` }),
          h('li', { text: 'No celular, ligue o Tailscale (de qualquer rede: 4G, Wi-Fi do trabalho…) e abra o endereço da Bancada ou leia o QR daqui.' }),
          h('li', { text: 'Nada fica aberto na internet: o Tailscale cria um túnel privado só entre os seus aparelhos.' }))));
      if (st.running) {
        const qrBox = h('div', { class: 'qr' });
        box.append(h('div', { class: 'row wrap' }, h('button', { 'data-help': 'celular-parear', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => {
          try {
            const r = await B.remote.pairStart();
            clear(qrBox).append(h('img', { src: r.qr, alt: 'QR de pareamento', width: 200, height: 200 }),
              h('p', { class: 'muted small', text: 'Leia com a câmera do iPhone/iPad (com o Tailscale ligado nele). Vale 5 minutos e uma vez só.' }),
              h('p', { class: 'muted small mono', text: r.url.replace(/#pair=.*/, '') }));
            qrBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          } catch (e) { toast(e.message); }
        } }, 'Parear aparelho (QR)')), qrBox);
      }
      for (const d of devs) {
        box.appendChild(h('div', { class: 'engine-row' }, h('div', { class: 'engine-info' }, h('strong', { text: d.name }),
          h('div', { class: 'muted small', text: `pareado ${ago(d.created_at)}${d.last_seen ? ` · visto ${ago(d.last_seen)}` : ''}` })),
          h('button', { 'data-help': 'celular-revogar', class: 'mini', title: 'Revogar (desconecta e exige parear de novo)', onclick: async () => { if (!confirm(`Revogar ${d.name}?`)) return; await B.remote.revoke(d.id); paint(); } }, 'revogar')));
      }
    };
    paint();
    return box;
  }

  // ---------------- Assistentes de IA (BP-2026-11-06-001) ----------------
  // Cartões de Claude, Codex e Google: instalado? versão? conectado? + Instalar / Entrar / Atualizar / Testar.
  // Tudo pelo instalador e pelo login OFICIAIS de cada empresa; a Bancada nunca vê senha.
  async function refreshAiInstalled() { try { S.aiInstalled = await B.ai.installed(); } catch {} return S.aiInstalled; }
  // 1.1 IA local: instalada e configurada? (decide se o botão "+ ⌂ IA local" aparece) e qual o modelo padrão (nome do terminal)
  async function refreshLocalAi() { if (window.LocalAIUI) S.localai = await window.LocalAIUI.load(); return S.localai; }

  // uma linha da Checagem: ✅ ok · ❌ falta algo (com a frase do conserto) · • não dá para saber daqui
  function checkLine(sp, extra = '') {
    const mark = sp.ok === true ? '✅' : sp.ok === false ? '❌' : '•';
    return h('div', { class: `small check-step ${sp.ok === true ? 'ok-text' : sp.ok === false ? 'amber-text' : 'muted'}` },
      h('span', { text: `${mark} ${sp.text}${extra}` }), sp.hint ? h('span', { class: 'check-hint', text: ` ${sp.hint}` }) : null);
  }
  // resumo da Checagem de todas as IAs: quais estão prontas e, se nenhuma, o que fazer
  function checkSummary(list) {
    const ready = list.filter(x => x.checkup && x.checkup.ready).map(x => x.name);
    const claudeNoPlan = list.find(x => x.id === 'claude' && x.checkup && x.checkup.suggest === 'codex');
    return h('div', { class: 'check-summary' },
      h('p', { class: `small ${ready.length ? 'ok-text' : 'amber-text'}`, text: ready.length ? `✅ Pronto para usar: ${ready.join(', ')}.` : '❌ Nenhuma IA pronta ainda: instale e entre na sua conta em pelo menos uma.' }),
      claudeNoPlan && !ready.includes('Codex') ? h('p', { class: 'small', text: claudeNoPlan.checkup.steps[claudeNoPlan.checkup.steps.length - 1].hint }) : null);
  }

  function aiSection({ after } = {}) {
    const box = h('div', { class: 'ai-cards' });
    const shellBox = h('div', { class: 'ai-shell' });
    const sysBox = window.SistemaUI && !window.__REMOTE ? window.SistemaUI.build() : null;   // v1.0 cel E10: macOS 13+ e ferramentas da Apple
    const wrap = h('div', {}, sysBox, box, shellBox);
    let busy = false;

    const card = (st) => {
      const icon = AI_ICON[st.id] || '•';
      const log = h('pre', { class: 'ai-log hidden' });
      const lines = [];
      // Checagem: instalada → conectada → plano, cada degrau com ✅/❌ e, se falhou, o que fazer (o botão está logo abaixo)
      for (const sp of (st.checkup && st.checkup.steps) || []) lines.push(checkLine(sp, sp.key === 'installed' && st.via && st.via !== 'instalador oficial' ? ` (${st.via})` : ''));
      if ((st.copies || []).length > 1) lines.push(h('div', { class: 'small amber-text', text: `${st.copies.length} cópias instaladas (${st.copies.map(c => c.via).join(', ')}). A Bancada usa ${st.copies[0].via === 'instalador oficial' ? 'a oficial' : 'a primeira'}: ${st.copies[0].path.replace(/^\/Users\/[^/]+/, '~')}.` }));
      const run = async (kind) => {
        if (busy) { toast('Espere a outra instalação terminar'); return; }
        busy = true; log.classList.remove('hidden'); log.textContent = '';
        const off = B.ai.onLog((m) => { if (m.tool !== st.id) return; log.textContent = (log.textContent + m.text).slice(-60000); log.scrollTop = log.scrollHeight; });
        try {
          const r = kind === 'install' ? await B.ai.install(st.id) : await B.ai.update(st.id);
          toast(r.ok ? `${st.name}: ${kind === 'install' ? 'instalado' : 'atualizado'}${r.version ? ` (${r.version})` : ''}` : `${st.name}: ${r.error || 'deu problema; veja o registro'}`, 6000);
          await refreshAiInstalled();
          if (r.ok && kind === 'install') { off(); busy = false; return aiLoginModal(st, after); }   // instalou → já oferece entrar na conta
        } catch (e) { toast(e.message, 6000); }
        off(); busy = false; paint();
      };
      const btns = window.__REMOTE ? [h('span', { class: 'muted small', text: 'Instalar e conectar só no computador.' })] : [
        !st.installed ? h('button', { 'data-help': 'ia-instalar', class: 'aurora-btn aurora-btn--primary sm', onclick: () => run('install') }, 'Instalar') : null,
        st.installed && st.connected !== true ? h('button', { 'data-help': 'ia-entrar', class: 'aurora-btn aurora-btn--primary sm', onclick: () => aiLoginModal(st, after) }, 'Entrar na minha conta') : null,
        st.installed && st.connected === true ? h('button', { 'data-help': 'ia-trocar-conta', class: 'aurora-btn aurora-btn--text sm', title: 'Trocar de conta ou entrar de novo', onclick: () => aiLoginModal(st, after) }, 'Trocar de conta') : null,
        st.installed ? h('button', { 'data-help': 'ia-atualizar', class: 'aurora-btn aurora-btn--glass sm', onclick: () => run('update') }, 'Atualizar') : null,
        h('button', { 'data-help': 'ia-testar', class: 'aurora-btn aurora-btn--text sm', title: 'Conferir de novo instalação, versão e conta', onclick: () => paint(true) }, 'Testar'),
      ];
      return h('div', { class: `ai-card ${st.installed && st.connected ? 'on' : ''}` },
        h('div', { class: 'row' }, h('span', { class: 'ai-icon', text: icon }), h('strong', { text: st.name }), h('span', { class: 'muted small', text: st.vendor })),
        ...lines, h('div', { class: 'muted small', text: st.plan }), st.note ? h('div', { class: 'small amber-text', text: st.note }) : null, h('div', { class: 'row wrap' }, ...btns), log);
    };

    const paintShell = async () => {
      if (window.__REMOTE) return;
      clear(shellBox);
      let sc; try { sc = await B.ai.shellCheck(); } catch { return; }
      if (sc.na || WIN) return;   // Windows: não há .zshrc para consertar
      if (sc.ok) { shellBox.appendChild(h('p', { class: 'small ok-text', text: `✓ O ${T.terminal} (fora da Bancada) também acha as IAs.` })); return; }
      shellBox.append(
        h('p', { class: 'small muted', text: `Os terminais da Bancada acham as IAs sempre. O ${T.terminal}, fora da Bancada, ${sc.duplicates ? `tem a configuração repetida ${sc.duplicates + 1} vezes no ~/.zshrc` : sc.has_line ? 'não está achando as IAs' : 'não sabe onde as IAs ficam (falta uma linha no ~/.zshrc)'}.` }),
        h('button', { 'data-help': 'ajustar-terminal', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => {
          if (!confirm(`Ajustar o ~/.zshrc para o ${T.terminal} achar claude, codex e agy?\n\nFaço uma cópia de segurança antes, removo linhas repetidas e acrescento só uma, se faltar. O resto do arquivo não muda.`)) return;
          try { const r = await B.ai.fixShell(); toast(r.changed ? `Pronto. ${r.removed ? `${r.removed} linha(s) repetida(s) removida(s). ` : ''}${r.added ? 'Linha acrescentada. ' : ''}${r.backup ? `Cópia em ${r.backup.replace(/^\/Users\/[^/]+/, '~')}` : ''}` : 'Já estava certo.', 8000); }
          catch (e) { toast(e.message); }
          paintShell();
        } }, `Consertar o ${T.terminal}`));
    };

    const paint = async (full) => {
      clear(box).appendChild(h('p', { class: 'muted small', text: full ? 'Conferindo de novo…' : 'Conferindo o que está instalado e conectado…' }));
      let list = [];
      try { list = await B.ai.status(); } catch (e) { clear(box).appendChild(h('p', { class: 'danger small', text: e.message })); return; }
      clear(box).appendChild(checkSummary(list)); for (const st of list) box.appendChild(card(st));
      if (full) { paintShell(); if (sysBox) sysBox.refresh(); }
    };
    paint(); paintShell();
    return wrap;
  }

  // Login da própria IA num terminal embutido: o navegador abre na página da empresa; código (se pedir) cola aqui.
  async function aiLoginModal(st, after) {
    if (window.__REMOTE) { toast('Conectar só no computador'); return; }
    const id = `ai-login-${st.id}`;
    const host = h('div', { class: 'ai-login-term' });
    modal((c, close) => {
      c.classList.add('xwide');
      c.append(h('h2', { text: `Entrar no ${st.name}` }),
        h('p', { class: 'small', text: st.loginHint || 'Siga as instruções abaixo. O navegador vai abrir na página da empresa.' }),
        h('p', { class: 'muted small', text: 'Sua senha é digitada só no site oficial, nunca na Bancada.' }),
        host,
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--primary', onclick: close }, 'Pronto, fechar')));
    }, { noEscape: true, onClose: async (replaced) => { await window.Terminals.close(id).catch(() => {}); if (!replaced && after) after(); } });
    try { await window.Terminals.open({ id, projectId: 'ai', name: `login ${st.id}`, cwd: null, startup: null, container: host }); window.Terminals.focus(id); }
    catch (e) { toast(e.message); }
  }

  // Pergunta da primeira abertura: resumo por IA do "onde parei" (padrão desligado; muda depois nos Ajustes)
  function aiSummaryAsk(cb, prefix = '') {
    return h('div', {},
      h('label', { class: 'field check' }, cb, h('span', { text: `${prefix}Resumo por IA do "onde parei" em cada projeto` })),
      h('p', { class: 'muted small', text: 'Para resumir, a Bancada manda trechos das suas conversas com a IA para a Anthropic (o Claude), pela sua própria conta. Vem desligado; dá para mudar nos Ajustes.' }));
  }

  // v0.9 nível: grava o nível escolhido (e atualiza dicas/balões na hora)
  async function saveSettings(patch) {
    await B.settings.set(patch); S.settings = await B.settings.get();
    if (window.HelpUI) window.HelpUI.apply(S.settings);
  }
  async function chooseLevel(level) { try { await saveSettings({ level }); } catch (e) { toast(e.message); } }

  // v0.9 nível: cartão único para quem já usava a Bancada antes do nível existir (a pessoa do Windows pode escolher iniciante)
  function levelAsk() {
    modal((c, close) => {
      c.classList.add('wide');
      c.append(h('h2', { text: 'A Bancada agora se adapta a você' }),
        h('p', { class: 'muted small', text: 'Como iniciante, cada botão ganha uma explicação curta. Dá para trocar quando quiser, em Ajustes.' }),
        h('div', { class: 'park-list' },
          h('button', { class: 'park-opt', onclick: async () => { await chooseLevel('iniciante'); close(); } },
            h('strong', { text: 'Sou iniciante' }), h('span', { class: 'muted small', text: 'Quero explicações em cada botão e dicas nas primeiras vezes.' })),
          h('button', { class: 'park-opt', onclick: async () => { await chooseLevel('intermediario'); close(); } },
            h('strong', { text: 'Sei usar agentes de programação' }), h('span', { class: 'muted small', text: 'A tela fica como está, sem explicações.' }))));
    }, { noEscape: true });
  }

  // Primeira abertura: iniciante (IAs + primeiro projeto) ou quem já usa agentes de programação (pastas + motor opcional)
  function welcome() {
    modal((c, close) => {
      c.classList.add('wide');
      c.append(h('h2', { text: 'Bem-vindo à Bancada' }),
        h('p', { class: 'muted small', text: 'Aqui você conversa com uma IA que programa por você, num terminal por projeto. Qual destas descreve você?' }),
        h('div', { class: 'park-list' },
          h('button', { class: 'park-opt', onclick: async () => { await chooseLevel('iniciante'); close(); starterAi(); } },
            h('strong', { text: 'Sou iniciante' }), h('span', { class: 'muted small', text: 'Instalo e conecto a IA para você e crio uma pasta "Meu primeiro projeto". Não precisa saber terminal. Cada botão vem com uma explicação.' })),
          h('button', { class: 'park-opt', onclick: async () => { await chooseLevel('intermediario'); close(); onboarding(); } },
            h('strong', { text: 'Sei usar agentes de programação' }), h('span', { class: 'muted small', text: 'Escolho as pastas dos meus projetos e, se quiser, uma pasta-motor (opcional).' })),
          // v0.9 github: quem já tem projeto no GitHub baixa e abre direto
          window.GitHubUI ? h('button', { class: 'park-opt', onclick: async () => { await chooseLevel(S.settings.level || 'iniciante'); close(); openGitHubProject(true); } },
            h('strong', { text: 'Tenho um projeto no GitHub' }), h('span', { class: 'muted small', text: 'Conecto sua conta do GitHub, baixo o projeto para este computador e abro aqui.' })) : null));
    });
  }

  // Passo 1 de quem está começando: instalar/conectar pelo menos uma IA
  // v1.0 cel (T10.3): um passo por vez (instalar → entrar → abrir a 1ª conversa), cada um com "O que é isso?"
  async function starterAi() {
    if (window.PrimeiraUI) {
      let list = []; try { list = await B.ai.status(); } catch {}
      modal((c, close) => {
        c.classList.add('wide');
        c.append(...window.PrimeiraUI.render({ UI: window.UI, list, aiSection: () => aiSection({ after: starterAi }), perm: window.UI.PERM_TEXT,
          onBack: () => { close(); welcome(); }, onRecheck: () => { close(); starterAi(); }, onOpen: async () => { close(); await starterProject(); } }));
      });
      return;
    }
    modal((c, close) => {
      c.classList.add('wide');
      const next = h('button', { class: 'aurora-btn aurora-btn--primary', onclick: async () => { close(); await starterProject(); } }, 'Continuar');
      c.append(h('h2', { text: '1 de 2 · Sua IA' }),
        h('p', { class: 'small', text: 'Escolha a IA que você assina: clique em Instalar e depois em Entrar na minha conta. Basta uma.' }),
        aiSection({ after: starterAi }),
        h('div', { class: 'row between' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: () => { close(); welcome(); } }, 'Voltar'), next));
    });
  }

  // Passo 2: cria "Meu primeiro projeto" e abre o terminal com a IA conectada
  async function starterProject() {
    let list = []; try { list = await B.ai.status(); } catch {}
    const ready = list.find(x => x.installed && x.connected) || list.find(x => x.installed);
    if (!ready) { toast('Instale pelo menos uma IA primeiro', 5000); return starterAi(); }
    const tok = { claude: 'bancada:claude', codex: 'bancada:codex', google: 'bancada:agy' }[ready.id];
    let p;
    try { p = await B.ai.firstProject(); } catch (e) { toast(e.message); return; }
    await B.settings.set({ onboarded: true }); S.settings = await B.settings.get();
    await Promise.all([loadProjects(), loadEngines(), refreshAiInstalled()]);
    const existing = await B.terminals.list(p.id).catch(() => []);
    if (!existing.some(t => t.startup === tok)) {
      const t = { id: newId(), project_id: p.id, name: ready.id === 'google' ? 'google' : ready.id, cwd: null, startup: tok, skip_perms: false };
      await B.terminals.save(t).catch(e => toast(e.message));
    }
    delete S.layout[p.id];
    go('project', p.id);
    const sumOn = h('input', { type: 'checkbox' });
    modal((c, close) => {
      c.append(h('h2', { text: 'Pronto!' }),
        h('p', { class: 'small', text: `A pasta "Meu primeiro projeto" está em Documentos › Bancada, e o ${ready.name} já está aberto nela.` }),
        h('p', { class: 'small amber-text', text: ready.id === 'claude'
          ? 'Na primeira vez ele pergunta, em inglês, se você confia na pasta. Aperte a seta ↓ para "Yes, I trust this folder" e depois Enter. (Só Enter direto fecha o Claude; se acontecer, aperte Enter de novo para reabrir.)'
          : 'Na primeira vez ele pergunta, em inglês, se você confia na pasta. A opção "Trust and continue" já vem marcada: é só apertar Enter.' }),
        h('p', { class: 'small', text: 'Depois, escreva no terminal o que você quer, em português, e aperte Enter. Por exemplo: "crie uma página com um relógio grande e me mostre como abrir".' }),
        h('p', { class: 'muted small', text: 'A bolinha na aba mostra o estado: roxa trabalhando, âmbar esperando você, verde terminou.' }),
        h('h3', { class: 'sec', text: 'Checagem' }), checkSummary(list),
        ...list.filter(x => x.installed).map(x => h('div', { class: 'check-ai' }, h('strong', { class: 'small', text: x.name }), ...((x.checkup && x.checkup.steps) || []).map(sp => checkLine(sp)))),
        h('p', { class: 'muted small', text: 'Para conferir de novo ou consertar: Ajustes → Assistentes de IA.' }),
        aiSummaryAsk(sumOn),
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--primary', onclick: async () => {
          try { await B.settings.set({ ai_summary: sumOn.checked }); S.settings = await B.settings.get(); } catch (e) { toast(e.message); }
          close();
        } }, 'Começar')));
    });
  }

  // 1.0.5: IA principal. Vale na hora (como o Nível): Nova conversa, 1º terminal do projeto, botão rápido da barra de abas,
  // "Novo terminal" e "Pedir tarefa" do celular abrem com ela. IA não instalada: a Bancada usa o automático até instalar.
  function mainAiField(st) {
    const has = (id) => !!S.aiInstalled[id];
    const opts = [['auto', 'Automático (Claude, senão a que estiver instalada)'], ['claude', 'Claude (Anthropic)'], ['codex', 'Codex (ChatGPT)'], ['google', 'Google (Antigravity)']];
    const note = h('p', { class: 'muted small' });
    const sync = (val) => {
      note.textContent = val !== 'auto' && !has(val) ? `O ${AI_LABEL[val]} ainda não está instalado: clique em Instalar acima. Até lá, a Bancada abre ${AI_LABEL[mainAi()]}.`
        : `Nova conversa, o primeiro terminal de cada projeto e o botão "+ ${AI_LABEL[mainAi()]}" da barra de abas abrem com ela. As outras IAs continuam no botão "+" (Novo terminal).`;
    };
    const sel = h('select', { class: 'aurora-input', 'aria-label': 'IA principal', 'data-help': 'Qual IA abre por padrão quando você começa uma conversa ou um terminal novo.', onchange: async (e) => {
      try { await B.settings.set({ ai_main: e.target.value }); S.settings = await B.settings.get(); } catch (err) { toast(err.message); return; }
      sync(e.target.value); if (S.view === 'project') renderTabs();
      toast(`IA principal: ${e.target.value === 'auto' ? 'automático' : AI_LABEL[e.target.value]}`);
    } }, opts.map(([v2, l]) => h('option', { value: v2, text: v2 !== 'auto' && !has(v2) ? `${l} — não instalada` : l, selected: (st.ai_main || 'auto') === v2 })));
    sync(st.ai_main || 'auto');
    return h('div', { class: 'main-ai' }, field('IA principal', sel), note);
  }

  async function settingsModal() {
    const st = await B.settings.get(); const ai = await B.summary.status();
    modal((c, close) => {
      c.classList.add('wide');
      const hotkey = h('input', { class: 'aurora-input', value: st.hotkey });
      const morning = h('input', { class: 'aurora-input', type: 'time', value: st.morning_time });
      // v0.9 atenção: resumo em lote 3×/dia (o da manhã é o campo "Resumo da manhã"; vazio = desligado) e limite da faixa "agentes demais"
      const sumExtra = (st.summary_extra || ['13:00', '17:30']).concat(['', '']).slice(0, 2).map(t => h('input', { class: 'aurora-input', type: 'time', value: t }));
      const agentsMax = h('select', { class: 'aurora-input' }, [3, 4, 5, 6, 8, 10, 15].map(n => h('option', { value: n, text: String(n), selected: (st.agents_max || 5) === n })));
      const limit = h('select', { class: 'aurora-input' }, [1, 2, 3, 4, 5].map(n => h('option', { value: n, text: String(n), selected: st.focus_limit === n })));
      const aiOn = h('input', { type: 'checkbox', checked: st.ai_summary });
      const skipDef = h('input', { type: 'checkbox', checked: !!st.claude_skip_default });
      const loginItem = h('input', { type: 'checkbox', checked: !!st.login_item });      // v1.0 perm (T3.6)
      const alertSound = h('input', { type: 'checkbox', checked: !!st.alert_sound });    // v1.0 perm (T3.5)
      const theme = h('select', { class: 'aurora-input' }, [['system', WIN ? 'Igual ao Windows' : `Igual ao ${HOST}`], ['light', 'Claro'], ['dark', 'Escuro']].map(([v2, l]) => h('option', { value: v2, text: l, selected: st.theme === v2 })));
      c.append(h('h2', { text: 'Ajustes' }),
        // v0.9: "Buscar atualizações" à vista, logo no topo
        window.UpdateUI && !window.__REMOTE ? window.UpdateUI.topBar() : null,
        h('h3', { class: 'sec', text: 'Assistentes de IA' }),
        h('p', { class: 'muted small', text: WIN ? 'Instale e conecte as IAs com um clique. Os terminais da Bancada acham cada uma sozinhos.' : `Instale e conecte as IAs com um clique. Os terminais da Bancada acham cada uma sozinhos, mesmo que o ${T.terminal} dê "command not found".` }),
        aiSection({ after: settingsModal }),
        window.__REMOTE ? null : mainAiField(st),   // 1.0.5
        // 1.1 IA local: servidor da rede (só no computador)
        window.LocalAIUI && window.LocalAIUI.available() ? h('h3', { class: 'sec', text: 'IA local (servidor)' }) : null,
        window.LocalAIUI && window.LocalAIUI.available() ? window.LocalAIUI.settingsSection({ onSaved: refreshLocalAi }) : null,
        // v0.9 github: Ajustes → Contas (GitHub conectado como X, Conectar, Trocar conta)
        window.GitHubUI && !window.__REMOTE ? h('h3', { class: 'sec', text: 'Contas' }) : null,
        window.GitHubUI && !window.__REMOTE ? window.GitHubUI.accountsSection({ after: settingsModal }) : null,
        // v0.9 github (fim)
        window.VoiceUI ? h('h3', { class: 'sec', text: 'Voz no terminal' }) : null,
        window.VoiceUI ? window.VoiceUI.settingsSection(checkLine) : null,
        window.CameraUI ? h('h3', { class: 'sec', text: 'Recorte de tela' }) : null,
        window.CameraUI ? window.CameraUI.settingsSection(checkLine) : null,
        // v1.0 win: Windows: Controle Inteligente de Aplicativos e guia do SmartScreen
        window.WinUI && window.WinUI.available() ? h('h3', { class: 'sec', text: 'Windows' }) : null,
        window.WinUI && window.WinUI.available() ? window.WinUI.settingsSection(checkLine) : null,
        window.UpdateUI && !window.__REMOTE ? h('h3', { class: 'sec', text: 'Atualização' }) : null,
        window.UpdateUI && !window.__REMOTE ? window.UpdateUI.settingsSection() : null,
        window.IconUI && !window.__REMOTE ? h('h3', { class: 'sec', text: 'Ícone da Bancada' }) : null,
        window.IconUI && !window.__REMOTE ? window.IconUI.settingsSection() : null,
        h('h3', { class: 'sec', text: 'Motores' }),
        h('p', { class: 'muted small', text: 'Opcional. O motor é uma pasta com instruções para a IA (CLAUDE.md, skills, comandos): o Claude de cada projeto abre dentro dela, focado no projeto. A Bancada confere a pasta toda vez que abre e quando ela muda.' }),
        enginesSection(async () => { await loadEngines(); if (S.view === 'project') { renderHead(); renderPanel(); } }),
        window.__REMOTE ? null : h('h3', { class: 'sec', text: 'Acesso remoto (celular / iPad)' }),
        window.__REMOTE ? null : remoteSection(),
        // v0.9 nível: trocar o nível e rever as dicas (vale na hora, sem esperar o Salvar)
        h('h3', { class: 'sec', text: 'Nível' }),
        h('p', { class: 'muted small', text: 'Iniciante: cada botão tem uma explicação (passe o mouse, toque ou use o Tab) e aparecem dicas nas primeiras vezes. Intermediário: a tela enxuta, sem explicações.' }),
        h('div', { class: 'row wrap' },
          h('select', { class: 'aurora-input', 'aria-label': 'Nível', 'data-help': 'nivel-trocar', onchange: async (e) => { await chooseLevel(e.target.value); toast(e.target.value === 'iniciante' ? 'Nível iniciante: as explicações aparecem nos botões' : 'Nível intermediário: tela enxuta'); } },
            [['iniciante', 'Sou iniciante'], ['intermediario', 'Sei usar agentes de programação']].map(([v2, l]) => h('option', { value: v2, text: l, selected: (st.level || 'intermediario') === v2 }))),
          h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'dicas-de-novo', onclick: async () => { try { await saveSettings({ seen_tips: [], tips_off: false }); toast('Pronto: as dicas voltam a aparecer'); } catch (e) { toast(e.message); } } }, 'Mostrar as dicas de novo'),
          h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'glossario-abrir', onclick: () => window.Glossario && window.Glossario.openPage() }, 'Glossário')),   // v1.0 diff
        // v0.9 nível (fim)
        h('h3', { class: 'sec', text: 'Geral' }),
        h('div', { class: 'grid2' }, field('Atalho de anotar', hotkey), field('Resumo da manhã', morning), field('Projetos em foco (máximo)', limit), field('Tema', theme),
          field('Resumo da tarde (vazio = desligado)', sumExtra[0]), field('Resumo do fim do dia (vazio = desligado)', sumExtra[1]), field('Avisar quando houver mais agentes que isto trabalhando juntos', agentsMax)),
        window.__REMOTE ? null : h('label', { class: 'field check', 'data-help': 'Abre a Bancada sozinha quando você liga o computador, já escondida na bandeja. Desligado por padrão.' }, loginItem, h('span', { text: 'Abrir a Bancada quando eu ligar o computador' })),
        window.__REMOTE ? null : h('label', { class: 'field check', 'data-help': 'Quando a IA fica parada esperando você por mais de 2 minutos, o aviso se repete. Marque para ele tocar um som.' }, alertSound, h('span', { text: 'Repetir o aviso de "esperando você" com som' })),
        isBeginner() ? null : h('label', { class: 'field check' }, skipDef, h('span', { text: 'Terminal "claude" novo abre sem permissões (--dangerously-skip-permissions) por padrão. Os dois botões na barra de abas continuam valendo.' })),
        h('label', { class: 'field check' }, aiOn, h('span', { text: `Resumo por IA do "onde parei" (Haiku pela sua assinatura). Hoje: ${ai.calls_today}/${ai.cap}${ai.claude ? '' : ' (claude não encontrado)'}${ai.last_error ? ` · último erro: ${ai.last_error}` : ''}` })),
        st.promptpad_available ? h('button', { 'data-help': 'importar-notas', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => { const r = await B.app.importPromptPad(); toast(`PromptPad: ${r.items} itens importados, ${r.skipped} já estavam aqui`); } }, 'Importar notas do PromptPad') : null,
        B.diag ? h('h3', { class: 'sec', text: 'Problemas' }) : null,
        B.diag ? h('div', { class: 'row wrap' }, h('button', { 'data-help': 'relatar-problema', class: 'aurora-btn aurora-btn--glass sm', onclick: () => reportModal() }, 'Relatar problema'),
          h('span', { class: 'muted small', text: 'Copia um relatório curto (versões, Checagem e registro de erros) para você colar numa mensagem. Sem terminal, conversa ou senha.' })) : null,
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar'),
          h('button', { class: 'aurora-btn aurora-btn--primary', onclick: async () => {
            try { await B.settings.set(window.__REMOTE ? { theme: theme.value } : { login_item: loginItem.checked, alert_sound: alertSound.checked, hotkey: hotkey.value.trim(), morning_time: morning.value, summary_extra: sumExtra.map(i => i.value).filter(Boolean), agents_max: Number(agentsMax.value), focus_limit: Number(limit.value), ai_summary: aiOn.checked, theme: theme.value, claude_skip_default: skipDef.checked }); }
            catch (e) { toast(e.message); return; }
            S.settings = await B.settings.get(); applyTheme(S.settings.theme); close(); renderSide();
          } }, 'Salvar')));
    }, { onClose: () => { if (window.VoiceUI && window.VoiceUI.closeSettings) window.VoiceUI.closeSettings(); } });   // solta o ouvinte de progresso da voz
  }

  // ---------------- relatar problema (v0.8) ----------------
  // monta o diagnóstico no processo principal (redigido), copia para a área de transferência e mostra a prévia
  let reporting = false;
  async function reportModal() {
    if (!B.diag || reporting) return;
    reporting = true;
    let pre = null, status = null;
    modal((c, close) => {
      c.classList.add('wide');
      status = h('p', { class: 'muted small', text: 'Montando o relatório (confere as IAs, leva alguns segundos)…' });
      pre = h('pre', { class: 'fp-pre diag-pre' });
      c.append(h('h2', { text: 'Relatar problema' }), status, pre,
        h('p', { class: 'muted small', text: 'Vai só o que está acima: versões, Checagem das IAs, respostas dos cartões e o registro de erros da Bancada. Nada de terminal, conversa, conta ou senha.' }),
        h('div', { class: 'row end' },
          h('button', { class: 'aurora-btn aurora-btn--glass sm', onclick: () => fill() }, 'Copiar de novo'),
          h('button', { class: 'aurora-btn aurora-btn--primary', onclick: close }, 'Fechar')));
    }, { onClose: () => { reporting = false; } });
    async function fill() {
      try {
        const r = await B.diag.report();
        if (pre) pre.textContent = r.text;
        if (status) status.textContent = 'Copiado para a área de transferência. Cole numa mensagem para quem te passou a Bancada.';
      } catch (e) { if (status) status.textContent = 'Não deu para montar o relatório: ' + e.message; }
    }
    fill();
  }

  // ---------------- medidor de limite (v0.8) ----------------
  // "Limite 5 h: 62% · semana: 41%" por conta, pela barra de status do Claude. Âmbar a partir de 80%, nunca vermelho.
  // Sem dado (ainda sem resposta do Claude, plano sem limite, janela que já virou) → some.
  const hhmm = (s) => { const d = new Date(s * 1000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  function backAt(s) {
    if (!s) return '';
    const d = new Date(s * 1000); const now = new Date();
    if (d.toDateString() === now.toDateString()) return `volta às ${hhmm(s)}`;
    return `volta ${d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')} às ${hhmm(s)}`;
  }
  function limitsLine(a, many, i, who) {
    const parts = []; const tips = []; let warn = false;
    for (const [k, label, tipLabel] of [['five_hour', '5 h', 'Janela de 5 h'], ['seven_day', 'semana', 'Semana']]) {
      const w = a[k]; if (!w) continue;
      const hot = w.pct >= 80; warn = warn || hot;
      parts.push(`${label}: ${w.pct}%${hot && w.resets_at ? ` (${backAt(w.resets_at)})` : ''}`);
      if (w.resets_at) tips.push(`${tipLabel}: ${w.pct}% · ${backAt(w.resets_at)}`);
    }
    if (!parts.length) return null;
    return h('div', { class: `limits-row${warn ? ' warn' : ''}`, title: tips.join('\n') || null }, `${who ? who + ' · ' : ''}${many ? `Conta ${i + 1} · ` : ''}Limite ${parts.join(' · ')}`);
  }
  // v0.9 codex: o limite do plano do Codex fica numa linha própria, separada do Claude (âmbar a partir de 80%, nunca vermelho)
  let lastLimits = { accounts: [] }; let codexLimits = null;
  function renderCodex(st) { codexLimits = st && st.limits ? st.limits : null; renderLimits(); }
  function renderLimits(st) {
    if (st) lastLimits = st;
    const list = (lastLimits && Array.isArray(lastLimits.accounts)) ? lastLimits.accounts : [];
    for (const sel of ['#limits', '#m-limits']) {
      const el = $(sel); if (!el) continue;
      clear(el); el.setAttribute('data-help', 'termo:limite');   // v1.0 diff
      const rows = list.map((a, i) => limitsLine(a, list.length > 1, i)).filter(Boolean);
      const cx = codexLimits ? limitsLine(codexLimits, false, 0, 'Codex') : null;   // v0.9 codex
      if (cx) rows.push(cx);
      for (const r of (sel === '#m-limits' ? rows.slice(0, 1) : rows)) el.appendChild(r);
      el.classList.toggle('hidden', !rows.length);
    }
  }

  // ---------------- cartões de retorno (v0.8) ----------------
  // um cartão pequeno no canto: não bloqueia nada; a resposta fica só neste computador
  const FB = {
    week: { title: 'Como foi a semana com a Bancada?', options: [['boa', 'Boa'], ['mais ou menos', 'Mais ou menos'], ['ruim', 'Ruim']] },
    crash: { title: 'Travou alguma coisa?', sub: 'A Bancada registrou um erro há pouco.', options: [['travou', 'Sim, travou'], ['não percebi nada', 'Não percebi nada']] },
    // quem veio da 0.7 com o resumo ligado (padrão antigo): pergunta uma vez; até responder, continua como estava
    summary: { title: 'O resumo por IA continua ligado. Manter?', sub: 'Para resumir o "onde parei", a Bancada manda trechos das suas conversas (Claude e Codex) para a Anthropic, pela sua própria conta. Dá para mudar depois nos Ajustes.',
      options: [['manter', 'Manter ligado'], ['desligar', 'Desligar']], noNote: true, thanks: (a) => (a === 'manter' ? 'Resumo por IA mantido.' : 'Resumo por IA desligado.') },
  };
  function feedbackCard(card) {
    const old = document.getElementById('fb-card'); if (old) old.remove();
    if (!card || !FB[card.kind]) return;
    const cfg = FB[card.kind];
    const note = h('textarea', { class: 'aurora-input', rows: 2, maxlength: 1000, placeholder: 'Quer contar algo? (opcional)' });
    const send = async (answer) => { try { await B.feedback.answer(card.kind, answer, cfg.noNote ? '' : note.value); el.remove(); toast(cfg.thanks ? cfg.thanks(answer) : 'Obrigado! Fica guardado só neste ' + HOST + '.'); if (cfg.thanks) S.settings = await B.settings.get(); } catch (e) { toast(e.message); } };
    const el = h('div', { id: 'fb-card', class: 'fb-card', role: 'dialog' },
      h('strong', { text: cfg.title }), cfg.sub ? h('p', { class: 'muted small', text: cfg.sub }) : null,
      h('div', { class: 'row wrap' }, cfg.options.map(([v2, l]) => h('button', { class: 'aurora-btn aurora-btn--glass sm', onclick: () => send(v2) }, l))),
      cfg.noNote ? null : note,
      h('div', { class: 'row between' },
        card.kind === 'crash' && B.diag ? h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: () => reportModal() }, 'Relatar problema') : h('span'),
        h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: async () => { el.remove(); try { await B.feedback.dismiss(card.kind); } catch {} } }, 'Agora não')));
    document.body.appendChild(el);
  }

  // ---------------- primeira abertura (D15 + motor) ----------------
  async function onboarding() {
    const found = await B.projects.discover();
    const sugg = await B.engines.suggest().catch(() => []);
    modal((c, close) => {
      const picked = new Map();
      const list = h('div', { class: 'onb-list' });
      const counter = h('span', { class: 'muted' });
      const refresh = () => { const f = [...picked.values()].filter(x => x === 'focus').length; counter.textContent = `${picked.size} escolhido(s) · ${f}/3 em foco`; };
      for (const d of found.filter(x => !x.registered)) {
        const row = h('div', { class: 'onb-row' });
        const cb = h('input', { type: 'checkbox' });
        const star = h('button', { 'data-help': 'onboarding-foco', class: 'mini', title: 'Em foco (até 3)' }, '☆');
        cb.addEventListener('change', () => { if (cb.checked) picked.set(d.path, 'shelf'); else { picked.delete(d.path); star.textContent = '☆'; } refresh(); });
        star.addEventListener('click', () => {
          const cur = picked.get(d.path);
          if (cur === 'focus') { picked.set(d.path, 'shelf'); star.textContent = '☆'; }
          else {
            if ([...picked.values()].filter(x => x === 'focus').length >= 3) { toast('Até 3 em foco'); return; }
            cb.checked = true; picked.set(d.path, 'focus'); star.textContent = '★';
          }
          refresh();
        });
        row.append(cb, h('span', { class: 'onb-name', text: d.name }), h('span', { class: 'chip', text: d.category }), h('span', { class: 'when', text: ago(d.mtime) }), star);
        list.appendChild(row);
      }
      refresh();
      // motor (opcional): padrão "Nenhum"; as pastas com .claude/ ou CLAUDE.md aparecem como sugestão, sem pré-marcar
      const engSel = h('select', { class: 'aurora-input' },
        h('option', { value: '', text: 'Nenhum (cada terminal abre na pasta do projeto)', selected: true }),
        sugg.map(s => h('option', { value: s.path, text: `${s.name} — ${s.path.replace(/^\/Users\/[^/]+/, '~')}` })),
        h('option', { value: '__pick', text: 'Outra pasta…' }));
      engSel.addEventListener('change', async () => {
        if (engSel.value !== '__pick') return;
        const d = await B.app.pickFolder();
        if (d) { engSel.insertBefore(h('option', { value: d, text: d.replace(/^\/Users\/[^/]+/, '~') }), engSel.firstChild); engSel.value = d; } else engSel.value = '';
      });
      // PromptPad: só aparece (e só vem marcado) se as notas dele existem neste computador
      const ppOn = !!(S.settings && S.settings.promptpad_available);
      const st_pp = h('input', { type: 'checkbox', checked: ppOn });
      const sumOn = h('input', { type: 'checkbox' });
      const ok = async () => {
        if (engSel.value && engSel.value !== '__pick') { try { await B.engines.add({ path: engSel.value }); } catch (e) { toast(e.message); } }
        for (const d of found) {
          if (!picked.has(d.path)) continue;
          try { await B.projects.create({ name: d.name, kind: d.kind, paths: [d.path], status: picked.get(d.path) }); } catch (e) { toast(`${d.name}: ${e.message}`); }
        }
        if (ppOn && st_pp.checked) { try { const r = await B.app.importPromptPad(); toast(`PromptPad: ${r.items} itens importados`); } catch (e) { toast(e.message); } }
        await B.settings.set({ onboarded: true, ai_summary: sumOn.checked });
        S.settings = await B.settings.get();
        close(); await Promise.all([loadProjects(), loadEngines()]);
        const f = focusProjects()[0]; go(f ? 'project' : 'today', f && f.id);
      };
      c.classList.add('wide');
      c.append(h('h2', { text: 'Bem-vindo à Bancada' }),
        h('div', { class: 'field' }, h('span', { text: '1. Projetos: marque os que entram e dê ★ em até 3 que estão em foco agora' })),
        found.some(x => !x.registered) ? list : h('p', { class: 'muted small', text: 'Não achei pastas de projeto com git. Sem problema: depois é só usar "+ Projeto" na barra da esquerda.' }),
        field('2. Pasta-motor (opcional): uma pasta com instruções para a IA (CLAUDE.md, skills) onde o Claude de cada projeto abre', engSel),
        h('p', { class: 'muted small', text: 'Se não sabe o que é, deixe "Nenhum". Dá para mudar depois nos Ajustes.' }),
        aiSummaryAsk(sumOn, '3. '),
        ppOn ? h('label', { class: 'field check' }, st_pp, h('span', { text: 'Trazer as notas do PromptPad' })) : null,
        h('p', { class: 'muted small', text: 'As IAs (Claude, Codex, Google) se instalam e conectam em Ajustes → Assistentes de IA.' }),
        h('div', { class: 'row between' }, counter, h('button', { class: 'aurora-btn aurora-btn--primary', onclick: ok }, 'Começar')));
    });
  }

  window.App = { onTerminalsChanged: () => { renderTabs(); renderSide(); } };
  boot().catch(e => { console.error(e); toast('Erro ao abrir: ' + e.message, 8000); });
})();
