// Painel lateral: abas Arquivos e Mudanças (BP-2026-11-05-001 E2). Só leitura; editar = "Abrir no Cursor".
// Arquivos: árvore do projeto com o que mudou marcado (M/A/D/?/R); arrastar um arquivo para o terminal cola o caminho.
// Mudanças: lista do git status, diff por arquivo, commit dos marcados (sem push).
// Memória: um único timer de atualização (5 s, só com a aba visível e a janela à vista), trocado a cada desenho.
'use strict';
(function () {
  const { h, clear, toast, modal } = window.UI;
  const B = window.bancada;
  const CODE_LABEL = { M: 'modificado', A: 'novo', D: 'apagado', R: 'renomeado', '?': 'novo (fora do git)', U: 'conflito' };

  const st = { pid: null, root: 0, open: {}, status: null, picked: {}, timer: null, mode: null, host: null, project: null, comments: [], sumSeq: 0 };   // v1.0 diff: comments
  const quote = (p) => window.Terminals.quote(p);   // mesma regra do terminal (zsh no Mac, PowerShell no Windows)

  function stopTimer() { clearInterval(st.timer); st.timer = null; }

  // host: elemento do painel; mode: 'files' | 'changes'; ctx: { project, pasteToTerminal, onCount }
  async function render(host, mode, ctx) {
    stopTimer();
    st.host = host; st.mode = mode; st.ctx = ctx; st.project = ctx.project;
    if (st.pid !== ctx.project.id) { st.pid = ctx.project.id; st.root = 0; st.open = {}; st.picked = {}; st.status = null; st.comments = []; }
    const roots = ctx.project.paths || [];
    if (st.root >= roots.length) { st.root = 0; st.open = {}; st.status = null; }   // v0.9 várias pastas: a pasta escolhida foi tirada do projeto
    clear(host);
    if (!roots.length) { host.appendChild(h('div', { class: 'fp-empty muted', text: 'Este projeto não tem pasta. Adicione uma em ⋯ → Pastas do projeto.' })); return; }
    const bar = h('div', { class: 'fp-bar' });
    if (roots.length > 1) {
      const sel = h('select', { class: 'aurora-input sm' }, roots.map((r, i) => h('option', { value: i, title: r, text: r.split(/[\\/]/).filter(Boolean).pop() || r, selected: i === st.root })));
      sel.addEventListener('change', () => { st.root = Number(sel.value); st.open = {}; st.status = null; render(host, mode, ctx); });
      bar.appendChild(sel);
    } else bar.appendChild(h('span', { 'data-help': 'termo:pasta', class: 'fp-root', title: roots[0], text: roots[0].split(/[\\/]/).filter(Boolean).pop() || roots[0] }));
    bar.appendChild(h('button', { 'data-help': 'atualizar', class: 'mini', title: 'Atualizar', onclick: () => refresh(true) }, '↻'));
    host.appendChild(bar);
    const body = h('div', { class: 'fp-body' });
    host.appendChild(body);
    st.body = body;
    await refresh(true);
    st.timer = setInterval(() => { if (!document.hidden && st.host && st.host.isConnected) refresh(false); else if (st.host && !st.host.isConnected) stopTimer(); }, 5000);
  }

  async function refresh(full) {
    const p = st.project; if (!p || !st.body) return;
    let status = null;
    try { status = await B.git.status(p.id, st.root); } catch { status = null; }
    const sig = JSON.stringify(status && status.files);
    const changed = sig !== st.sig; st.sig = sig; st.status = status;
    if (st.ctx && st.ctx.onCount) st.ctx.onCount(status && status.git ? status.files.length : null);
    if (!full && !changed) return;
    if (st.mode === 'files') await paintTree(); else paintChanges();
  }

  // ---------- Arquivos ----------
  function marks() {
    const m = new Map(); const dirs = new Set();
    for (const f of (st.status && st.status.files) || []) {
      m.set(f.path, f.code);
      const parts = f.path.split('/'); parts.pop();
      while (parts.length) { dirs.add(parts.join('/')); parts.pop(); }
    }
    return { m, dirs };
  }

  async function paintTree() {
    const p = st.project; const body = clear(st.body);
    const { m, dirs } = marks();
    const rootPath = p.paths[st.root];
    const tree = h('div', { class: 'fp-tree' });
    body.appendChild(tree);
    async function level(rel, depth, into) {
      let r; try { r = await B.files.list(p.id, st.root, rel); } catch (e) { into.appendChild(h('div', { class: 'muted small', text: String(e.message).replace(/^\[[A-Z_]+\]\s*/, '') })); return; }
      for (const e of r.entries) {
        const code = e.dir ? (dirs.has(e.rel) ? '•' : '') : (m.get(e.rel) || '');
        const row = h('div', { class: `fp-row ${e.dir ? 'dir' : 'file'} ${code ? 'chg c-' + (code === '?' ? 'u' : code === '•' ? 'd' : code) : ''}`, style: `padding-left:${8 + depth * 14}px`, title: e.rel },
          h('span', { class: 'fp-ic', text: e.dir ? (st.open[e.rel] ? '▾' : '▸') : '' }),
          h('span', { class: 'fp-name', text: e.name }),
          code ? h('span', { class: 'fp-code', text: code === '•' ? '•' : code === '?' ? 'U' : code }) : null);
        into.appendChild(row);
        const kids = h('div', { class: 'fp-kids' });
        into.appendChild(kids);
        if (e.dir) {
          row.addEventListener('click', async () => { st.open[e.rel] = !st.open[e.rel]; await paintTree(); });
          if (st.open[e.rel]) await level(e.rel, depth + 1, kids);
        } else {
          row.addEventListener('click', () => previewFile(e.rel));
        }
        // arrastar para o terminal: cola o caminho absoluto
        window.DnD.draggable(row, { kind: 'file', id: e.rel, text: `${rootPath}/${e.rel}`, path: `${rootPath}/${e.rel}` });
      }
      if (r.truncated) into.appendChild(h('div', { class: 'muted small fp-more', text: 'pasta grande: mostrando os 2000 primeiros' }));
    }
    await level('', 0, tree);
    if (!tree.childNodes.length) tree.appendChild(h('div', { class: 'muted small', text: 'Pasta vazia.' }));
  }

  async function previewFile(rel) {
    const p = st.project; const abs = `${p.paths[st.root]}/${rel}`;
    let r; try { r = await B.files.read(p.id, st.root, rel); } catch (e) { toast(e.message); return; }
    modal((c, close) => {
      c.classList.add('xwide');
      const actions = h('div', { class: 'row wrap' },
        B.files.openInCursor ? h('button', { 'data-help': 'arquivo-cursor', class: 'aurora-btn aurora-btn--glass sm', onclick: () => B.files.openInCursor(p.id, st.root, rel).catch(e => toast(e.message)) }, 'Abrir no Cursor') : null,
        B.files.reveal ? h('button', { 'data-help': 'arquivo-revelar', class: 'aurora-btn aurora-btn--glass sm', onclick: () => B.files.reveal(p.id, st.root, rel).catch(e => toast(e.message)) }, window.UI.T.reveal) : null,
        h('button', { 'data-help': 'arquivo-colar', class: 'aurora-btn aurora-btn--glass sm', title: 'Cola o caminho no terminal em foco', onclick: async () => { if (await st.ctx.pasteToTerminal(quote(abs) + ' ')) close(); } }, 'Colar caminho no terminal'),
        m().get(rel) ? h('button', { 'data-help': 'arquivo-mudancas', class: 'aurora-btn aurora-btn--glass sm', onclick: () => { close(); showDiff(rel); } }, 'Ver mudanças') : null,
        h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: close }, 'Fechar'));
      let view;
      if (r.kind === 'image') view = h('div', { class: 'fp-img' }, h('img', { src: r.dataUrl, alt: rel }));
      else if (r.kind === 'binary') view = h('p', { class: 'muted', text: r.note || `Arquivo binário (${kb(r.size)}). Sem prévia.` });
      else if (/\.(md|markdown|mdx)$/i.test(rel) && window.MdView) {   // v0.6: .md formatado
        view = h('div', { class: 'md-body md-modal' });
        window.MdView.renderInto(r.text, abs.slice(0, Math.max(abs.lastIndexOf('/'), abs.lastIndexOf('\\'))), view);
        if (r.truncated) view.appendChild(h('p', { class: 'muted', text: `… (mostrando 512 KB de ${kb(r.size)})` }));
      }
      else view = h('pre', { class: 'fp-pre', text: r.text + (r.truncated ? `\n\n… (mostrando 512 KB de ${kb(r.size)})` : '') });
      c.append(h('div', { class: 'fp-head' }, h('h2', { class: 'mono', text: rel }), h('span', { class: 'muted small', text: kb(r.size) })), actions, view);
    });
  }
  function m() { return marks().m; }
  function kb(n) { return n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`; }

  // ---------- Mudanças ----------
  function paintChanges() {
    const p = st.project; const body = clear(st.body);
    const s = st.status;
    if (s && s.paused) { body.appendChild(h('div', { class: 'fp-empty muted', text: s.reason + '. O git automático da Bancada fica desligado nesta pasta; use o terminal se confiar nela.' })); return; }
    if (!s || !s.git) { body.appendChild(h('div', { class: 'fp-empty muted', text: 'Esta pasta não é um repositório git.' })); return; }
    const list = s.files;
    for (const k of Object.keys(st.picked)) if (!list.some(f => f.path === k)) delete st.picked[k];
    body.appendChild(h('div', { 'data-help': window.Glossario ? 'termo:branch' : undefined, class: 'fp-branch muted small', text: `${s.branch ? '⎇ ' + s.branch : 'sem branch'} · ${list.length ? `${list.length} arquivo(s) mudado(s)` : 'nada mudou desde o último commit'}` }));
    if (!list.length) return;
    summaryBlock(body);   // v1.0 diff
    const allBox = h('input', { type: 'checkbox', checked: list.every(f => st.picked[f.path]), title: 'Marcar todos' });
    allBox.addEventListener('change', () => { for (const f of list) st.picked[f.path] = allBox.checked; paintChanges(); });
    body.appendChild(h('label', { class: 'fp-chg head' }, allBox, h('span', { class: 'muted small', text: 'marcar todos' })));
    for (const f of list) {
      const cb = h('input', { type: 'checkbox', checked: !!st.picked[f.path] });
      cb.addEventListener('change', () => { st.picked[f.path] = cb.checked; paintCommitBox(); });
      const name = f.path.split('/').pop(); const dir = f.path.slice(0, -name.length);
      body.appendChild(h('div', { class: 'fp-chg', title: `${CODE_LABEL[f.code] || f.code}: ${f.path}` }, cb,
        h('span', { class: `fp-code c-${f.code === '?' ? 'u' : f.code}`, text: f.code === '?' ? 'U' : f.code }),
        h('button', { 'data-help': 'arquivo-abrir', class: 'fp-path', onclick: () => showDiff(f.path) }, h('span', { text: name }), h('span', { class: 'muted', text: dir ? ' ' + dir : '' }))));
    }
    const box = h('div', { class: 'fp-commit' });
    body.appendChild(box);
    st.commitBox = box;
    paintCommitBox();
  }

  function paintCommitBox() {
    const box = st.commitBox; if (!box) return;
    const n = Object.values(st.picked).filter(Boolean).length;
    if (!st.msg) st.msg = h('textarea', { class: 'aurora-input', rows: 2, placeholder: 'Mensagem do commit (o que mudou e por quê)', 'data-help': 'termo:commit' });
    clear(box).append(st.msg, h('button', { 'data-help': 'guardar-selecionados', class: 'aurora-btn aurora-btn--primary sm', disabled: !n, onclick: doCommit }, n ? `Commitar ${n} arquivo(s)` : 'Marque os arquivos'),
      h('p', { class: 'muted small', text: 'Só commit local. Enviar para o GitHub (push) continua sendo com você.' }));
  }

  async function doCommit() {
    const p = st.project;
    const filesPicked = Object.entries(st.picked).filter(([, v]) => v).map(([k]) => k);
    const msg = st.msg.value.trim();
    if (!msg) { toast('Escreva a mensagem do commit'); st.msg.focus(); return; }
    if (!confirm(`Commitar ${filesPicked.length} arquivo(s) em ${p.name}?\n\n"${msg.slice(0, 200)}"`)) return;
    try {
      const r = await B.git.commit(p.id, st.root, filesPicked, msg);
      toast(`Commit ${r.hash} feito (${r.files} arquivo(s))`);
      st.picked = {}; st.msg.value = '';
      await refresh(true);
    } catch (e) { toast(e.message, 7000); }
  }

  async function showDiff(rel) {
    const p = st.project;
    let r; try { r = await B.git.diff(p.id, st.root, rel); } catch (e) { toast(e.message); return; }
    modal((c, close) => {
      c.classList.add('xwide');
      const pre = h('pre', { class: 'fp-pre diff' });
      const DC = window.DiffComments;
      const rows = DC ? (/^--- \/dev\/null\n\+\+\+ /.test(r.text || '') ? DC.parseNewFile(r.text) : DC.parseDiff(r.text)) : [];   // v1.0 diff
      const fileComments = () => st.comments.filter(c => c.path === rel);
      const commentable = (x) => x.kind === 'add' || x.kind === 'del' || x.kind === 'ctx';
      const sideOf = (x) => (x.kind === 'del' ? 'old' : 'new');
      const lineOf = (x) => (x.kind === 'del' ? x.oldNo : x.newNo);
      const shown = rows.slice(0, 20000);
      shown.forEach((x, i) => {
        const l = x.text;
        const cls = x.kind === 'head' ? 'dh' : x.kind === 'hunk' ? 'dhunk' : x.kind === 'add' ? 'dadd' : x.kind === 'del' ? 'ddel' : '';
        pre.appendChild(h('span', { class: `${cls} ${commentable(x) ? 'dline' : ''}`, dataset: commentable(x) ? { i } : {}, text: l + '\n' }));
        const c = fileComments().find(k => k.side === sideOf(x) && k.line === lineOf(x));
        if (c && commentable(x)) pre.appendChild(commentView(c));
      });
      function commentView(c) { return h('div', { class: 'dcm', dataset: { k: `${c.side}${c.line}` }, text: '💬 ' + c.text }); }
      let editor = null;
      const closeEditor = () => { if (editor) { editor.remove(); editor = null; } };
      pre.addEventListener('click', (ev) => {
        const el = ev.target.closest && ev.target.closest('.dline'); if (!el || !pre.contains(el)) return;
        if (String(window.getSelection && window.getSelection()) !== '') return;   // selecionar texto não abre o comentário
        const x = shown[Number(el.dataset.i)]; if (!x) return;
        closeEditor();
        const cur = fileComments().find(k => k.side === sideOf(x) && k.line === lineOf(x));
        const ta = h('textarea', { class: 'aurora-input', rows: 2, maxlength: DC.MAX_TEXT, placeholder: `Comentário sobre a linha ${lineOf(x)}`, value: cur ? cur.text : '' });
        const save = () => {
          DC.addComment(st.comments, { path: rel, side: sideOf(x), line: lineOf(x), code: x.text, text: ta.value });
          const old = el.nextSibling; if (old && old.classList && old.classList.contains('dcm')) old.remove();
          const c = fileComments().find(k => k.side === sideOf(x) && k.line === lineOf(x));
          closeEditor(); if (c) el.after(commentView(c));
          paintSend();
        };
        editor = h('div', { class: 'dcm-edit' }, ta,
          h('div', { class: 'row end' },
            h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: closeEditor }, 'Cancelar'),
            h('button', { 'data-help': 'mudou-comentar', class: 'aurora-btn aurora-btn--primary sm', onclick: save }, 'Salvar comentário')));
        const nx = el.nextSibling; const anchor = nx && nx.classList && nx.classList.contains('dcm') ? nx : el;
        anchor.after(editor); ta.focus();
      });
      const sendBar = h('div', { class: 'row wrap' });
      function paintSend() {
        const n = st.comments.length; clear(sendBar);
        if (n) sendBar.appendChild(sendButton(close));
        else sendBar.appendChild(h('span', { class: 'muted small', text: 'Clique numa linha para comentar.' }));
      }
      if (!r.text) pre.textContent = r.note || 'Sem diferenças de texto.';
      c.append(h('div', { class: 'fp-head' }, h('h2', { class: 'mono', text: rel }), r.truncated ? h('span', { class: 'chip warn', text: 'cortado em 1 MB' }) : null),
        h('div', { class: 'row wrap' },
          B.files.openInCursor ? h('button', { 'data-help': 'arquivo-cursor', class: 'aurora-btn aurora-btn--glass sm', onclick: () => B.files.openInCursor(p.id, st.root, rel).catch(e => toast(e.message)) }, 'Abrir no Cursor') : null,
          h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: close }, 'Fechar'), sendBar),
        pre);
      paintSend();
    });
  }

  // ---------- v1.0 diff: resumo "o que mudou", "O que a IA fez?", "Está certo?" e envio dos comentários ----------
  function sendButton(onSent) {
    return h('button', { 'data-help': 'mudou-mandar-comentarios', class: 'aurora-btn aurora-btn--primary sm', onclick: async () => {
      const text = window.DiffComments.buildRequest(st.comments);
      if (!text) return;
      if (await st.ctx.pasteToTerminal(text)) { toast('Colei os comentários no terminal. Leia e aperte Enter para a IA começar.', 6000); st.comments = []; if (onSent) onSent(); if (st.mode === 'changes') paintChanges(); }
    } }, `Mandar ${st.comments.length} comentário(s) para a IA`);
  }

  function summaryBlock(body) {
    const p = st.project; const root = (p.paths || [])[st.root];
    const box = h('div', { class: 'fp-sum' }); body.appendChild(box);
    if (!B.changes || !root) return;
    const seq = ++st.sumSeq;
    const lines = h('ul', { class: 'fp-sum-l' });
    const note = h('div', { class: 'muted small' });
    const extra = h('div', { class: 'fp-sum-x' });
    const bar = h('div', { class: 'row wrap' });
    box.append(h('div', { class: 'fp-sum-h' }, h('strong', { text: 'O que mudou' }), note), lines, extra, bar);
    const show = (r, into) => {
      if (seq !== st.sumSeq || !box.isConnected) return;
      const ul = into || lines; clear(ul);
      for (const l of (r.lines || [])) ul.appendChild(h('li', { text: l }));
      if (!into) note.textContent = r.source === 'ia' ? 'resumo da IA' : (r.reason === 'limite' ? 'resumo simples (limite de resumos por hora)' : 'resumo simples');
    };
    const ask = async (btn, style, into) => {
      btn.disabled = true;
      try { show(await B.changes.summary(root, { style, ai: 'manual' }), into); } catch (e) { toast(e.message); } finally { btn.disabled = false; }
    };
    const b1 = h('button', { 'data-help': 'mudou-resumir', class: 'aurora-btn aurora-btn--glass sm', onclick: () => ask(b1, 'tecnico') }, 'Resumir com IA');
    const b2 = h('button', { 'data-help': 'mudou-ia-fez', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => {
      clear(extra);
      const ul = h('ul', { class: 'fp-sum-l' });
      extra.append(h('strong', { text: 'O que a IA fez?' }), ul,
        h('button', { 'data-help': 'mudou-esta-certo', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => {
          if (await st.ctx.pasteToTerminal(window.DiffComments.CONFERIR)) toast('Colei o pedido no terminal. Aperte Enter para a IA conferir.', 6000);
        } }, 'Está certo?'));
      await ask(b2, 'simples', ul);
    } }, 'O que a IA fez?');
    bar.append(b1, b2);
    if (st.comments.length) bar.appendChild(sendButton());
    B.changes.summary(root, { style: 'tecnico', ai: false }).then((r) => show(r)).catch(() => {});
  }

  window.FilesPanel = { render, refresh: () => refresh(false), stop: stopTimer };
})();
