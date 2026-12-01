// Cartões de pergunta (BP-2026-11-06-002 E3). O Claude chama a ferramenta da Bancada; o cartão aparece DENTRO do
// painel do terminal que perguntou (no Mac e no celular). Respostas por toque: lista (Já fiz / Adiar / Fazer agora por
// item) e pergunta (opções, texto livre, Pular, Chega). O rascunho de cada cartão sobrevive aos redesenhos dos painéis.
// Memória: só os cartões abertos (máx. 20, limite do processo principal) e um rascunho por cartão, apagado ao responder.
'use strict';
(function () {
  const ENTER = window.UI.T.enter;
  const { h, toast } = window.UI;
  const B = window.bancada;
  let asks = [];
  const drafts = new Map();     // ask id -> { escolhas, nota, texto, sel:Set, min:boolean }
  let goTerm = () => {};

  function init(opts) {
    goTerm = opts.goTerm || goTerm;
    B.asks.onChanged((list) => { asks = Array.isArray(list) ? list : []; prune(); paint(); });
    B.asks.list().then((l) => { asks = l || []; paint(); }).catch(() => {});
  }
  function prune() { for (const id of drafts.keys()) if (!asks.some(a => a.id === id)) drafts.delete(id); }
  function draft(a) {
    if (!drafts.has(a.id)) drafts.set(a.id, { escolhas: a.kind === 'lista' ? a.args.itens.map(() => ({ opcao: null, nota: '' })) : null, nota: '', texto: '', sel: new Set(), min: false });
    return drafts.get(a.id);
  }
  const forTerm = (termId) => asks.filter(a => a.term === termId);
  const count = () => asks.length;

  // ---- desenho: um cartão por painel (o mais antigo daquele terminal); os de terminais escondidos viram um aviso ----
  function paint() {
    const panes = [...document.querySelectorAll('#terms .pane')];
    const shown = new Set();
    for (const pane of panes) {
      const list = forTerm(pane.dataset.id);
      const a = list[0];
      let el = pane.querySelector(':scope > .ask-card');
      if (!a) { if (el) el.remove(); continue; }
      shown.add(a.id);
      if (el && el.dataset.ask === a.id) { el.classList.toggle('min', draft(a).min); continue; }
      if (el) el.remove();
      el = build(a, list.length);
      pane.appendChild(el);
      if (pane.classList.contains('focus') && !draft(a).min) setTimeout(() => { const f = el.querySelector('[data-autofocus]') || el; try { f.focus({ preventScroll: true }); } catch {} }, 30);
    }
    paintStrip();
  }

  function paintStrip() {
    const host = document.getElementById('terms'); if (!host) return;
    let strip = document.getElementById('ask-strip');
    const onScreen = new Set([...document.querySelectorAll('#terms .pane')].map(p => p.dataset.id));
    const hidden = asks.filter(a => !onScreen.has(a.term));   // os de um terminal à vista entram no "+N" do cartão dele
    if (!hidden.length) { if (strip) strip.remove(); return; }
    if (!strip) { strip = h('div', { id: 'ask-strip' }); host.parentElement.insertBefore(strip, host); }
    while (strip.firstChild) strip.removeChild(strip.firstChild);
    strip.appendChild(h('span', { class: 'ask-strip-t', text: hidden.length === 1 ? '✋ 1 cartão esperando você:' : `✋ ${hidden.length} cartões esperando você:` }));
    for (const a of hidden.slice(0, 4)) {
      strip.appendChild(h('button', { class: 'ask-strip-b', onclick: () => goTerm(a.project, a.term) }, a.kind === 'lista' ? a.args.titulo : a.kind === 'acao' ? acaoTitle(a) : a.args.pergunta.slice(0, 60)));
    }
  }

  function shell(a, more, title, body, foot) {
    const d = draft(a);
    const el = h('div', { class: `ask-card ${d.min ? 'min' : ''} ${a.orphan ? 'orphan' : ''}`, dataset: { ask: a.id }, tabindex: '-1',
      onmousedown: (e) => e.stopPropagation(), onkeydown: (e) => e.stopPropagation() },
      h('div', { class: 'ask-head' },
        h('span', { class: 'ask-ic', text: '✋' }),
        h('div', { class: 'ask-title' }, title),
        more > 1 ? h('span', { class: 'ask-more', text: `+${more - 1}` }) : null,
        h('button', { class: 'ask-min', title: d.min ? 'Abrir o cartão' : 'Recolher (para ler o terminal)', onclick: () => { d.min = !d.min; el.classList.toggle('min', d.min); } }, d.min ? '▴' : '▾')),
      a.orphan ? h('div', { class: 'ask-orphan', text: 'A conversa que perguntou foi encerrada: a resposta vai como mensagem no terminal.' }) : null,
      h('div', { class: 'ask-body' }, body),
      h('div', { class: 'ask-foot' }, foot));
    el.querySelector('.ask-head').addEventListener('click', (e) => { if (d.min && !e.target.closest('button')) { d.min = false; el.classList.remove('min'); } });
    return el;
  }

  async function send(a, payload, el) {
    for (const b of el.querySelectorAll('button')) b.disabled = true;
    // v0.9 conversa: cartão de ação (criar/levar/guardar/mandar) é confirmado pelo canal do computador; no celular, o remoto
    try { await ((a.kind === 'acao' && !RETOMAR_ACOES.has(a.acao) && B.asks.answerLocal) || B.asks.answer)(a.id, payload); drafts.delete(a.id); }   // v1.0 retomar: decisão/lembrete também se aprova pelo celular
    catch (e) { for (const b of el.querySelectorAll('button')) b.disabled = false; toast(/GONE/.test(e.message) ? 'Esse cartão já foi respondido ou fechado.' : e.message); }
  }
  async function dismiss(a, el) {
    for (const b of el.querySelectorAll('button')) b.disabled = true;
    try { await B.asks.dismiss(a.id); drafts.delete(a.id); } catch (e) { toast(e.message); }
  }

  // ---- lista: cada item com os botões (padrão Já fiz / Adiar / Fazer agora) ----
  function build(a, more) { return a.kind === 'lista' ? buildLista(a, more) : a.kind === 'acao' ? buildAcao(a, more) : buildPergunta(a, more); }

  function buildLista(a, more) {
    const d = draft(a); const { itens, opcoes } = a.args;
    const counter = h('span', { class: 'ask-count' });
    const rows = [];
    const sync = () => {
      const n = d.escolhas.filter(e => e.opcao != null).length;
      counter.textContent = `${n} de ${itens.length}`;
      rows.forEach((r, i) => { for (const [k, b] of r.btns.entries()) b.classList.toggle('on', d.escolhas[i].opcao === k); r.el.classList.toggle('done', d.escolhas[i].opcao != null); });
    };
    const list = h('div', { class: 'ask-items' }, itens.map((it, i) => {
      const btns = opcoes.map((o, k) => h('button', { class: `ask-opt o${k}`, onclick: () => { d.escolhas[i].opcao = d.escolhas[i].opcao === k ? null : k; sync(); } }, o));
      const nota = h('input', { class: 'ask-note hidden', placeholder: 'nota (opcional)', maxlength: '400', value: d.escolhas[i].nota, oninput: (e) => { d.escolhas[i].nota = e.target.value; } });
      if (d.escolhas[i].nota) nota.classList.remove('hidden');
      const el = h('div', { class: 'ask-item' },
        h('div', { class: 'ask-item-t' }, h('span', { class: 'ask-n', text: String(i + 1) }),
          h('div', { class: 'ask-item-txt' }, h('div', { text: it.texto }), it.detalhe ? h('div', { class: 'ask-det', text: it.detalhe }) : null),
          h('button', { class: 'ask-pen', title: 'Escrever uma nota neste item', onclick: () => { nota.classList.toggle('hidden'); if (!nota.classList.contains('hidden')) nota.focus(); } }, '✎')),
        h('div', { class: 'ask-btns' }, btns), nota);
      rows.push({ el, btns });
      return el;
    }));
    const all = h('div', { class: 'ask-all' }, h('span', { class: 'muted small', text: 'Os sem resposta:' }),
      opcoes.map((o, k) => h('button', { class: 'ask-opt sm', onclick: () => { d.escolhas.forEach(e => { if (e.opcao == null) e.opcao = k; }); sync(); } }, o)));
    const geral = h('input', { class: 'ask-geral', placeholder: 'Comentário geral (opcional)', maxlength: '600', value: d.nota, oninput: (e) => { d.nota = e.target.value; } });
    let el;
    const foot = [counter, h('span', { class: 'grow' }),
      h('button', { class: 'ask-ghost', onclick: () => dismiss(a, el) }, 'Fechar sem responder'),
      h('button', { class: 'ask-send', 'data-autofocus': '', onclick: () => send(a, { escolhas: d.escolhas, nota: d.nota }, el) }, 'Enviar respostas')];
    el = shell(a, more, a.args.titulo, [list, all, geral], foot);
    sync();
    return el;
  }

  // ---- pergunta: uma por vez. Clique numa opção (escolha única, sem texto) já responde: fluido como o Akinator ----
  function buildPergunta(a, more) {
    const d = draft(a); const { pergunta, opcoes, multipla, texto_livre, etapa, resumo } = a.args;
    let el;
    const ta = texto_livre ? h('textarea', { class: 'ask-text', rows: '2', maxlength: '4000', placeholder: opcoes.length ? `Ou escreva do seu jeito… (${ENTER} envia)` : `Sua resposta… (${ENTER} envia)`, oninput: (e) => { d.texto = e.target.value; } }) : null;
    if (ta) ta.value = d.texto;
    const answer = () => send(a, { acao: 'responder', escolhas: [...d.sel], texto: d.texto }, el);
    const optEls = opcoes.map((o, k) => h('button', { class: `ask-choice ${d.sel.has(k) ? 'on' : ''}`, onclick: () => {
      if (multipla) { if (d.sel.has(k)) d.sel.delete(k); else d.sel.add(k); optEls[k].classList.toggle('on', d.sel.has(k)); return; }
      d.sel = new Set([k]); optEls.forEach((b, j) => b.classList.toggle('on', j === k));
      if (!d.texto.trim()) answer();
    } }, h('span', { class: 'ask-key', text: String(k + 1) }), h('span', { class: 'ask-choice-t' }, h('b', { text: o.rotulo }), o.descricao ? h('span', { class: 'ask-det', text: o.descricao }) : null)));
    if (ta) ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); answer(); } });
    const body = [
      h('div', { class: 'ask-q', text: pergunta }),
      resumo ? h('details', { class: 'ask-sum' }, h('summary', { text: 'O que já entendi' }), h('div', { class: 'ask-sum-t', text: resumo })) : null,
      opcoes.length ? h('div', { class: 'ask-choices' }, optEls) : null,
      multipla ? h('div', { class: 'muted small', text: 'Pode marcar várias.' }) : null,
      ta,
    ];
    const foot = [
      h('button', { class: 'ask-ghost', title: 'Não quero responder esta', onclick: () => send(a, { acao: 'pular', texto: d.texto }, el) }, 'Pular'),
      h('button', { class: 'ask-ghost', title: 'Parar as perguntas e ver o resumo', onclick: () => send(a, { acao: 'chega', texto: d.texto }, el) }, 'Chega, quero o resumo'),
      h('span', { class: 'grow' }),
      (multipla || ta || !opcoes.length) ? h('button', { class: 'ask-send', onclick: answer }, 'Responder') : null,
    ];
    el = shell(a, more, etapa ? h('span', { class: 'ask-step', text: etapa }) : 'Pergunta do Claude', body, foot);
    // teclas 1–6 escolhem a opção (com o cartão em foco e fora da caixa de texto)
    el.addEventListener('keydown', (e) => {
      if (e.target === ta || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = Number(e.key) - 1;
      if (k >= 0 && k < optEls.length) { e.preventDefault(); optEls[k].click(); }
    });
    if (ta) ta.setAttribute('data-autofocus', '');
    else if (optEls[0]) optEls[0].setAttribute('data-autofocus', '');
    return el;
  }

  // ---- v0.9 conversa: cartão de confirmação do agente central (levar para projeto, criar projeto, guardar, mandar) ----
  // Nada acontece até o clique. Git (guardar/mandar) só se confirma no computador: no celular o cartão só informa.
  const ACAO_TITLE = { levar: (a) => `Levar esta conversa para "${a.args.projeto.nome}"?`, criar: () => 'Criar um projeto novo?',
    guardar: (a) => `Guardar uma versão de "${a.args.projeto.nome}"?`, mandar: (a) => `Mandar "${a.args.projeto.nome}" para a nuvem?` };
  const HELP_ACAO = { levar: 'Copia o resumo desta conversa para o projeto e abre um terminal lá, já sabendo do assunto.', criar: 'Cria a pasta do projeto com tudo organizado e abre um terminal nela. Nada vai para a internet.',
    guardar: 'Guarda uma versão das mudanças só neste computador.', mandar: 'Envia as versões guardadas para o GitHub, a nuvem.' };
  function acaoTitle(a) { const f = ACAO_TITLE[a.acao]; return f ? f(a) : (RETOMAR_TITLE[a.acao] || (a.acao === 'dividir' ? 'Dividir em tarefas?' : 'Confirmar')); }
  function pacoteView(p) {
    const rows = [];
    if (p.objetivo) rows.push(h('div', {}, h('b', { text: 'Objetivo: ' }), p.objetivo));
    if ((p.decisoes || []).length) rows.push(h('div', {}, h('b', { text: 'Decidido: ' }), p.decisoes.join(' · ')));
    if ((p.perguntas_abertas || []).length) rows.push(h('div', {}, h('b', { text: 'Ainda falta saber: ' }), p.perguntas_abertas.join(' · ')));
    if (p.proximo_passo) rows.push(h('div', {}, h('b', { text: 'Próximo passo: ' }), p.proximo_passo));
    return rows.length ? h('div', { class: 'ask-pacote' }, rows) : null;
  }
  function buildAcao(a, more) {
    if (RETOMAR_ACOES.has(a.acao)) return buildRetomar(a, more);   // v1.0 retomar
    if (a.acao === 'dividir') return buildDividir(a, more);   // v1.0 orq
    const d = draft(a); let el;
    const gitOnly = a.acao === 'guardar' || a.acao === 'mandar';
    const blocked = gitOnly && window.__REMOTE;
    const T = window.UI.T;
    const fields = []; const body = [];
    if (a.acao === 'levar') {
      body.push(h('div', { class: 'ask-q', text: `O contexto desta conversa vai para a pasta docs do projeto e um terminal de IA abre lá já sabendo do assunto.` }), pacoteView(a.args.pacote));
    } else if (a.acao === 'criar') {
      if (d.nome == null) d.nome = a.args.nome_sugerido;
      if (d.raiz == null) d.raiz = 0;
      const nome = h('input', { class: 'ask-geral', maxlength: '60', value: d.nome, 'data-autofocus': '', oninput: (e) => { d.nome = e.target.value; } });
      fields.push(h('label', { class: 'ask-field' }, h('span', { text: 'Nome do projeto' }), nome));
      if (a.args.raizes.length > 1) {
        const sel = h('select', { class: 'ask-geral', onchange: (e) => { d.raiz = Number(e.target.value); } }, a.args.raizes.map(r => h('option', { value: String(r.id), selected: r.id === d.raiz, text: r.label })));
        fields.push(h('label', { class: 'ask-field' }, h('span', { text: 'Onde criar' }), sel));
      } else fields.push(h('div', { class: 'muted small', text: `Vai ficar em: ${a.args.raizes[0].label}` }));
      body.push(h('div', { class: 'ask-q', text: 'Cria uma pasta própria com a estrutura da Bancada (README, instruções para a IA e o contexto desta conversa), registra o projeto e abre um terminal nele. Nada é enviado para a internet.' }), pacoteView(a.args.pacote), ...fields);
    } else if (a.acao === 'guardar') {
      if (d.msg == null) d.msg = a.args.mensagem || '';
      body.push(h('div', { class: 'ask-q', text: 'Guarda uma versão das mudanças só neste computador. Não envia nada para a internet.' }));
      if (!blocked) body.push(h('input', { class: 'ask-geral', maxlength: '300', placeholder: 'Mensagem da versão (vazio = a Bancada sugere)', value: d.msg, oninput: (e) => { d.msg = e.target.value; } }));
    } else {
      body.push(h('div', { class: 'ask-q', text: 'Envia as versões já guardadas para o GitHub (a nuvem). Nunca usa força.' }));
    }
    if (blocked) body.push(h('div', { class: 'muted small', text: `Confirme no ${T.host}: guardar e mandar para a nuvem não se faz pelo celular.` }));
    const payload = () => a.acao === 'criar' ? { acao: 'confirmar', nome: d.nome, raiz: d.raiz } : a.acao === 'guardar' ? { acao: 'confirmar', mensagem: d.msg } : { acao: 'confirmar' };
    const label = { levar: 'Levar', criar: 'Criar projeto', guardar: 'Guardar versão', mandar: 'Mandar para a nuvem' }[a.acao] || 'Confirmar';
    const foot = [h('span', { class: 'grow' }),
      h('button', { class: 'ask-ghost', 'data-help': 'Não faz nada e a conversa continua do jeito que está.', onclick: () => send(a, { acao: 'recusar' }, el) }, 'Agora não'),
      blocked ? null : h('button', { class: 'ask-send', 'data-autofocus': a.acao === 'criar' ? null : '', 'data-help': HELP_ACAO[a.acao], onclick: () => send(a, payload(), el) }, label)];
    el = shell(a, more, acaoTitle(a), body, foot);
    return el;
  }
  // v0.9 conversa (fim)

  // ---- v1.0 retomar (D-1): o que a IA propõe (decisão, lembrete) só vale depois deste cartão ----
  const RETOMAR_ACOES = new Set(['decisao', 'lembrete']);
  const RETOMAR_TITLE = { decisao: 'Guardar esta decisão?', lembrete: 'Criar este lembrete?' };
  function buildRetomar(a, more) {
    const d = draft(a); let el;
    const body = []; let payload; let label;
    if (a.acao === 'decisao') {
      if (d.rt == null) { d.rt = a.args.texto; d.rp = a.args.porque || ''; }
      const t = h('input', { class: 'ask-geral', maxlength: '300', value: d.rt, 'data-autofocus': '', oninput: (e) => { d.rt = e.target.value; } });
      const w = h('textarea', { class: 'ask-text', rows: '2', maxlength: '600', oninput: (e) => { d.rp = e.target.value; } }); w.value = d.rp;
      body.push(h('div', { class: 'ask-q', text: a.args.projeto.temPasta ? `A IA propôs esta decisão para "${a.args.projeto.nome}". Se você aprovar, ela vai para o DECISOES.md do projeto e o Claude passa a abrir sabendo dela.` : `A IA propôs esta decisão para "${a.args.projeto.nome}". Se você aprovar, ela fica guardada na Bancada (o projeto não tem pasta para o DECISOES.md) e o Claude passa a abrir sabendo dela.` }),
        h('label', { class: 'ask-field' }, h('span', { text: 'Decisão' }), t), h('label', { class: 'ask-field' }, h('span', { text: 'Porquê' }), w));
      payload = () => ({ acao: 'confirmar', texto: d.rt, porque: d.rp }); label = 'Guardar decisão';
    } else {
      if (d.rt == null) { d.rt = a.args.texto; d.rq = a.args.quando || ''; d.rs = { entendido: a.args.entendido, ambiguo: a.args.ambiguo, motivo: a.args.motivo }; }
      const t = h('input', { class: 'ask-geral', maxlength: '300', value: d.rt, oninput: (e) => { d.rt = e.target.value; } });
      const prev = h('div', { class: 'lem-prev small' });
      const paint = () => { prev.className = `lem-prev small ${d.rs.ambiguo ? 'warn' : ''}`; prev.textContent = d.rs.ok === false ? 'Não entendi essa hora.' : `Vou avisar: ${d.rs.entendido}${d.rs.ambiguo ? `. Confira a data (${d.rs.motivo}).` : ''}`; };
      let timer = null;
      const q = h('input', { class: 'ask-geral', maxlength: '200', value: d.rq, 'data-autofocus': '', oninput: (e) => {
        d.rq = e.target.value; clearTimeout(timer);
        timer = setTimeout(async () => { try { const r = await B.lembretes.parse(d.rq); d.rs = r && r.ok ? { entendido: r.entendido, ambiguo: r.ambiguo, motivo: r.motivo } : { ok: false }; paint(); } catch {} }, 200);
      } });
      paint();
      body.push(h('div', { class: 'ask-q', text: `A IA pediu um lembrete${a.args.projeto.nome ? ` em "${a.args.projeto.nome}"` : ''}. Confira a data antes de aprovar.` }),
        h('label', { class: 'ask-field' }, h('span', { text: 'Do que lembrar' }), t), h('label', { class: 'ask-field' }, h('span', { text: 'Quando' }), q), prev);
      payload = () => ({ acao: 'confirmar', texto: d.rt, quando: d.rq });
      label = 'Criar lembrete';
    }
    const foot = [h('span', { class: 'grow' }),
      h('button', { class: 'ask-ghost', 'data-help': 'Não guarda nada e a conversa continua.', onclick: () => send(a, { acao: 'recusar' }, el) }, 'Agora não'),
      h('button', { class: 'ask-send', 'data-help': a.acao === 'decisao' ? 'Guarda a decisão no projeto. Só depois disso a IA passa a saber dela.' : 'Marca o aviso na hora combinada.', onclick: () => send(a, payload(), el) }, label)];
    el = shell(a, more, RETOMAR_TITLE[a.acao], body, foot);
    return el;
  }
  // v1.0 retomar (fim)

  // ---- v1.0 orq (D-9): a IA propôs dividir um pedido em partes; só este clique cria as Tarefas isoladas (e só no computador) ----
  function buildDividir(a, more) {
    const d = draft(a); let el;
    const T = window.UI.T;
    const remote = !!window.__REMOTE;
    if (!d.parts) { d.parts = a.args.partes.map(p => ({ idx: p.idx, titulo: p.titulo, instrucao: p.instrucao, arquivos: p.arquivos, on: true })); d.engine = a.args.engine; }
    const list = h('div', { class: 'orq-card-list' });
    const send_ = h('button', { class: 'ask-send', 'data-autofocus': '', 'data-help': 'cartao-dividir' });
    const syncBtn = () => { const n = d.parts.filter(p => p.on).length; send_.textContent = n ? `Criar ${n} ${n === 1 ? 'tarefa' : 'tarefas'}` : 'Nenhuma parte'; send_.disabled = !n; };
    const paintList = () => {
      while (list.firstChild) list.removeChild(list.firstChild);
      d.parts.forEach((p, i) => {
        if (!p.on) return;
        list.appendChild(h('div', { class: 'orq-card-part' },
          h('div', { class: 'orq-card-row' }, h('span', { class: 'orq-n', text: String(i + 1) }),
            h('input', { class: 'ask-geral', maxlength: '60', value: p.titulo, disabled: remote, oninput: (e) => { p.titulo = e.target.value; } }),
            remote ? null : h('button', { class: 'ask-ghost', title: 'Tirar esta parte da divisão', 'data-help': 'Tira esta parte: nada é criado para ela.', onclick: () => { p.on = false; paintList(); syncBtn(); } }, '✕')),
          (() => { const t = h('textarea', { class: 'ask-text', rows: '3', maxlength: '2000', disabled: remote, oninput: (e) => { p.instrucao = e.target.value; } }); t.value = p.instrucao; return t; })(),
          p.arquivos.length ? h('div', { class: 'muted small mono', text: `Arquivos prováveis: ${p.arquivos.join(', ')}` }) : null));
      });
    };
    paintList(); syncBtn();
    const eng = a.args.engines || [];
    const sel = eng.length > 1 && !remote ? h('select', { class: 'ask-geral', onchange: (e) => { d.engine = e.target.value; } }, eng.map(x => h('option', { value: x.id, selected: x.id === d.engine, text: x.label }))) : null;
    const enterTxt = a.args.nivel === 'iniciante' ? 'A instrução de cada parte fica colada no terminal dela: você confere e aperta Enter para começar.' : 'A instrução de cada parte é enviada com Enter e a IA começa sozinha.';
    const body = [h('div', { class: 'ask-q', text: `A IA propôs dividir "${a.args.titulo}" em partes que rodam ao mesmo tempo, cada uma numa cópia separada de "${a.args.projeto.nome}". Edite, tire o que não quiser e aprove. Cabem até ${a.args.livre} agora.` }),
      list, sel ? h('label', { class: 'ask-field' }, h('span', { text: 'IA de cada parte' }), sel) : null,
      h('div', { class: 'muted small', text: `${enterTxt} Juntar cada parte é com você, depois, no painel "Dividida". Nada vai para a internet.` }),
      remote ? h('div', { class: 'muted small', text: `Confirme no ${T.host}: criar as cópias e abrir as IAs não se faz pelo celular.` }) : null];
    send_.addEventListener('click', () => send(a, { acao: 'confirmar', engine: d.engine, partes: d.parts.filter(p => p.on).map(p => ({ idx: p.idx, titulo: p.titulo, instrucao: p.instrucao })) }, el));
    const foot = [h('span', { class: 'grow' }),
      h('button', { class: 'ask-ghost', 'data-help': 'Não cria nada e a conversa continua.', onclick: () => send(a, { acao: 'recusar' }, el) }, 'Agora não'),
      remote ? null : send_];
    el = shell(a, more, 'Dividir em tarefas?', body, foot);
    return el;
  }
  // v1.0 orq (fim)

  window.AskUI = { init, paint, count, forTerm };
})();
