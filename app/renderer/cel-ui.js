// v1.0 cel (E9): só no celular/iPad. (1) selo "N esperando você" (pedidos, perguntas, aprovações e lembretes) com vibração quando
// chega coisa nova; (2) botão "Pedir tarefa": campo com a dica do teclado ("toque no microfone do teclado para ditar"), escolha
// do projeto ou "a Conversa Simples decide", e a tarefa é COLADA no terminal. Sem Enter no nível iniciante; no intermediário,
// o botão "Enviar já" manda o Enter. Memória: um selo, um modal por vez, nada acumula (os ouvintes são registrados uma vez).
'use strict';
(function () {
  const { h, clear, toast, modal } = window.UI;
  const B = window.bancada;
  const MAX = 2000;
  let opts = {};
  let last = 0;
  let firedLembretes = 0;
  let started = false;

  // texto do campo → uma linha só (o ditado do teclado às vezes devolve quebra de linha); o servidor ainda confere tudo
  const oneLine = (s) => String(s || '').replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();

  function total() {
    const a = window.AskUI ? window.AskUI.count() : 0;
    const p = window.PermUI ? window.PermUI.count() : 0;
    return a + p + firedLembretes;
  }

  function paintSelo() {
    const n = total();
    let el = document.getElementById('cel-selo');
    const base = document.title.replace(/^\(\d+\) /, '');
    document.title = n ? `(${n}) ${base}` : base;
    if (!n) { if (el) el.remove(); last = 0; return; }
    if (!el) {
      el = h('button', { id: 'cel-selo', class: 'cel-selo', 'data-help': 'Mostra quantas coisas estão esperando por você: pedidos de permissão, perguntas, aprovações e lembretes. Toque para ver a lista.', onclick: () => { const b = document.getElementById('m-attn-btn'); if (b) b.click(); } });
      document.body.appendChild(el);
    }
    el.textContent = n === 1 ? '1 esperando você' : `${n} esperando você`;
    // vibra só quando chega coisa nova (nunca em loop): Vibration API quando o aparelho tem (iPhone/Safari não tem)
    if (n > last) { try { if (navigator.vibrate) navigator.vibrate([60, 40, 60]); } catch {} }
    last = n;
  }

  async function refreshLembretes() {
    try { const l = await B.lembretes.list({}); firedLembretes = (l || []).filter(x => x.estado === 'disparado').length; } catch {}
    paintSelo();
  }

  async function openPedir() {
    let level = null; let projects = [];
    try { level = (await B.settings.get()).level; } catch {}
    try { projects = (await B.projects.list()).filter(p => !p.deleted && p.id !== 'inbox'); } catch {}
    modal((c, close) => {
      const sel = h('select', { class: 'aurora-input', 'aria-label': 'Onde colar' },
        h('option', { value: '', text: 'A Conversa Simples decide' }),
        ...projects.map(p => h('option', { value: p.id, text: p.name })));
      const input = h('input', { class: 'aurora-input', maxlength: String(MAX), placeholder: 'Ex.: arruma o botão de entrar da tela inicial', autocomplete: 'off', autocapitalize: 'sentences', 'aria-label': 'A tarefa' });
      const msg = h('p', { class: 'muted small', text: 'Dica: toque no microfone do teclado do celular para ditar.' });
      const run = async (enter) => {
        const text = oneLine(input.value);
        if (!text) { msg.textContent = 'Escreva ou dite a tarefa.'; return; }
        for (const b of c.querySelectorAll('button')) b.disabled = true;
        msg.textContent = 'Colando no terminal… (se a IA ainda não estava aberta, pode levar alguns segundos)';
        try {
          const r = await B.cel.pedirTarefa({ text, projectId: sel.value || null, enter: !!enter });
          close();
          toast(r.enter ? 'Enviado para a IA.' : 'Colei no terminal. Confira e toque em ⏎ para mandar.', 7000);
          if (opts.goTerm) opts.goTerm(r.projectId, r.termId);
        } catch (e) {
          for (const b of c.querySelectorAll('button')) b.disabled = false;
          msg.textContent = String(e.message || e).replace(/^\[[A-Z_]+\]\s*/, '');
        }
      };
      const row = h('div', { class: 'row wrap' },
        h('button', { class: 'aurora-btn aurora-btn--primary sm', 'data-help': 'Cola a tarefa no terminal da IA, sem apertar Enter. Você confere e toca em ⏎ quando quiser mandar.', onclick: () => run(false) }, 'Colar no terminal'),
        // "Enviar já" (com Enter) só existe no nível intermediário; o servidor também recusa Enter no iniciante
        level === 'intermediario' ? h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'Cola a tarefa e já aperta Enter: a IA começa na hora. Use quando tiver certeza do que escreveu.', onclick: () => run(true) }, 'Enviar já') : null,
        h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: close }, 'Cancelar'));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(false); } });   // Enter do teclado = só colar
      c.append(h('h3', { text: 'Pedir tarefa' }), h('label', { class: 'field' }, h('span', { text: 'Onde' }), sel), h('label', { class: 'field' }, h('span', { text: 'O que fazer' }), input), msg, row);
      setTimeout(() => input.focus(), 50);
    });
  }

  function init(o) {
    if (started || !window.__REMOTE || !B.cel) return;
    started = true; opts = o || {};
    const bar = document.querySelector('.m-bar');
    if (bar) bar.insertBefore(h('button', { class: 'mini m-only', id: 'm-pedir-btn', 'data-help': 'Escreva ou dite uma tarefa e ela é colada no terminal da IA.', onclick: openPedir }, '✎ Pedir tarefa'), document.getElementById('m-panel-btn'));
    if (B.asks) B.asks.onChanged(() => setTimeout(paintSelo, 0));
    if (B.perm) B.perm.onChanged(() => setTimeout(paintSelo, 0));
    if (B.retomar) { B.retomar.onDisparou(() => refreshLembretes()); B.retomar.onChanged(() => refreshLembretes()); }
    refreshLembretes();
  }

  window.CelUI = { init, total, oneLine, openPedir };
})();
