// Retomar (v1.0, E7): cartão "onde parei em 3 linhas", aba "Decisões" (com busca) e lembretes com hora (campo + atalho).
// O texto vem dos dados: sempre por textContent (h() faz isso). Memória: um cartão, um modal, um temporizador de busca por vez.
'use strict';
(function () {
  const { h, clear, toast, modal } = window.UI;
  const B = window.bancada;
  const REMOTE = !!window.__REMOTE;
  const T = window.UI.T;
  let opts = {};
  let ondeSeq = 0;
  let curOnde = null;   // projeto do cartão "onde parei" montado
  let firedCount = 0;
  let decReload = null;   // recarrega a aba Decisões aberta (um só: sem acumular ouvintes)

  const when = (ts) => { try { return new Date(ts).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

  function init(o) {
    opts = o || {};
    if (!B.retomar) return;
    // um lembrete venceu: aviso na tela (o aviso do sistema vem do processo principal)
    B.retomar.onDisparou((list) => {
      const l = Array.isArray(list) ? list : []; if (!l.length) return;
      firedCount += l.length;
      toast(l.length === 1 ? `⏰ Lembrete: ${l[0].texto}` : `⏰ ${l.length} lembretes venceram`, 9000);
      try { if (navigator.vibrate && REMOTE) navigator.vibrate([80, 60, 80]); } catch {}
      paintBadge();
    });
    // o cartão "onde parei" e o cartão do terminal são a MESMA proposta (approvals): aprovou num, some do outro
    if (B.approvals) B.approvals.onChanged(() => { if (curOnde && document.getElementById('onde-parei')) mountOnde(curOnde); });
    B.retomar.onChanged(() => { paintBadge(); if (document.getElementById('lem-list')) fillLembretes(); if (decReload) decReload(); });
    paintBadge();
  }

  // ---------------- T7.1: onde parei em 3 linhas ----------------
  const avisos = () => { if (window.AvisosUI) window.AvisosUI.refresh(); };   // 1.0.2: o cartão mora na seção Avisos do painel direito
  function unmountOnde() { ondeSeq++; curOnde = null; const el = document.getElementById('onde-parei'); if (el) el.remove(); avisos(); }

  async function mountOnde(pid) {
    const seq = ++ondeSeq; curOnde = pid || null;
    const old = document.getElementById('onde-parei'); if (old) old.remove();
    avisos();
    if (!pid || !B.retomar) return;
    let r = null;
    try { r = await B.retomar.onde(pid); } catch { return; }
    if (seq !== ondeSeq || !r || r.fechado || r.vazio) return;     // trocou de projeto enquanto esperava / já fechou hoje / sem nada a dizer
    const host = document.getElementById('avisos-onde'); if (!host) return;
    const close = () => { const el = document.getElementById('onde-parei'); if (el) el.remove(); avisos(); B.retomar.ondeFechar(pid).catch(() => {}); };
    const el = h('div', { id: 'onde-parei', class: 'onde-card aurora-glass' },
      h('div', { class: 'onde-head' }, h('b', { text: `Onde você parou em ${r.nome}` }), h('span', { class: 'grow' }),
        h('button', { class: 'onde-x', 'data-help': 'onde-fechar', title: 'Fechar por hoje', onclick: close }, '×')),
      r.linhas.map((l) => h('div', { class: 'onde-line' }, h('span', { class: 'onde-k', text: l.rotulo }), h('span', { class: 'onde-t', text: l.texto }))),
      r.precisaAprovar ? h('div', { class: 'onde-ai' },
        h('span', { class: 'muted small', text: 'Parte deste resumo foi escrita pela IA. Ela só entra no que o Claude já sabe ao abrir o projeto se você aprovar. É exatamente isto que vai:' }),
        (r.aprovar || []).map((a) => h('div', { class: 'onde-line' }, h('span', { class: 'onde-k', text: a.rotulo }), h('span', { class: 'onde-t onde-full', text: a.texto }))),
        h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'onde-aprovar', onclick: async (e) => { e.target.disabled = true; try { const vistos = {}; for (const a of (r.aprovar || [])) vistos[a.campo] = a.texto; await B.retomar.ondeAprovar(pid, vistos); toast('Pronto: o Claude abre sabendo disso.'); close(); } catch (err) { e.target.disabled = false; toast(err.message); } } }, 'Usar no contexto')) : null);
    host.appendChild(el);
    avisos();
  }

  // ---------------- T7.2: aba Decisões ----------------
  function renderDecisoes(host, project) {
    clear(host); host.classList.add('dec-panel');
    const list = h('div', { class: 'dec-list' });
    let timer = null; let seq = 0;
    const search = h('input', { class: 'aurora-input', placeholder: 'Buscar nas decisões…', maxlength: '80', 'data-help': 'decisoes-busca',
      oninput: () => { clearTimeout(timer); timer = setTimeout(load, 200); } });
    async function load() {
      const my = ++seq; let rows = [];
      try { rows = await B.decisoes.list({ projeto: project.id, busca: search.value }); } catch (e) { toast(e.message); return; }
      if (my !== seq) return;
      clear(list);
      if (!rows.length) { list.appendChild(h('p', { class: 'muted small', text: search.value ? 'Nenhuma decisão com essa busca.' : 'Nenhuma decisão guardada ainda. Quando a IA propuser uma, ela aparece num cartão para você aprovar.' })); return; }
      for (const r of rows) {
        list.appendChild(h('div', { class: 'dec-row' },
          h('div', { class: 'dec-t', text: r.texto }),
          r.porque ? h('div', { class: 'dec-why', text: `Porquê: ${r.porque}` }) : null,
          h('div', { class: 'dec-meta muted small' }, `${when(r.quando)}${r.origem === 'ia' ? ' · proposta pela IA, aprovada por você' : ' · escrita por você'}`,
            !REMOTE && B.decisoes.apagar ? h('button', { class: 'dec-del', 'data-help': 'decisao-apagar', title: 'Tirar da lista (o DECISOES.md guarda o histórico)', onclick: async () => { try { await B.decisoes.apagar(r.id); load(); } catch (e) { toast(e.message); } } }, 'tirar') : null)));
      }
    }
    const parts = [h('div', { class: 'muted small', text: 'Decisões aprovadas por você. A IA também as lê ao abrir o projeto.' }), search, list];
    if (!REMOTE && B.decisoes.criar) {
      const t = h('input', { class: 'aurora-input', placeholder: 'Uma decisão nova (frase curta)', maxlength: '300' });
      const w = h('input', { class: 'aurora-input', placeholder: 'Porquê (opcional)', maxlength: '600' });
      const add = h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'decisao-registrar', onclick: async () => {
        if (!t.value.trim()) { toast('Escreva a decisão.'); return; }
        add.disabled = true;
        try { const r = await B.decisoes.criar({ texto: t.value, porque: w.value, projeto: project.id }); t.value = ''; w.value = ''; toast(r.arquivo ? 'Guardada no DECISOES.md do projeto.' : 'Guardada (este projeto não tem pasta para o DECISOES.md).'); load(); }
        catch (e) { toast(e.message); } finally { add.disabled = false; }
      } }, 'Registrar decisão');
      parts.push(h('div', { class: 'dec-new' }, t, w, add));
    }
    host.appendChild(h('div', { class: 'dec-wrap' }, parts));
    decReload = () => { if (document.body.contains(list)) load(); else decReload = null; };
    load();
  }

  // ---------------- T7.3: lembretes com hora ----------------
  function paintBadge() {
    const b = document.getElementById('btn-lembrar'); if (!b) return;
    B.lembretes.list({}).then((l) => {
      const n = (l || []).filter(x => x.estado === 'disparado').length; firedCount = n;
      b.classList.toggle('has-fired', n > 0);
      b.textContent = n ? `⏰ Lembretes · ${n}` : '⏰ Lembrar';
    }).catch(() => {});
  }
  // botão do cabeçalho do projeto (app.js põe no head)
  function lembrarButton(project) {
    setTimeout(paintBadge, 0);
    return h('button', { id: 'btn-lembrar', class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'lembrar', title: `Lembrar de algo numa hora (${T.win ? 'Ctrl+Shift+L' : '⌘⇧L'})`, onclick: () => openLembretes(project) }, '⏰ Lembrar');
  }

  let fillLembretes = () => {};
  function openLembretes(project) {
    if (!B.lembretes) return;
    const pid = project && project.id ? project.id : 'inbox';
    modal((c, close) => {
      c.classList.add('wide');
      const input = h('input', { class: 'aurora-input', placeholder: 'Ex.: amanhã às 10h testar o login', maxlength: '300', 'data-autofocus': '' });
      const preview = h('div', { class: 'lem-prev muted small', text: 'Escreva quando e do que lembrar: "daqui 2 horas ligar", "sexta 15h enviar a proposta".' });
      const go = h('button', { class: 'aurora-btn aurora-btn--primary sm', 'data-help': 'lembrar-criar', disabled: '' }, 'Lembrar');
      const list = h('div', { id: 'lem-list', class: 'lem-list' });
      let cur = null; let timer = null; let seq = 0;
      const ask = async () => {
        const my = ++seq; const txt = input.value;
        if (!txt.trim()) { cur = null; go.disabled = true; preview.className = 'lem-prev muted small'; preview.textContent = 'Escreva quando e do que lembrar: "daqui 2 horas ligar", "sexta 15h enviar a proposta".'; return; }
        let r; try { r = await B.lembretes.parse(txt); } catch (e) { return; }
        if (my !== seq) return;
        cur = r && r.ok ? r : null;
        if (!cur) { go.disabled = true; preview.className = 'lem-prev warn small'; preview.textContent = 'Não entendi a hora. Tente "amanhã às 10h", "daqui 2 horas" ou "sexta 15h".'; return; }
        const what = cur.texto || '';
        go.disabled = !what;
        preview.className = `lem-prev small ${cur.ambiguo ? 'warn' : ''}`;
        preview.textContent = `Vou avisar: ${cur.entendido}${what ? ` — ${what}` : ' — falta dizer do que lembrar'}${cur.ambiguo ? `. Confira a data (${cur.motivo}).` : ''}`;
      };
      input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(ask, 180); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !go.disabled) go.click(); });
      go.addEventListener('click', async () => {
        if (!cur || !cur.texto) return;
        go.disabled = true;
        try { await B.lembretes.criar({ texto: cur.texto, projeto: pid, at: cur.at }); toast(`Combinado: ${cur.entendido}`); input.value = ''; cur = null; preview.textContent = ''; fillLembretes(); paintBadge(); }
        catch (e) { toast(e.message); go.disabled = false; }
      });
      fillLembretes = async () => {
        let rows = []; try { rows = await B.lembretes.list({}); } catch { return; }
        const box = document.getElementById('lem-list'); if (!box) return;
        clear(box);
        if (!rows.length) { box.appendChild(h('p', { class: 'muted small', text: 'Nenhum lembrete marcado.' })); return; }
        for (const r of rows) {
          const fired = r.estado === 'disparado';
          box.appendChild(h('div', { class: `lem-row ${fired ? 'fired' : ''}` },
            h('div', { class: 'lem-t' }, h('b', { text: r.texto }), h('span', { class: 'muted small', text: ` ${fired ? (r.atrasado ? 'venceu com a Bancada fechada · ' : 'venceu · ') : ''}${when(r.quando)}${r.projeto_nome ? ' · ' + r.projeto_nome : ''}` })),
            h('div', { class: 'lem-btns' },
              h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'lembrete-feito', onclick: async () => { try { await B.lembretes.feito(r.id); } catch (e) { toast(e.message); } } }, 'Feito'),
              h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'lembrete-adiar', onclick: async () => { try { await B.lembretes.adiar(r.id, '1h'); } catch (e) { toast(e.message); } } }, '+1 h'),
              h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'lembrete-adiar', onclick: async () => { try { await B.lembretes.adiar(r.id, 'amanha'); } catch (e) { toast(e.message); } } }, 'Amanhã 9h'),
              !REMOTE && B.lembretes.apagar ? h('button', { class: 'aurora-btn aurora-btn--text sm', 'data-help': 'lembrete-apagar', onclick: async () => { try { await B.lembretes.apagar(r.id); } catch (e) { toast(e.message); } } }, 'Apagar') : null)));
        }
      };
      c.append(h('h2', { text: 'Lembretes' }),
        h('div', { class: 'lem-new' }, input, go), preview,
        h('div', { class: 'lem-sub muted small', text: 'Marcados' }), list,
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Fechar')));
      fillLembretes();
      setTimeout(() => { try { input.focus(); } catch {} }, 30);
    }, { onClose: () => { fillLembretes = () => {}; } });
  }

  window.RetomarUI = { init, mountOnde, unmountOnde, renderDecisoes, lembrarButton, openLembretes, paintBadge };
})();
