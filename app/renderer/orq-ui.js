// Tarefa dividida (v1.0, E6 "orq"): botão "Dividir em tarefas" e a aba "Dividida" do projeto, com uma linha por parte:
// estado (trabalhando / esperando você / pronta), "o que mudou" (resumo local; IA só no botão), Juntar (o Concluir da Tarefa
// isolada) e o conflito explicado com o botão "pedir à IA para resolver". No celular o painel só mostra.
// O texto vem dos dados: sempre por textContent (h() faz isso). Memória: um painel por vez, um cache de resumo por parte (teto).
'use strict';
(function () {
  const { h, clear, toast, modal } = window.UI;
  const B = window.bancada;
  const REMOTE = !!window.__REMOTE;
  const MAX_SUM = 12;
  const LABEL = { preparando: 'abrindo a IA', trabalhando: 'trabalhando', esperando: 'esperando você', pronta: 'pronta', conflito: 'conflito', juntada: 'juntada', descartada: 'descartada', 'sem-pasta': 'sem pasta' };
  let opts = {};
  let splits = [];                 // última lista (todas as divisões com parte aberta)
  let current = null;              // { host, project } do painel aberto
  const sums = new Map();          // partId -> { key, res, busy }

  const countFor = (pid) => splits.filter(s => s.projeto === pid).reduce((n, s) => n + s.partes.filter(p => p.aberta).length, 0);
  const hasFor = (pid) => countFor(pid) > 0;

  async function refresh() {
    if (!B.orq) return;
    const act = opts.activeProject ? opts.activeProject() : null;
    const had = act ? hasFor(act) : false;
    try { splits = await B.orq.list({}); } catch { return; }
    const live = new Set(splits.flatMap(s => s.partes.map(p => p.id)));
    for (const k of sums.keys()) if (!live.has(k)) sums.delete(k);
    // a aba "Dividida" aparece/some do projeto aberto
    if (act && had !== hasFor(act) && opts.onTabsChange) { opts.onTabsChange(); return; }
    if (current && document.body.contains(current.host)) paint();
  }

  function init(o) {
    opts = o || {};
    if (!B.orq) return;
    B.orq.onChanged(() => { refresh().catch(() => {}); });
    if (B.orq.onOpen && !REMOTE) B.orq.onOpen((ev) => { if (opts.onOpen) opts.onOpen(ev); });
    refresh().catch(() => {});
  }

  // ---------------- "Dividir em tarefas" (botão do projeto) ----------------
  function dividirButton(p) {
    if (REMOTE || !B.orq) return null;
    return h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'dividir-tarefas', onclick: () => startModal(p) }, 'Dividir em tarefas');
  }

  function startModal(p) {
    modal((c, close) => {
      const ta = h('textarea', { class: 'aurora-input orq-ped', rows: '6', maxlength: '4000', placeholder: 'Ex.: montar a tela de treinos, a de relatórios e o cadastro de atletas', 'data-autofocus': '' });
      const err = h('p', { class: 'small danger hidden' });
      const go = h('button', { class: 'aurora-btn aurora-btn--primary', 'data-help': 'dividir-abrir' }, 'Abrir a IA e propor a divisão');
      go.addEventListener('click', async () => {
        err.classList.add('hidden'); go.disabled = true;
        try { await B.orq.start({ projectId: p.id, pedido: ta.value }); close(); }
        catch (e) { err.textContent = String(e.message).replace(/^\[[A-Z_]+\]\s*/, ''); err.classList.remove('hidden'); go.disabled = false; }
      });
      c.append(h('h2', { text: `Dividir em tarefas · ${p.name}` }),
        h('p', { class: 'muted small', text: 'Descreva o pedido grande. A IA vai propor de 2 a 5 partes que não se atrapalham, num cartão para você editar e aprovar. Só depois da sua aprovação a Bancada cria uma cópia isolada do projeto e um terminal para cada parte. Nada vai para a internet.' }),
        ta, err, h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar'), go));
    });
  }

  // ---------------- a aba "Dividida" ----------------
  function renderPanel(host, project) {
    current = { host, project };
    clear(host); host.classList.add('orq-panel');
    host.appendChild(h('p', { class: 'muted small', text: 'Carregando…' }));
    refresh().then(() => { if (current && current.host === host) paint(); }).catch(() => {});
  }
  function unmount() { current = null; }

  function paint() {
    if (!current) return;
    const { host, project } = current;
    const mine = splits.filter(s => s.projeto === project.id);
    clear(host);
    if (!mine.length) {
      host.appendChild(h('div', { class: 'orq-empty' }, h('p', { class: 'muted', text: 'Nenhuma tarefa dividida aberta neste projeto.' }),
        REMOTE ? null : h('p', { class: 'muted small', text: 'Use "Dividir em tarefas" no alto do projeto: a IA propõe as partes e você aprova.' })));
      return;
    }
    for (const s of mine) host.appendChild(splitView(s));
  }

  function splitView(s) {
    const abertas = s.partes.filter(p => p.aberta);
    const head = h('div', { class: 'orq-head' }, h('b', { text: s.titulo }),
      h('span', { class: 'muted small', text: `${abertas.length} de ${s.partes.length} parte(s) abertas · ${s.engine === 'claude' ? 'Claude' : s.engine === 'codex' ? 'Codex' : 'Google'}` }));
    return h('section', { class: 'orq-split' }, head, s.partes.map(p => partView(s, p)));
  }

  function partView(s, p) {
    const style = s.nivel === 'iniciante' ? 'simples' : 'tecnico';
    const closed = !p.aberta;
    const box = h('div', { class: `orq-part st-${p.estado}${closed ? ' closed' : ''}` });
    box.appendChild(h('div', { class: 'orq-part-head' },
      h('span', { class: 'orq-n', text: String(p.n) }), h('span', { class: 'orq-t', text: p.titulo }),
      h('span', { class: `orq-chip st-${p.estado}`, title: p.hook ? `Sinal da IA: ${p.hook}` : '', text: LABEL[p.estado] || p.estado })));
    if (p.nota) box.appendChild(h('div', { class: 'muted small orq-note', text: p.nota }));
    if (p.branch) box.appendChild(h('div', { class: 'muted small mono', text: `⎇ ${p.branch}${p.arquivos.length ? ` · ${p.arquivos.slice(0, 3).join(', ')}${p.arquivos.length > 3 ? '…' : ''}` : ''}` }));
    if (closed) return box;
    // o que mudou (E5): resumo local por padrão; IA só no botão
    const sum = h('div', { class: 'orq-sum small' });
    box.appendChild(sum);
    loadSummary(p, style, false, sum);
    // conflito
    if (p.conflito) {
      const fs = (p.conflito.files || []).slice(0, 8);
      box.appendChild(h('div', { class: 'orq-conf small' },
        h('p', { text: 'Ao juntar, esta parte e a branch principal mexeram nos mesmos trechos. A Bancada desfez a tentativa: nada foi alterado.' }),
        fs.length ? h('div', { class: 'mono' }, fs.map(f => h('div', { text: '⚠ ' + f }))) : null,
        h('p', { class: 'muted', text: 'O caminho mais simples: peça à IA desta parte para trazer a branch principal para cá e resolver. Depois, junte de novo.' })));
    }
    if (REMOTE) return box;
    const btns = h('div', { class: 'orq-btns' });
    // a mesma Tarefa isolada de sempre (o Concluir/Descartar do app só precisam destes campos)
    const task = p.taskId && p.branch ? { id: p.taskId, name: p.branch.replace(/^tarefa\//, ''), branch: p.branch, base_branch: p.base, path: p.path, project_id: s.projeto, status: p.estado === 'sem-pasta' ? 'orphan' : 'active' } : null;
    btns.appendChild(h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'dividida-terminal', onclick: () => openTerm(s, p, task) }, 'Ver terminal'));
    btns.appendChild(h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'dividida-ia-resumo', onclick: () => loadSummary(p, style, true, sum) }, 'Resumir com IA'));
    if (p.estado === 'esperando' && !/Enter/.test(p.nota || '') && !/enviada/.test(p.nota || '')) {
      btns.appendChild(h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'dividida-colar', onclick: () => act(() => B.orq.pasteInstruction(p.id), 'Instrução colada no terminal. Confira e aperte Enter.') }, 'Colar instrução'));
    }
    if (p.conflito) {
      btns.appendChild(h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'dividida-resolver', onclick: () => act(() => B.orq.askResolve(p.id), 'Pedido colado no terminal da parte. Leia e aperte Enter.') }, 'Pedir à IA para resolver'));
    }
    if (task && p.estado !== 'sem-pasta') {
      btns.appendChild(h('button', { class: 'aurora-btn aurora-btn--primary sm', 'data-help': 'dividida-juntar', onclick: async () => { if (p.conflito) { try { await B.orq.clearConflict(p.id); } catch {} } opts.concludeTask(task); } }, p.conflito ? 'Juntar de novo' : `Juntar em ${p.base || 'principal'}`));
    }
    if (task) btns.appendChild(h('button', { class: 'aurora-btn aurora-btn--text danger sm', 'data-help': 'dividida-descartar', onclick: () => opts.discardTask(task) }, p.estado === 'sem-pasta' ? 'Descartar o registro' : 'Descartar'));
    box.appendChild(btns);
    return box;
  }

  async function act(fn, okMsg) {
    try { await fn(); toast(okMsg); } catch (e) { toast(String(e.message).replace(/^\[[A-Z_]+\]\s*/, ''), 6000); }
  }

  async function openTerm(s, p, task) {
    try {
      if (p.termId) { opts.goTerm(s.projeto, p.termId); return; }
      if (task && opts.reopenTerm) { await opts.reopenTerm(s.projeto, task, `parte ${p.n} · ${p.titulo}`); return; }
      toast('O terminal desta parte foi fechado e a tarefa não está mais aberta.');
    } catch (e) { toast(e.message, 6000); }
  }

  // resumo do que mudou na cópia da parte. Sem IA o resumo é local e só é refeito quando o sinal da parte muda.
  async function loadSummary(p, style, withAi, el) {
    if (!p.path || !B.changes) { el.textContent = ''; return; }
    const key = `${p.estado}|${p.hook}|${style}`;
    const hit = sums.get(p.id);
    if (!withAi && hit && hit.key === key && hit.res) { fillSummary(el, hit.res); return; }
    if (hit && hit.busy) return;
    sums.set(p.id, { key, res: hit && hit.res, busy: true });
    if (sums.size > MAX_SUM) sums.delete(sums.keys().next().value);
    el.textContent = withAi ? 'Pedindo o resumo à IA…' : 'Olhando o que mudou…';
    try {
      const res = await B.changes.summary(p.path, withAi ? { style, ai: true } : { style, ai: false });
      sums.set(p.id, { key, res, busy: false });
      if (document.body.contains(el)) fillSummary(el, res, withAi);
    } catch (e) { sums.set(p.id, { key, res: null, busy: false }); if (document.body.contains(el)) el.textContent = 'Não consegui ver o que mudou.'; }
  }
  function fillSummary(el, res, askedAi) {
    clear(el);
    if (!res || !res.ok) { el.textContent = (res && res.reason) || 'Sem resumo.'; return; }
    el.appendChild(h('div', { class: 'muted', text: res.source === 'ia' ? 'O que mudou (resumo da IA):' : 'O que mudou:' }));
    for (const l of res.lines || []) el.appendChild(h('div', { text: l }));
    if (askedAi && res.source !== 'ia') el.appendChild(h('div', { class: 'muted', text: res.reason === 'limite' ? 'Limite de resumos por IA nesta hora: este é o resumo local.' : res.reason === 'sem-ia' ? 'O resumo por IA está desligado ou sem Claude: este é o resumo local.' : 'A IA não respondeu: este é o resumo local.' }));
  }

  window.OrqUI = { init, dividirButton, renderPanel, unmount, hasFor, countFor, refresh };
})();
