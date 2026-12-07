// IA local (servidor da rede) — tela (BP-2026-12-04-001, E5).
//  · Ajustes → "IA local (servidor)": modo (túnel SSH × endereço direto), instalar o pi, testar, modelo, limites.
//  · Terminal "IA local" (startup bancada:local…): faixa com selo do túnel, aviso de servidor ocupado, dica da 1ª resposta,
//    Desfazer (com lista de arquivos e confirmação), Ver mudanças e "Proteger com git".
// Só no computador: no celular window.bancada.localai é null e nada daqui aparece. Sem laço solto: a consulta de
// "ocupado" é um único timer de 30 s, que só existe enquanto há faixa na tela e só consulta com a janela visível.
'use strict';
(function () {
  const { h, toast, modal } = window.UI;
  const B = window.bancada;
  const clean = (e) => String((e && e.message) || e).replace(/^\[[A-Z_]+\]\s*/, '');
  const available = () => !!B.localai && !window.__REMOTE;
  const isLocal = (startup) => typeof startup === 'string' && /^bancada:local(:|$)/.test(startup);

  // pronta para abrir terminal: pi instalado e servidor configurado
  function readyOf(g) {
    if (!g || !g.config || !g.pi) return false;
    const c = g.config;
    return !!g.pi.installed && (c.mode === 'tunnel' ? !!c.host : !!c.url);
  }
  async function load() {
    if (!available()) return { ready: false, model: '' };
    try { const g = await B.localai.get(); return { ready: readyOf(g), model: (g.config && g.config.model) || '' }; }
    catch { return { ready: false, model: '' }; }
  }

  const field = (label, el, hint) => h('label', { class: 'field' }, h('span', { text: label }), el, hint ? h('span', { class: 'muted small', text: hint }) : null);

  // ---------------- Ajustes ----------------
  function settingsSection({ onSaved } = {}) {
    const box = h('div', { class: 'localai-set' });
    if (!available()) return box;
    box.append(h('p', { class: 'muted small', text: 'Usa a IA de um servidor da sua rede. Ela grava os arquivos direto no projeto; antes de cada pedido a Bancada guarda um ponto de volta.' }),
      h('p', { class: 'muted small', text: 'Pelo túnel SSH nada fica aberto na rede: entra só quem tem a chave SSH. Passo a passo em docs/IA-LOCAL.md.' }));
    const status = h('p', { class: 'small muted', text: 'Carregando…' });
    const mode = h('select', { class: 'aurora-input' }, h('option', { value: 'tunnel', text: 'Túnel SSH (recomendado)' }), h('option', { value: 'direct', text: 'Endereço direto na rede local' }));
    const host = h('input', { class: 'aurora-input', placeholder: 'ex.: meu-servidor', autocapitalize: 'off', spellcheck: 'false' });
    const port = h('input', { class: 'aurora-input', type: 'number', min: '1', max: '65535', placeholder: '8080' });
    const url = h('input', { class: 'aurora-input', placeholder: 'ex.: http://192.168.0.50:8080', autocapitalize: 'off', spellcheck: 'false' });
    const model = h('select', { class: 'aurora-input' }, h('option', { value: '', text: 'O que o servidor tiver carregado' }));
    const turns = h('input', { class: 'aurora-input', type: 'number', min: '5', max: '60' });
    const ctx = h('input', { class: 'aurora-input', type: 'number', min: '2048', max: '1048576', step: '1024' });
    const files = h('input', { type: 'checkbox' });
    const tunnelF = h('div', { class: 'localai-tunnel' },
      field('Servidor (apelido do ~/.ssh/config)', host, 'É o nome que você escreveu em "Host" no arquivo ~/.ssh/config.'),
      field('Porta no servidor', port, 'Onde a IA responde dentro do servidor (padrão 8080).'));
    const directF = h('div', { class: 'localai-direct' }, field('Endereço do servidor', url, 'Só rede local ou VPN. Fora dela, use o túnel.'));
    const sync = () => { tunnelF.classList.toggle('hidden', mode.value !== 'tunnel'); directF.classList.toggle('hidden', mode.value !== 'direct'); };
    mode.addEventListener('change', sync);

    const setModels = (list, current) => {
      while (model.firstChild) model.removeChild(model.firstChild);
      model.append(h('option', { value: '', text: 'O que o servidor tiver carregado' }));
      const ids = new Set();
      for (const m of list || []) { ids.add(m.id); model.append(h('option', { value: m.id, text: m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id })); }
      if (current && !ids.has(current)) model.append(h('option', { value: current, text: `${current} (salvo)` }));
      model.value = current || '';
    };
    const piText = (pi) => pi && pi.installed ? `✅ IA local instalada (versão ${pi.version}).` : pi && pi.installing ? 'Instalando…' : '❌ A IA local ainda não está instalada: clique em "Instalar a IA local".';
    const paintStatus = (pi) => { status.textContent = piText(pi); status.className = `small ${pi && pi.installed ? 'ok-text' : 'amber-text'}`; };

    const fill = async () => {
      try {
        const g = await B.localai.get(); const c = g.config;
        mode.value = c.mode; host.value = c.host || ''; port.value = c.remotePort; url.value = c.url || '';
        turns.value = c.maxTurns; ctx.value = c.context; files.checked = !!c.contextFiles;
        setModels([], c.model); sync(); paintStatus(g.pi);
      } catch (e) { status.textContent = clean(e); }
    };

    const install = h('button', { 'data-help': 'localai-instalar', class: 'aurora-btn aurora-btn--glass', onclick: async () => {
      if (install.disabled) return; install.disabled = true; status.className = 'small muted'; status.textContent = 'instalando… (baixa uns 30 MB; pode levar 1 minuto)';
      try { const pi = await B.localai.install(); paintStatus(pi); if (pi && pi.installed) { toast('IA local instalada'); if (onSaved) onSaved(); } }
      catch (e) { status.className = 'small amber-text'; status.textContent = `❌ ${clean(e)}`; }
      finally { install.disabled = false; }
    } }, 'Instalar a IA local');

    const result = h('div', { class: 'small' });
    const test = h('button', { 'data-help': 'localai-testar', class: 'aurora-btn aurora-btn--glass', onclick: async () => {
      if (test.disabled) return; test.disabled = true; result.className = 'small muted'; result.textContent = 'testando… (no túnel, a 1ª vez demora uns segundos)';
      try {
        // testa o que está na tela: salva antes, senão o teste usaria a configuração antiga
        await B.localai.set(read());
        const r = await B.localai.test();
        if (r.pi) paintStatus(r.pi);
        if (!r.ok) { result.className = 'small amber-text'; result.textContent = `❌ ${r.error || 'Não consegui falar com o servidor.'}`; return; }
        const state = r.busy === true ? 'ocupado agora (outra pessoa está usando)' : r.busy === false ? 'livre' : 'o servidor não informa se está ocupado';
        result.className = 'small ok-text';
        result.textContent = `✅ Servidor respondeu: ${r.models.length} modelo(s); ${state}.`;
        setModels(r.models, model.value);
      } catch (e) { result.className = 'small amber-text'; result.textContent = `❌ ${clean(e)}`; }
      finally { test.disabled = false; }
    } }, 'Testar');

    const read = () => ({ mode: mode.value, host: host.value.trim(), remotePort: Number(port.value), url: url.value.trim(), model: model.value, maxTurns: Number(turns.value), context: Number(ctx.value), contextFiles: files.checked });
    const err = h('p', { class: 'small amber-text hidden' });
    const save = h('button', { 'data-help': 'localai-salvar', class: 'aurora-btn aurora-btn--primary', onclick: async () => {
      err.classList.add('hidden');
      try { await B.localai.set(read()); toast('IA local salva'); if (onSaved) await onSaved(); }
      catch (e) { err.textContent = clean(e); err.classList.remove('hidden'); }
    } }, 'Salvar IA local');

    box.append(status, h('div', { class: 'row wrap' }, install, test), result,
      field('Como falar com o servidor', mode), tunnelF, directF,
      field('Modelo padrão', model, 'A lista aparece depois de clicar em Testar. Cada terminal pode usar o padrão.'),
      field('Limite de passos por pedido (5–60)', turns, 'Se a IA passar disso, ela para e espera você.'),
      field('Contexto do servidor (tokens)', ctx, 'O mesmo valor com que o servidor foi ligado (padrão 16384).'),
      h('label', { class: 'field check' }, files, h('span', { text: 'Ler AGENTS.md/CLAUDE.md do projeto (pode estourar o contexto)' })),
      err, h('div', { class: 'row end' }, save));
    fill();
    return box;
  }

  // ---------------- Faixa do terminal "IA local" ----------------
  const BUSY_MS = 30000;
  const ACTION = { voltar: 'volta ao que era', apagar: 'será apagado', recriar: 'será recriado' };
  let ctx = { info: () => null, openChanges: null };   // info(termId) → { startup, projectId } | null
  const bars = new Map();   // termId → { el, tun, busy, mode, git }
  let timer = 0, offTunnel = null, lastTun = null;

  const TUNNEL = { up: ['● túnel conectado', 'ok-text'], opening: ['● conectando ao servidor…', 'muted'], reconnecting: ['● reconectando…', 'amber-text'], down: ['● túnel fora do ar', 'amber-text'], off: ['● túnel desligado (abre quando você pedir)', 'muted'] };
  const hhmm = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${p(d.getHours())}:${p(d.getMinutes())}`; };

  function paintBar(b) {
    const t = b.tun;
    if (b.mode === 'direct') { b.tunEl.textContent = '● conexão direta na rede local'; b.tunEl.className = 'small muted'; }
    else if (t) {
      const [txt, cls] = TUNNEL[t.state] || TUNNEL.off;
      b.tunEl.textContent = t.state === 'down' && t.error ? `${txt}: ${t.error}` : txt; b.tunEl.className = `small ${cls}`;
    }
    b.busyEl.classList.toggle('hidden', b.busy !== true);
    b.gitEl.classList.toggle('hidden', b.git !== false);
  }

  async function refreshGit(id, b) {
    try { const c = await B.localai.checkpoints(id); b.git = !!c.git; } catch { b.git = null; }
    paintBar(b);
  }

  // abre o diálogo do Desfazer: lista de arquivos antes, confirmação depois. Pontos anteriores na lista, se houver.
  async function undoDialog(id, b) {
    let cps = { list: [] }; try { cps = await B.localai.checkpoints(id); } catch {}
    if (cps.git === false) { toast('Esta pasta não tem git: o Desfazer não funciona.', 4000); return; }
    let prev; try { prev = await B.localai.undoPreview(id, null); } catch (e) { toast(clean(e), 4000); return; }
    modal((card, close) => {
      const point = h('select', { class: 'aurora-input' }, (cps.list || []).map((c, i) => h('option', { value: i === 0 ? '' : c.ref, text: `${hhmm(c.at)} · ${c.kind === 'desfazer' ? 'antes de desfazer (refazer)' : 'antes do pedido'}${i === 0 ? ' · o mais recente' : ''}` })));
      const listBox = h('div', { class: 'localai-files', style: { maxHeight: '240px', overflowY: 'auto' } });
      const note = h('p', { class: 'muted small' });
      const go = h('button', { 'data-help': 'localai-desfazer', class: 'aurora-btn aurora-btn--primary' }, 'Desfazer');
      const paintList = (r) => {
        while (listBox.firstChild) listBox.removeChild(listBox.firstChild);
        const files = (r && r.files) || [];
        if (!files.length) listBox.append(h('p', { class: 'small muted', text: 'Nenhum arquivo mudou desde esse ponto.' }));
        for (const f of files) listBox.append(h('div', { class: 'small row' }, h('span', { class: 'muted', text: ACTION[f.action] || f.action }), h('code', { text: f.path })));
        note.textContent = r && r.truncated ? 'A lista mostra só os primeiros arquivos; o Desfazer vale para todos.' : '';
        go.disabled = !files.length;
      };
      paintList(prev);
      point.addEventListener('change', async () => {
        try { paintList(await B.localai.undoPreview(id, point.value || null)); } catch (e) { toast(clean(e), 4000); }
      });
      go.addEventListener('click', async () => {
        if (go.disabled) return; go.disabled = true;
        try {
          const r = await B.localai.undo(id, point.value || null);
          close();
          toast(`Voltou ${r.restored} arquivos, apagou ${r.deleted}. Para refazer: Desfazer de novo escolhendo o ponto 'antes de desfazer'.`, 8000);
          refreshGit(id, b);
        } catch (e) { toast(clean(e), 5000); go.disabled = false; }
      });
      card.append(h('h2', { text: 'Desfazer o que a IA local fez' }),
        h('p', { class: 'small', text: 'Estes arquivos vão mudar para ficar como estavam no ponto escolhido. O estado de agora também fica guardado, então dá para refazer.' }),
        (cps.list || []).length > 1 ? h('label', { class: 'field' }, h('span', { text: 'Voltar para' }), point) : null,
        listBox, note,
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Cancelar'), go));
    });
  }

  function buildBar(id, info) {
    const b = { tun: lastTun, busy: null, mode: 'tunnel', git: null };
    b.tunEl = h('span', { class: 'small muted', 'aria-live': 'polite' });
    b.busyEl = h('span', { class: 'small amber-text hidden', text: 'Outra pessoa está usando a IA agora; a resposta começa quando ela terminar.' });
    const undo = h('button', { 'data-help': 'localai-desfazer', class: 'aurora-btn aurora-btn--glass sm', onclick: () => { if (undo.disabled) return; undo.disabled = true; undoDialog(id, b).finally(() => { undo.disabled = false; }); } }, 'Desfazer o que a IA local fez');
    const changes = ctx.openChanges ? h('button', { 'data-help': 'mudou-ver', class: 'aurora-btn aurora-btn--glass sm', onclick: () => ctx.openChanges(info.projectId) }, 'Ver mudanças') : null;
    const protect = h('button', { 'data-help': 'localai-proteger', class: 'aurora-btn aurora-btn--glass sm', onclick: async () => {
      if (protect.disabled) return; protect.disabled = true;
      try { await B.localai.protect(id); toast('Pasta protegida com git (só neste computador, sem enviar nada).'); } catch (e) { toast(clean(e), 5000); }
      protect.disabled = false; refreshGit(id, b);
    } }, 'Proteger com git');
    b.gitEl = h('div', { class: 'row wrap hidden' }, h('span', { class: 'small amber-text', text: 'Esta pasta não tem git: o Desfazer não funciona.' }), protect);
    b.el = h('div', { class: 'loc-bar', style: { padding: '4px 10px', display: 'flex', flexDirection: 'column', gap: '4px', flex: 'none' } },
      h('div', { class: 'row wrap' }, b.tunEl, b.busyEl, h('span', { style: { flex: '1' } }), changes, undo),
      h('div', { class: 'muted small', text: 'A 1ª resposta pode levar 1–3 min; as seguintes são rápidas. Confira as mudanças, não o resumo da IA.' }),
      b.gitEl);
    return b;
  }

  async function pollBusy() {
    if (document.visibilityState !== 'visible' || !B.localai) return;
    for (const [id, b] of bars) {
      if (!b.el.isConnected) { bars.delete(id); continue; }
      if (!b.el.offsetParent) continue;   // terminal fora da tela: não consulta
      try { const r = await B.localai.busy(); b.busy = r && r.busy === true ? true : r && r.busy === false ? false : null; } catch { b.busy = null; }
      paintBar(b);
    }
    if (!bars.size) stopTimer();
  }
  function stopTimer() { if (timer) clearInterval(timer); timer = 0; }

  // chamada depois que os painéis são desenhados (renderPanes): põe a faixa nos terminais "IA local"
  function paint() {
    if (!available()) return;
    for (const [id, b] of bars) if (!b.el.isConnected) bars.delete(id);
    for (const pane of document.querySelectorAll('#terms .pane')) {
      const id = pane.dataset.id; const info = ctx.info(id);
      if (!info || !isLocal(info.startup)) continue;
      if (pane.querySelector(':scope > .loc-bar')) continue;
      const b = buildBar(id, info);
      bars.set(id, b);
      const head = pane.querySelector(':scope > .pane-head');
      if (head) head.after(b.el); else pane.prepend(b.el);
      B.localai.get().then((g) => { b.mode = g.config.mode; if (g.tunnel) { b.tun = g.tunnel; lastTun = g.tunnel; } paintBar(b); }).catch(() => {});
      refreshGit(id, b);
      B.localai.busy().then((r) => { b.busy = r && r.busy === true ? true : r && r.busy === false ? false : null; paintBar(b); }).catch(() => {});   // ao abrir
    }
    if (bars.size && !timer) timer = setInterval(pollBusy, BUSY_MS);
  }

  function init(c) {
    ctx = { ...ctx, ...c };
    if (!available() || offTunnel) return;
    offTunnel = B.localai.onTunnel((st) => { lastTun = st; for (const b of bars.values()) { b.tun = st; paintBar(b); } });
  }

  window.LocalAIUI = { available, isLocal, load, settingsSection, init, paint };
})();
