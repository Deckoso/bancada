// GitHub sem confusão (v0.9, E11): quadro "Nuvem" na tela do projeto, Ajustes → Contas e "Abrir projeto do GitHub".
// Quem está começando nunca precisa saber o que é commit, push, clone ou token: aqui tudo é nuvem, versão, mandar e trazer.
// Quem faz o trabalho é o processo principal (app/main/github.js); esta tela só mostra e pede com clique.
// No celular só aparece o estado (sem botões): git e rede são ações do computador.
'use strict';
(function () {
  const { h, clear, toast, modal, T } = window.UI;
  const B = window.bancada;
  const REMOTE = !!window.__REMOTE;
  const clean = (e) => String((e && e.message) || e).replace(/^\[[A-Z_]+\]\s*/, '');

  // Explicações de uma frase (T11.6). Vão em data-help nos botões; o iniciante também as vê escritas no quadro.
  const HELP = {
    nuvem: 'A nuvem é uma cópia do seu projeto guardada no GitHub, um site que guarda código. Se o computador quebrar, nada se perde.',
    privado: 'Privado quer dizer que só você enxerga o projeto; público é visível para qualquer pessoa na internet.',
    versao: 'Uma versão é um ponto marcado no tempo, como salvar o jogo: dá para voltar a ele se algo der errado.',
    guardar: 'Guarda uma versão do que mudou, só neste computador. Ainda não vai para a nuvem.',
    mandar: 'Manda para a nuvem as versões que você guardou aqui. Nada é apagado nem sobrescrito.',
    trazer: 'Traz para este computador o que está novo na nuvem, só se não houver risco de bagunçar nada.',
    criar: 'Cria o projeto no GitHub como uma cópia privada, só sua, e já manda o que você tem aqui.',
    conta: 'A conta é o seu login do GitHub. A Bancada nunca vê a sua senha: você digita só no site oficial do GitHub.',
    conferir: 'Olha no GitHub se tem novidade. Só consulta, não muda nada.',
    ia: 'Cola no terminal da IA deste projeto um texto explicando a situação. Você confere e aperta Enter.',
  };
  const isBeginner = (level) => /inic|begin|novi/i.test(String(level || ''));
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const DOT = { 'tudo-guardado': 'ok', mudancas: 'warn', 'para-mandar': 'warn', novidade: 'warn', 'sem-nuvem': 'idle', 'sem-git': 'idle', divergiu: 'bad', conflito: 'bad', destacado: 'bad', pausado: 'bad', erro: 'bad' };

  // ---------- estado de cada projeto (cache só para pintar rápido; a verdade vem do processo principal) ----------
  const cache = new Map();         // projectId → último estado
  const fetchedAt = new Map();     // projectId → quando pediu olhar a nuvem pela última vez
  const POLL_MS = 2 * 60 * 1000;   // a cada 2 min, só com a janela visível
  let cur = null;                  // quadro à vista: { pid, el, refresh }
  let poll = null;                 // um só; para sozinho quando não há quadro à vista
  let lastFocus = 0;

  function arm() {
    if (poll) return;
    poll = setInterval(() => {
      if (!cur || !cur.el.isConnected) { clearInterval(poll); poll = null; return; }   // sem quadro à vista: o timer acaba
      if (document.visibilityState === 'visible') cur.refresh({ fetch: true });
    }, POLL_MS);
  }
  window.addEventListener('focus', () => {
    if (!cur || !cur.el.isConnected || Date.now() - lastFocus < 5000) return;
    lastFocus = Date.now(); cur.refresh({ fetch: true });
  });

  // ---------- quadro "Nuvem" ----------
  // ctx: { level(), paste(text) → Promise<bool>, afterChange(), openProject(project) }
  function cloudCard(p, ctx) {
    const body = h('div', { class: 'card-body cloud' });
    const extras = [];
    if (!REMOTE) extras.push(h('button', { class: 'mini', 'data-help': HELP.conferir, title: 'Conferir a nuvem agora', onclick: () => refresh({ fetch: true, force: true, manual: true }) }, '↻'));
    let state = cache.get(p.id) || null; let note = null; let acting = false; let accounts = null;
    const self = { pid: p.id, el: body, refresh: (o) => refresh(o) };

    async function refresh({ fetch = false, force = false, manual = false } = {}) {
      if (acting) return;
      const now = Date.now();
      const doFetch = !REMOTE && fetch && (force || now - (fetchedAt.get(p.id) || 0) > 55000);
      if (doFetch) fetchedAt.set(p.id, now);
      try {
        const s = await B.github.estado(p.id, doFetch ? { fetch: true, force } : {});
        if (s && s.ok) { state = s; cache.set(p.id, s); if (manual && s.offline) note = { text: 'Sem internet agora: mostrei o que sei até aqui.' }; }
        else if (s) note = { text: s.message || 'Não consegui ler o estado.', bad: true };
      } catch (e) { note = { text: clean(e), bad: true }; }
      if (!REMOTE && state && state.remote && state.remote.isGithub) accounts = await B.github.contas().catch(() => accounts);
      paint();
    }

    function result(r) {
      if (r && r.estado) { state = r.estado; cache.set(p.id, r.estado); }
      if (!r) return;
      if (r.ok) note = r.message ? { text: r.message, ok: true } : null;
      else note = { text: r.message || 'Não deu certo.', bad: true, ajuda: r.ajuda || null };
    }
    async function act(fn) {
      if (acting) return; acting = true; note = null; paint();
      try { result(await fn()); } catch (e) { note = { text: clean(e), bad: true }; }
      acting = false; paint();
      if (ctx.afterChange) ctx.afterChange();
    }
    async function askAi(text) {
      const ok = await ctx.paste(text);
      if (ok) toast('Texto colado no terminal da IA. Leia e aperte Enter quando quiser.', 5000);
    }

    // conectar antes de criar/abrir: leva ao passo a passo se faltar
    async function connected() {
      const c = await B.github.contas().catch(() => null);
      if (c && c.installed && c.logged) return true;
      contasModal({ after: () => refresh({}) });
      return false;
    }

    function guardarModal() {
      modal((c, close) => {
        const msg = h('textarea', { class: 'aurora-input', rows: 2, autofocus: true }); msg.value = state.mensagemSugerida || '';
        const files = (state.files || []).map(f => f.path);
        c.append(h('h2', { text: 'Guardar versão' }),
          h('p', { class: 'small', text: HELP.versao }),
          h('label', { class: 'field' }, h('span', { text: 'Uma frase dizendo o que mudou (você pode editar)' }), msg),
          h('p', { class: 'muted small', text: `Vai guardar ${plural(state.changed, 'mudança', 'mudanças')}${files.length ? `: ${files.slice(0, 4).join(', ')}${state.changed > 4 ? '…' : ''}` : ''}.` }),
          h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar'),
            h('button', { class: 'aurora-btn aurora-btn--primary', 'data-help': HELP.guardar, onclick: () => { const t = msg.value; close(); doGuardar(t, false); } }, 'Guardar versão')));
      });
    }
    function doGuardar(text, ignorar) {
      act(async () => {
        const r = await B.github.guardar(p.id, text, ignorar ? { ignorarSegredos: true } : undefined);
        if (!r.ok && r.code === 'SEGREDO' && confirm(`${r.message}\n\nGuardar mesmo assim?`)) return B.github.guardar(p.id, text, { ignorarSegredos: true });
        return r;
      });
    }

    function criarModal() {
      modal((c, close) => {
        const base = String((p.paths || [])[0] || p.name).split(/[\\/]/).filter(Boolean).pop() || 'meu-projeto';
        const name = h('input', { class: 'aurora-input', autofocus: true, value: base.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100) || 'meu-projeto' });
        const pub = h('input', { type: 'checkbox' });
        const sure = h('input', { type: 'checkbox' });
        const warn = h('div', { class: 'hidden' },
          h('p', { class: 'small danger', text: 'Atenção: qualquer pessoa na internet poderá ver todo o conteúdo deste projeto, inclusive o que já foi guardado antes.' }),
          h('label', { class: 'field check' }, sure, h('span', { text: 'Entendi e quero um repositório público' })));
        const ok = h('button', { class: 'aurora-btn aurora-btn--primary', 'data-help': HELP.criar, onclick: () => {
          if (pub.checked && !sure.checked) { toast('Marque que você entendeu para criar um repositório público.'); return; }
          const o = { nome: name.value.trim(), publico: pub.checked, confirmaPublico: pub.checked && sure.checked };
          close();
          act(async () => {
            const r = await B.github.criar(p.id, o);
            if (!r.ok && r.code === 'SEGREDO' && confirm(`${r.message}\n\nContinuar mesmo assim?`)) return B.github.criar(p.id, { ...o, ignorarSegredos: true });
            return r;
          });
        } }, 'Criar nuvem');
        pub.addEventListener('change', () => { warn.classList.toggle('hidden', !pub.checked); });
        c.append(h('h2', { text: 'Criar a nuvem deste projeto' }),
          h('p', { class: 'small', text: HELP.nuvem }),
          h('label', { class: 'field' }, h('span', { text: 'Nome no GitHub (sem espaço nem acento)' }), name),
          h('p', { class: 'small', text: `Vai ser privado. ${HELP.privado}` }),
          h('label', { class: 'field check' }, pub, h('span', { text: 'Prefiro público (qualquer pessoa vê)' })), warn,
          h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar'), ok));
      });
    }

    const btn = (label, help, fn, primary) => h('button', { class: `aurora-btn ${primary ? 'aurora-btn--primary' : 'aurora-btn--glass'} sm`, 'data-help': help, disabled: acting || null, onclick: fn }, label);

    function accountLine() {
      if (REMOTE || !accounts || !accounts.installed) return null;
      if (!accounts.logged) return h('div', { class: 'small muted' }, 'Sem conta do GitHub conectada. ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); contasModal({ after: () => refresh({}) }); } }, 'Conectar'));
      const owner = state && state.remote && state.remote.owner;
      const mine = accounts.accounts.filter(a => a.ok);
      const other = owner && owner.toLowerCase() !== String(accounts.active || '').toLowerCase() ? mine.find(a => a.login.toLowerCase() === owner.toLowerCase()) : null;
      const kids = [h('span', { class: 'muted', text: `Conta do GitHub neste computador: ` }), h('strong', { text: accounts.active || '?' })];
      if (other) kids.push(h('span', { class: 'amber-text', text: ` · este projeto é de ${other.login}. ` }), h('a', { href: '#', 'data-help': HELP.conta, onclick: async (e) => { e.preventDefault(); const r = await B.github.trocarConta(other.login).catch(er => ({ ok: false, message: clean(er) })); if (!r.ok) toast(r.message); accounts = await B.github.contas(true).catch(() => accounts); paint(); } }, `Usar a conta ${other.login}`));
      else if (mine.length > 1) kids.push(h('span', { class: 'muted', text: ' · ' }), h('a', { href: '#', onclick: (e) => { e.preventDefault(); contasModal({ after: () => refresh({}) }); } }, 'Trocar'));
      return h('div', { class: 'small' }, ...kids);
    }

    function paint() {
      clear(body);
      if (!state) { body.append(h('span', { class: 'muted', text: 'Conferindo a nuvem…' })); return; }
      const s = state; const begin = isBeginner(ctx.level && ctx.level());
      body.append(h('div', { class: 'cloud-head' }, h('span', { class: `cloud-dot ${DOT[s.kind] || 'idle'}` }), h('strong', { text: s.label }),
        !begin && s.branch ? h('span', { class: 'chip', title: 'ramo atual', text: s.branch + (s.hash ? ` · ${s.hash}` : '') }) : null,
        !begin && s.remote && s.remote.slug ? h('span', { class: 'chip', title: 'repositório no GitHub', text: s.remote.slug }) : null,
        s.offline ? h('span', { class: 'chip warn', text: 'sem internet' }) : null));
      body.append(h('p', { class: 'small muted cloud-detail', text: s.detail }));
      if (begin && (s.kind === 'sem-nuvem' || s.kind === 'sem-git')) body.append(h('p', { class: 'small', text: HELP.nuvem }));
      if (begin && s.kind === 'mudancas') body.append(h('p', { class: 'small', text: HELP.versao }));
      if (!REMOTE) {
        const row = h('div', { class: 'row wrap' });
        if (s.canGuardar) row.append(btn('Guardar versão', HELP.guardar, () => guardarModal(), s.kind === 'mudancas'));
        if (s.canMandar) row.append(btn('Mandar para a nuvem', HELP.mandar, () => act(() => B.github.mandar(p.id)), s.kind === 'para-mandar'));
        if (s.canTrazer) row.append(btn('Trazer novidades', HELP.trazer, () => act(() => B.github.trazer(p.id)), s.kind === 'novidade'));
        if (s.canCriar) row.append(btn('Criar nuvem privada', HELP.criar, async () => { if (await connected()) criarModal(); }, true));
        if (['divergiu', 'conflito', 'destacado'].includes(s.kind)) row.append(btn('Pedir ajuda à IA', HELP.ia, () => askAi(helpText(s)), true));
        if (row.childNodes.length) body.append(row);
      }
      if (s.canMandar && !begin) body.append(h('p', { class: 'small muted', text: 'Nunca mando à força nem sem você clicar.' }));
      if (note) {
        body.append(h('p', { class: `small ${note.bad ? 'danger' : note.ok ? 'ok-text' : 'muted'}`, text: note.text }));
        if (note.ajuda && !REMOTE) body.append(btn('Pedir ajuda à IA', HELP.ia, () => askAi(note.ajuda)));
      }
      const al = accountLine(); if (al) body.append(al);
    }

    paint();
    cur = self; arm();
    refresh({}).then(() => refresh({ fetch: true }));
    return { extras, body };
  }

  // texto de ajuda quando a situação não tem botão seguro (a pessoa cola no terminal da IA e confere antes do Enter)
  function helpText(s) {
    const what = s.kind === 'divergiu' ? 'a nuvem do GitHub e a minha pasta ganharam versões diferentes ao mesmo tempo e preciso juntar sem perder nada.'
      : s.kind === 'conflito' ? 'há um conflito de versões nesta pasta.' : 'a pasta está numa versão antiga (HEAD solto).';
    return `Estou usando o GitHub pela Bancada e não sei o que fazer: ${what}\nPode me explicar em português simples o que aconteceu e qual é o caminho mais seguro? Antes de mexer em qualquer coisa, me mostre o que pretende fazer. Não apague nada e não use --force.`;
  }

  // ---------- Ajustes → Contas ----------
  // Passo a passo: instalar o gh (se faltar) → conectar (código + navegador) → contas e troca.
  function accountsSection({ after } = {}) {
    const box = h('div', { class: 'gh-accounts' });
    let busy = false;

    const paint = async (force) => {
      clear(box).append(h('p', { class: 'muted small', text: 'Conferindo o GitHub neste computador…' }));
      let c; try { c = await B.github.contas(force === true); } catch (e) { clear(box).append(h('p', { class: 'danger small', text: clean(e) })); return; }
      clear(box);
      box.append(h('p', { class: 'small', text: `${HELP.nuvem} ${HELP.conta}` }));
      if (REMOTE) { box.append(h('p', { class: 'muted small', text: 'Conectar ao GitHub só no computador.' })); return; }
      if (!c.installed) {
        const log = h('pre', { class: 'ai-log hidden' });
        box.append(h('p', { class: 'small amber-text', text: '1 de 2 · Falta o programa oficial do GitHub (GitHub CLI). A Bancada instala para você, sem senha de administrador.' }),
          h('div', { class: 'row wrap' }, h('button', { 'data-help': 'github-instalar', class: 'aurora-btn aurora-btn--primary sm', onclick: async () => {
            if (busy) return; busy = true; log.classList.remove('hidden'); log.textContent = '';
            const off = B.github.onLog((m) => { if (m.kind !== 'install') return; log.textContent = (log.textContent + m.text).slice(-60000); log.scrollTop = log.scrollHeight; });
            try { const r = await B.github.instalar(); toast(r.ok ? 'GitHub CLI instalado' : (r.message || 'Não consegui instalar'), 6000); } catch (e) { toast(clean(e), 6000); }
            off(); busy = false; paint(true);
          } }, 'Instalar')), log);
        return;
      }
      if (!c.logged) {
        box.append(h('p', { class: 'small', text: '2 de 2 · Conectar a sua conta. Vai abrir um terminal aqui: o navegador abre no github.com, você copia o código que aparece, cola na página do GitHub e confirma.' }),
          h('div', { class: 'row wrap' }, h('button', { 'data-help': 'github-conectar', class: 'aurora-btn aurora-btn--primary sm', onclick: () => loginModal({ after: () => { paint(true); if (after) after(); } }) }, 'Conectar ao GitHub')));
        return;
      }
      for (const a of c.accounts) {
        box.append(h('div', { class: 'row wrap gh-acct' },
          h('span', { class: `cloud-dot ${a.ok ? (a.active ? 'ok' : 'idle') : 'bad'}` }), h('strong', { text: a.login }),
          h('span', { class: 'muted small', text: a.active ? 'conta em uso' : a.ok ? 'conectada' : 'precisa entrar de novo' }),
          a.ok && !a.active ? h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': HELP.conta, onclick: async () => {
            const r = await B.github.trocarConta(a.login).catch(e => ({ ok: false, message: clean(e) }));
            toast(r.ok ? `Agora usando ${a.login}` : r.message); paint(true); if (after && r.ok) after();
          } }, 'Usar esta') : null));
      }
      box.append(h('div', { class: 'row wrap' },
        h('button', { class: 'aurora-btn aurora-btn--text sm', title: 'Entrar com outra conta do GitHub (por exemplo, a da empresa)', onclick: () => loginModal({ after: () => { paint(true); if (after) after(); } }) }, 'Adicionar outra conta'),
        h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: () => paint(true) }, 'Testar')));
    };
    paint();
    return box;
  }

  // Login oficial do gh num terminal embutido: o código aparece aqui, o navegador abre no github.com.
  async function loginModal({ after } = {}) {
    if (REMOTE) { toast('Conectar só no computador'); return; }
    const id = 'ai-login-github';
    const host = h('div', { class: 'ai-login-term' });
    modal((c, close) => {
      c.classList.add('xwide');
      c.append(h('h2', { text: 'Conectar ao GitHub' }),
        h('p', { class: 'small', text: `O navegador vai abrir no github.com. Aperte Enter aqui quando o terminal pedir, copie o código de 8 caracteres que aparece, cole na página do GitHub (${T.paste}) e confirme. Quando aparecer "Logged in", clique em Pronto.` }),
        h('p', { class: 'muted small', text: 'Sua senha é digitada só no site oficial do GitHub, nunca na Bancada.' }),
        host,
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--primary', onclick: close }, 'Pronto, fechar')));
    }, { noEscape: true, onClose: async (replaced) => {
      await window.Terminals.close(id).catch(() => {});
      if (replaced) return;
      await B.github.finishLogin().catch((e) => toast(clean(e)));   // liga o git ao gh (só se o login deu certo)
      if (after) after();
    } });
    try { await window.Terminals.open({ id, projectId: 'ai', name: 'login github', cwd: null, startup: null, container: host }); window.Terminals.focus(id); }
    catch (e) { toast(clean(e)); }
  }

  function contasModal({ after } = {}) {
    modal((c, close) => {
      c.classList.add('wide');
      c.append(h('h2', { text: 'Conta do GitHub' }), accountsSection({ after }), h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--primary', onclick: close }, 'Fechar')));
    });
  }

  // ---------- Abrir projeto do GitHub ----------
  // ctx: { onOpened(project) }
  async function openFromGitHub(ctx = {}) {
    if (REMOTE) { toast('Abrir do GitHub só no computador'); return; }
    const list = h('div', { class: 'park-list gh-repos' });
    const search = h('input', { class: 'aurora-input', placeholder: 'Procurar pelo nome…' });
    const info = h('p', { class: 'muted small', text: 'Buscando seus repositórios no GitHub…' });
    let repos = []; let busy = false; let parent = null;
    modal((c, close) => {
      c.classList.add('wide');
      const raizP = h('p', { class: 'muted small', text: '' });
      const choose = h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: async () => { const d = await B.app.pickFolder().catch(() => null); if (d) { parent = d; raizP.textContent = `Vai baixar para: ${d}`; } } }, 'Escolher outra pasta…');
      B.github.raiz().then(r => { if (!parent) raizP.textContent = `Vai baixar para: ${r}`; }).catch(() => {});
      const draw = () => {
        const q = search.value.trim().toLowerCase(); clear(list);
        for (const r of repos.filter(x => !q || x.nameWithOwner.toLowerCase().includes(q) || (x.description || '').toLowerCase().includes(q)).slice(0, 60)) {
          list.append(h('button', { class: 'park-opt', disabled: busy || null, onclick: () => pick(r) },
            h('strong', { text: r.name }), h('span', { class: 'muted small', text: `${r.isPrivate ? 'Privado' : 'Público'} · ${r.nameWithOwner}${r.description ? ' · ' + r.description : ''}` })));
        }
        if (!list.childNodes.length && repos.length) list.append(h('p', { class: 'muted small', text: 'Nenhum repositório com esse nome.' }));
      };
      const pick = async (r) => {
        if (busy) return; busy = true; info.textContent = `Baixando ${r.nameWithOwner}… (pode levar alguns minutos)`; draw();
        let res; try { res = await B.github.clonar({ repo: r.nameWithOwner, parentDir: parent || undefined }); } catch (e) { res = { ok: false, message: clean(e) }; }
        busy = false;
        if (!res.ok) { info.textContent = res.message || 'Não consegui baixar.'; info.className = 'small danger'; draw(); return; }
        close(); toast(`${r.name} baixado e aberto`);
        if (ctx.onOpened) ctx.onOpened(res.project);
      };
      search.addEventListener('input', draw);
      c.append(h('h2', { text: 'Abrir um projeto do GitHub' }),
        h('p', { class: 'small', text: 'Escolha um projeto que já está na sua conta do GitHub. A Bancada baixa uma cópia para este computador e abre aqui.' }),
        info, search, list, raizP, h('div', { class: 'row between' }, choose, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar')));
      (async () => {
        const r = await B.github.repos().catch(e => ({ ok: false, message: clean(e), code: 'ERR' }));
        if (!r.ok) {
          info.className = 'small amber-text'; info.textContent = r.message || 'Não consegui listar.';
          if (r.code === 'SEM_GH' || r.code === 'SEM_LOGIN') list.append(accountsSection({ after: () => { close(); openFromGitHub(ctx); } }));
          return;
        }
        repos = r.repos; info.className = 'muted small';
        info.textContent = repos.length ? `Conta ${r.conta || ''}: ${plural(repos.length, 'projeto', 'projetos')}.` : 'Esta conta ainda não tem projetos no GitHub.';
        draw();
      })();
    });
  }

  window.GitHubUI = { cloudCard, accountsSection, openFromGitHub, contasModal, loginModal, HELP, isBeginner };
})();
