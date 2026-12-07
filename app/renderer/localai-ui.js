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

    const install = h('button', { class: 'aurora-btn aurora-btn--glass', onclick: async () => {
      if (install.disabled) return; install.disabled = true; status.className = 'small muted'; status.textContent = 'instalando… (baixa uns 30 MB; pode levar 1 minuto)';
      try { const pi = await B.localai.install(); paintStatus(pi); if (pi && pi.installed) { toast('IA local instalada'); if (onSaved) onSaved(); } }
      catch (e) { status.className = 'small amber-text'; status.textContent = `❌ ${clean(e)}`; }
      finally { install.disabled = false; }
    } }, 'Instalar a IA local');

    const result = h('div', { class: 'small' });
    const test = h('button', { class: 'aurora-btn aurora-btn--glass', onclick: async () => {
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
    const save = h('button', { class: 'aurora-btn aurora-btn--primary', onclick: async () => {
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

  window.LocalAIUI = { available, isLocal, load, settingsSection };
})();
