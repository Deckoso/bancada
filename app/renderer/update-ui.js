// Atualização (v0.8 + v0.9): "Buscar atualizações" à vista (topo dos Ajustes, menu do app, bandeja) com o cartão que explica
// cada estado em linguagem de leigo; aviso persistente "Atualização pronta — Atualizar agora" na lateral; e a seção
// "Atualização" dos Ajustes (ligar/desligar a checagem diária). Quem baixa, confere e troca é o processo principal
// (app/main/updater.js); aqui só se mostra e se pede. Nada no celular.
'use strict';
(function () {
  const { h, toast, modal, T } = window.UI;
  const B = window.bancada;
  const clean = (e) => String((e && e.message) || e).replace(/^\[[A-Z_]+\]\s*/, '');
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  let last = null;
  const paints = new Set();   // quem está na tela agora (cartão, topo dos Ajustes, seção); sai sozinho quando desconecta

  // o que dizer e o que fazer em cada estado. tone: ok | warn | '' · action: install | releases | null
  function describe(st) {
    if (!st) return { text: '', tone: '', busy: false, action: null };
    const v = st.version || 'nova';
    switch (st.state) {
      case 'dev': return { text: 'Modo de desenvolvimento: a atualização automática fica desligada.', tone: '', busy: false, action: null };
      case 'checking': return { text: 'Procurando versão nova…', tone: '', busy: true, action: null };
      case 'downloading': return { text: `Versão nova ${v} encontrada — baixando${st.pct != null ? ` ${st.pct}%` : '…'}`, tone: '', busy: true, pct: st.pct, action: null };
      case 'ready': return { text: `Pronta! A versão ${v} já foi baixada e conferida. Ao clicar em Atualizar agora, a Bancada fecha, instala e abre sozinha em poucos segundos. Seus projetos e ajustes continuam.${st.warning ? ` ${st.warning}` : ''}`, tone: st.warning ? 'warn' : 'ok', busy: false, action: 'install' };
      case 'none': return { text: `Você já tem a versão mais nova (${st.current}).`, tone: 'ok', busy: false, action: null };
      // M-1: o que se baixa à mão NÃO passa por conferência nenhuma da Bancada; o único apoio é o SHA-512 do manifesto assinado (se houver)
      case 'manual': return { text: `Esta cópia da Bancada não consegue se atualizar sozinha (foi instalada de um jeito diferente do instalador oficial). Dá para baixar a versão nova na página oficial e instalar por cima (seus projetos continuam), mas atenção: a Bancada NÃO confere o que você baixa por lá.${st.signed && st.signed.sha512 ? ` Para conferir você mesmo, o arquivo ${st.signed.name} da versão ${st.signed.version} tem de ter este SHA-512 (do manifesto assinado): ${st.signed.sha512}` : ' Não foi possível obter o código SHA-512 assinado para você comparar; se tiver dúvida, peça ao suporte.'}`, tone: 'warn', busy: false, action: 'releases' };
      case 'error': {
        switch (st.kind) {
          case 'offline': return { text: 'Sem internet agora. Conecte-se e clique em Buscar atualizações de novo.', tone: 'warn', busy: false, action: null };
          // M-1: sem "baixe à mão": quem consegue mexer na página das versões poderia deixar ali um arquivo que a Bancada não confere
          case 'github': return { text: 'O GitHub (onde ficam as versões) não respondeu ou a versão não está lá. Tente de novo daqui a pouco. Se continuar, avise o suporte; não baixe a Bancada de outro lugar.', tone: 'warn', busy: false, action: null };
          case 'seguranca': return { text: 'A conferência de segurança falhou, então não é seguro instalar esta atualização. Nada foi instalado e o arquivo foi descartado. Avise o suporte.', tone: 'warn', busy: false, action: null };
          default: return { text: `Não deu para procurar agora: ${st.error || 'tente de novo'}.`, tone: 'warn', busy: false, action: null };
        }
      }
      default: return { text: `Versão ${st.current}. Clique em Buscar atualizações para ver se há uma nova.`, tone: '', busy: false, action: null };
    }
  }
  // texto curto (lista/lateral)
  function line(st) { return describe(st).text; }
  const when = (ms) => { if (!ms) return 'nunca'; const d = new Date(ms); return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };

  // "Atualizar agora": havendo terminal aberto, pergunta antes (o processo dentro dele é encerrado)
  async function installNow() {
    try {
      let r = await B.update.installNow(false);
      if (r && r.needsConfirm) {
        const quem = r.working > 0 ? `Tem IA trabalhando em ${plural(r.working, 'terminal', 'terminais')}.` : `Tem ${plural(r.terminals, 'terminal aberto', 'terminais abertos')}.`;
        if (!confirm(`${quem}\n\nAtualizar mesmo assim? Eles serão encerrados (as conversas ficam guardadas) e a Bancada abre de novo sozinha.`)) return false;
        r = await B.update.installNow(true);
      }
      if (r && r.ok) { toast('Atualizando… a Bancada vai fechar e abrir de novo.', 6000); return true; }
      toast('Não deu para atualizar agora. Clique em Buscar atualizações e tente de novo.');
    } catch (e) { toast(clean(e)); }
    return false;
  }
  const openReleases = () => B.update.openReleases().catch((e) => toast(clean(e)));

  function pill(st) {
    const el = document.getElementById('update-note'); if (!el) return;
    const on = !!st && st.state === 'ready';
    el.classList.toggle('hidden', !on);
    el.textContent = '';
    if (!on) { el.title = ''; return; }
    el.title = `A versão ${st.version} já foi baixada e conferida. Seus projetos e ajustes continuam.`;
    el.append(h('div', { text: `Atualização pronta: versão ${st.version}` }),
      h('button', { 'data-help': 'atualizar-agora', class: 'aurora-btn aurora-btn--glass sm', onclick: installNow }, 'Atualizar agora'));
  }
  function apply(st) { last = st; pill(st); for (const p of [...paints]) { if (p.box.isConnected) { try { p(st); } catch {} } else paints.delete(p); } }

  function init() {
    if (!B.update || window.__REMOTE) return;
    B.update.onChanged(apply);
    B.update.status().then(apply).catch(() => {});
    // menu do app / bandeja → "Buscar atualizações…"
    if (B.update.onOpen) B.update.onOpen(() => openDialog());
  }

  // procura agora (o botão fica travado enquanto procura/baixa); o resultado chega por onChanged e por aqui
  async function checkNow() { try { apply(await B.update.check()); } catch (e) { toast(clean(e)); } }

  // botões comuns: Buscar / Atualizar agora / Abrir a página (só os que valem para o estado)
  function actionRow(st, { withClose } = {}) {
    const d = describe(st);
    const kids = [];
    if (d.action === 'install') kids.push(h('button', { 'data-help': 'atualizar-agora', class: 'aurora-btn aurora-btn--primary sm', onclick: installNow }, 'Atualizar agora'));
    else kids.push(h('button', { 'data-help': 'atualizacao-procurar', class: 'aurora-btn aurora-btn--glass sm', disabled: d.busy || (st && st.state === 'dev'), onclick: checkNow }, st && st.state === 'error' ? 'Tentar de novo' : 'Buscar atualizações'));
    if (d.action === 'releases') kids.push(h('button', { 'data-help': 'abrir-versoes', class: 'aurora-btn aurora-btn--glass sm', onclick: openReleases }, 'Abrir a página das versões (sem conferência)'));
    return kids;
  }

  // cartão aberto pelo menu: já começa procurando
  function openDialog() {
    if (!B.update || window.__REMOTE) return;
    modal((c, close) => {
      const status = h('p', { 'aria-live': 'polite' });
      const bar = h('progress', { max: 100, value: 0, class: 'update-bar hidden' });
      const buttons = h('div', { class: 'row wrap' });
      const paint = (st) => {
        const d = describe(st);
        status.textContent = d.text; status.className = d.tone === 'ok' ? 'ok-text' : d.tone === 'warn' ? 'amber-text' : '';
        bar.classList.toggle('hidden', !(st && st.state === 'downloading'));
        if (st && st.state === 'downloading') bar.value = st.pct || 0;
        buttons.replaceChildren(...actionRow(st), h('button', { class: 'aurora-btn aurora-btn--text', onclick: () => close() }, 'Fechar'));
      };
      paint.box = c; paints.add(paint);
      c.append(h('h2', { text: 'Buscar atualizações' }), status, bar,
        h('p', { class: 'muted small', text: `Versão instalada: ${(last && last.current) || ''}. A versão nova vem da página oficial da Bancada no GitHub e é conferida antes de instalar.` }), buttons);
      paint(last);
      // não repete a procura se já está procurando, baixando ou pronta
      if (!last || !['checking', 'downloading', 'ready'].includes(last.state)) checkNow();
    }, { onClose: () => { for (const p of [...paints]) if (!p.box.isConnected) paints.delete(p); } });
  }

  // faixa no topo dos Ajustes: o estado de agora e o botão à vista
  function topBar() {
    const box = h('div', { class: 'update-top' });
    if (!B.update || window.__REMOTE) return box;
    const status = h('span', { class: 'small', 'aria-live': 'polite' });
    const buttons = h('div', { class: 'row wrap' });
    const paint = (st) => {
      if (!st) return;
      const d = describe(st);
      status.textContent = st.state === 'ready' ? `Atualização pronta: versão ${st.version}.` : st.state === 'idle' ? `Bancada ${st.current}` : d.text;
      status.className = `small ${d.tone === 'ok' ? 'ok-text' : d.tone === 'warn' ? 'amber-text' : ''}`;
      buttons.replaceChildren(...actionRow(st));
    };
    paint.box = box; paints.add(paint);
    box.append(h('strong', { text: 'Atualizações ' }), status, buttons);
    if (last) paint(last); else B.update.status().then(paint).catch(() => {});
    return box;
  }

  // v1.0 update (T2.2): "Voltar para a versão anterior" — só aparece disponível quando a Bancada guardou e conferiu uma cópia
  function rollbackBlock() {
    const box = h('div', { class: 'update-rollback' });
    const note = h('p', { class: 'muted small' });
    const btn = h('button', { 'data-help': 'voltar-versao', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => {
      try {
        const i = await B.updateRollback.info();
        if (!i || !i.available) { toast((i && i.reason) || 'Não há versão anterior guardada.'); return; }
        if (!confirm(`Voltar para a versão ${i.version}?\n\nA Bancada fecha, volta para a cópia guardada e abre de novo sozinha. Seus projetos e ajustes continuam. Terminais abertos serão encerrados (as conversas ficam guardadas). A atualização automática não vai oferecer de novo a versão de que você está saindo; para ela voltar, use Buscar atualizações.`)) return;
        const r = await B.updateRollback.run(true);
        if (r && r.ok) toast(`Voltando para a versão ${r.version}… a Bancada vai fechar e abrir de novo.`, 6000);
        else toast((r && r.message) || 'Não deu para voltar agora.');
      } catch (e) { toast(clean(e)); }
    } }, 'Voltar para a versão anterior');
    const paint = async () => {
      try { const i = await B.updateRollback.info(); btn.disabled = !(i && i.available); note.textContent = i && i.available ? `Há uma cópia conferida da versão ${i.version}.` : ((i && i.reason) || 'Não há versão anterior guardada.'); }
      catch { btn.disabled = true; }
    };
    paint.box = box; box.append(btn, note);
    paint(); paints.add(Object.assign((st) => { if (st && st.state !== 'checking' && st.state !== 'downloading') paint(); }, { box }));
    return box;
  }

  function settingsSection() {
    const box = h('div', { class: 'update-check' });
    if (!B.update || window.__REMOTE) { box.append(h('p', { class: 'muted small', text: 'Atualização só no computador.' })); return box; }
    const status = h('p', { class: 'small', 'aria-live': 'polite' });
    const meta = h('p', { class: 'muted small' });
    const auto = h('input', { type: 'checkbox' });
    const buttons = h('div', { class: 'row wrap' });
    const paint = (st) => {
      if (!st) return;
      const d = describe(st);
      status.textContent = d.text;
      status.className = `small ${d.tone === 'ok' ? 'ok-text' : d.tone === 'warn' ? 'amber-text' : ''}`;
      auto.checked = st.auto !== false;
      meta.textContent = `Instalada: ${st.current} · última procura: ${when(st.lastCheck)}`;
      buttons.replaceChildren(...actionRow(st));
    };
    auto.onchange = async () => { try { apply(await B.update.setAuto(auto.checked)); } catch (e) { toast(clean(e)); } };
    paint.box = box; paints.add(paint);
    box.append(status, meta,
      h('label', { class: 'field check' }, auto, h('span', { text: 'Procurar e baixar sozinha (1× por dia). Quando estiver pronta, aparece o botão Atualizar agora; se você só fechar a janela, a Bancada continua aberta na bandeja e a atualização espera.' })),
      buttons, rollbackBlock(),
      h('p', { class: 'muted small', text: T.win
        ? 'Vem da página oficial da Bancada no GitHub e é conferida (assinatura e SHA-512) antes de instalar.'
        : 'Vem da página oficial da Bancada no GitHub; antes de trocar, a Bancada confere a assinatura e o SHA-512 do app novo.' }));
    if (last) paint(last); else B.update.status().then(paint).catch(() => {});
    return box;
  }

  window.UpdateUI = { init, settingsSection, topBar, openDialog, line, describe };
})();
