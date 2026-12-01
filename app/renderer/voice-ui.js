// Voz → texto no terminal (v0.8, E6; v0.9, E2: áudio com trava). Botão 🎤 no cabeçalho de cada painel de terminal:
//  · segurar = grava; soltar = transcreve · toque rápido = liga e TRAVA (toque de novo = transcreve) · Esc cancela
//  · v0.9: segurando, arrastar ≥ 60 px para CIMA trava (cadeado fecha; pode soltar) e ≥ 100 px para a ESQUERDA cancela
//    (lixeira). Travado: barra com cronômetro, onda do nível, Enviar e Descartar. O gesto é a máquina pura de voice-gesture.js.
//  · atalho T.voiceKey: segurar grava; ↑ trava; Esc cancela. Teto 60 s segurando, 5 min travado (aviso aos 4:30).
// Gravação aqui na tela: getUserMedia (só áudio) → AudioContext a 16 kHz (ou reamostrado) → PCM 16 bits mono → WAV em
// memória (sem formato comprimido, sem ffmpeg) → processo principal (whisper local). O texto cai no terminal
// SEM Enter. Microfone e contexto de áudio são soltos no fim de toda gravação (nada fica ligado).
'use strict';
(function () {
  const { h, toast, modal, T } = window.UI;
  const B = window.bancada;
  const RATE = 16000;
  const VG = window.VoiceGesture;   // v0.9 voz: máquina de estados do gesto (voice-gesture.js, carregado antes)
  const G = VG.create();
  const MIN_S = 0.3;

  // fonte do áudio (o smoke troca por um som sintético; nunca pede o microfone de verdade)
  let synthetic = false;   // fonte trocada (smoke): sem microfone de verdade, sem aviso
  let source = () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  let opts = { currentTerm: () => null, termName: (id) => id };

  // phase: idle · starting (pedindo o microfone) · recording · sending
  const S = { phase: 'idle', term: null, downAt: 0, by: null, startAt: 0, chunks: [], n: 0, inRate: RATE, level: 0, warned: false,
    ctx: null, stream: null, src: null, node: null, tick: 0 };

  // ---------- áudio (puro: testado) ----------
  // reamostra para 16 kHz pela média das amostras de cada intervalo (filtro passa-baixa simples) — só se o contexto
  // não aceitou 16 kHz direto
  function resample(f32, inRate, outRate = RATE) {
    if (inRate === outRate) return f32;
    const ratio = inRate / outRate; const n = Math.floor(f32.length / ratio); const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * ratio), b = Math.max(a + 1, Math.floor((i + 1) * ratio));
      let s = 0; for (let j = a; j < b && j < f32.length; j++) s += f32[j];
      out[i] = s / (b - a);
    }
    return out;
  }
  function join(chunks, n) { const all = new Float32Array(n); let o = 0; for (const c of chunks) { all.set(c.subarray(0, Math.min(c.length, n - o)), o); o += c.length; if (o >= n) break; } return all; }
  function encodeWav(f32) {
    const buf = new ArrayBuffer(44 + f32.length * 2); const dv = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + f32.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, RATE, true);
    dv.setUint32(28, RATE * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, f32.length * 2, true);
    for (let i = 0; i < f32.length; i++) { const x = Math.max(-1, Math.min(1, f32[i])); dv.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
    return new Uint8Array(buf);
  }

  // ---------- indicador (um só, fixo na tela: o cabeçalho do painel é redesenhado o tempo todo) ----------
  // gravando segurando: bolinha + texto + medidor · travado (v0.9): bolinha + cronômetro + onda + Descartar + Enviar
  const WAVE_N = 24;
  let pill = null, pillTxt = null, pillBar = null, pillWave = null, waveLv = [];
  function ensurePill() {
    if (pill) return;
    pillBar = h('span', { class: 'vp-bar' }, h('i'));
    pillTxt = h('span', { class: 'vp-txt' });
    pillWave = h('span', { class: 'vp-wave', 'aria-hidden': 'true' }, Array.from({ length: WAVE_N }, () => h('i')));
    const actions = h('span', { class: 'vp-actions' },
      h('button', { class: 'vp-btn vp-discard', 'aria-label': 'Descartar a gravação', title: 'Descartar (Esc)', onclick: () => finish(false) }, 'Descartar'),
      h('button', { class: 'vp-btn vp-send', 'aria-label': 'Enviar a gravação', title: 'Transcrever e colar no terminal', onclick: () => finish(true) }, 'Enviar'));
    pill = h('div', { id: 'voice-pill', class: 'hidden', role: 'status' }, h('span', { class: 'vp-dot' }), pillTxt, pillBar, pillWave, actions);
    document.body.appendChild(pill);
  }
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  function paintPill() {
    ensurePill();
    if (S.phase === 'idle') { pill.className = 'hidden'; return; }
    const sec = S.n / S.inRate;
    const lim = VG.limits(G.state, sec);
    // aviso único aos 4:30 (mesmo com a janela escondida: é o que evita perder a fala sem saber)
    if (lim.warn && !S.warned) { S.warned = true; toast(`Faltam ${mmss(VG.LOCK_MAX_S - sec)} para o limite: a gravação é enviada sozinha aos ${mmss(VG.LOCK_MAX_S)}.`, 5000); }
    if (document.hidden) return;                       // janela escondida: nada de pintar nem animar
    pill.className = `${S.phase} g-${G.state}${lim.warn ? ' warn' : ''}`;
    const name = opts.termName(S.term) || 'terminal';
    if (S.phase === 'starting') pillTxt.textContent = 'Abrindo o microfone…';
    else if (S.phase === 'sending') pillTxt.textContent = `Transcrevendo para ${name}…`;
    else if (G.state === 'locked') pillTxt.textContent = `${mmss(sec)}${lim.warn ? ` · para em ${mmss(VG.LOCK_MAX_S - sec)}` : ''} · ${name}`;
    else pillTxt.textContent = `Gravando ${mmss(sec)} · solte para enviar · ↑ trava · ← cancela`;
    const lv = Math.min(1, S.level * 4);
    pillBar.firstChild.style.width = `${Math.round(lv * 100)}%`;
    if (G.state === 'locked' && S.phase === 'recording') paintWave(lv);
  }
  // onda: os últimos WAVE_N níveis já medidos (o mesmo S.level do medidor), uma barra por amostra
  function paintWave(lv) {
    waveLv.push(lv); if (waveLv.length > WAVE_N) waveLv.shift();
    const bars = pillWave.children; const off = WAVE_N - waveLv.length;
    for (let i = 0; i < WAVE_N; i++) bars[i].style.transform = `scaleY(${i < off ? 0.12 : Math.max(0.12, waveLv[i - off]).toFixed(2)})`;
  }
  function paintButtons() {
    for (const b of document.querySelectorAll('.pane-mic[data-id]')) {
      const mine = b.dataset.id === S.term && S.phase !== 'idle';
      b.classList.toggle('on', mine); b.classList.toggle('sending', mine && S.phase === 'sending');
    }
  }
  function paint() { paintPill(); paintButtons(); }

  // ---------- gesto na tela (v0.9): camada que segura o ponteiro + seta-guia, cadeado e lixeira ----------
  // O cabeçalho do painel é redesenhado o tempo todo, então o ponteiro é capturado numa camada própria (fixa, transparente)
  // criada no pointerdown e removida no fim do gesto. Animação 100% CSS/SVG (styles.css, "v0.9 voz").
  const SVGNS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
    for (const k of kids) el.appendChild(k);
    return el;
  }
  const lockIcon = () => svg('svg', { viewBox: '0 0 24 28', width: 22, height: 26, 'aria-hidden': 'true', class: 'vg-ico' },
    svg('path', { class: 'vg-shackle', d: 'M7.5 12V8.5a4.5 4.5 0 0 1 9 0V12', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round' }),
    svg('rect', { x: 4, y: 12, width: 16, height: 13, rx: 3.5, fill: 'currentColor' }));
  const trashIcon = () => svg('svg', { viewBox: '0 0 24 28', width: 22, height: 26, 'aria-hidden': 'true', class: 'vg-ico' },
    svg('g', { class: 'vg-lid' }, svg('rect', { x: 3, y: 5, width: 18, height: 2.6, rx: 1.3, fill: 'currentColor' }), svg('rect', { x: 9, y: 2.5, width: 6, height: 2.6, rx: 1.3, fill: 'currentColor' })),
    svg('path', { d: 'M5.5 9.5h13l-1 14.5a2 2 0 0 1-2 1.8H8.5a2 2 0 0 1-2-1.8z', fill: 'currentColor' }));
  const chevron = (d) => svg('svg', { viewBox: '0 0 24 24', width: 22, height: 22, 'aria-hidden': 'true' }, svg('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  let hud = null, hudTimer = 0;
  const clampTo = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  function openHud(e) {
    closeHud();
    const ox = e.clientX, oy = e.clientY;
    const vw = window.innerWidth || 1000;
    // os ícones ficam à vista mesmo se o botão estiver perto da borda (o gesto continua valendo 60/100 px a partir do clique)
    const lockY = Math.max(30, oy - VG.LOCK_PX), trashX = Math.max(30, ox - VG.CANCEL_PX);
    const layer = h('div', { id: 'vg-layer' },
      h('span', { class: 'vg-rail vg-rail-v', style: { left: ox + 'px', top: lockY + 'px', height: Math.max(0, oy - lockY) + 'px' } }),
      h('span', { class: 'vg-rail vg-rail-h', style: { top: oy + 'px', left: trashX + 'px', width: Math.max(0, ox - trashX) + 'px' } }),
      h('span', { class: 'vg-chev vg-chev-up', style: { left: ox + 'px', top: Math.max(8, oy - 34) + 'px' } }, chevron('M6 15l6-6 6 6')),
      h('span', { class: 'vg-chev vg-chev-left', style: { left: Math.max(8, ox - 36) + 'px', top: oy + 'px' } }, chevron('M15 6l-6 6 6 6')),
      h('span', { class: 'vg-node vg-lock', style: { left: ox + 'px', top: lockY + 'px' } }, lockIcon()),
      h('span', { class: 'vg-node vg-trash', style: { left: Math.min(trashX, vw - 30) + 'px', top: oy + 'px' } }, trashIcon()),
      h('span', { class: 'vg-dot', style: { left: ox + 'px', top: oy + 'px' } }));
    layer.style.setProperty('--lk', '0'); layer.style.setProperty('--cn', '0');
    layer.addEventListener('pointermove', onPtrMove);
    layer.addEventListener('pointerup', onPtrUp);
    layer.addEventListener('pointercancel', onPtrUp);
    document.body.appendChild(layer);
    try { layer.setPointerCapture(e.pointerId); } catch {}
    hud = layer;
  }
  function paintHud() {
    if (!hud) return;
    const p = G.progress();
    hud.style.setProperty('--lk', p.lock.toFixed(3)); hud.style.setProperty('--cn', p.cancel.toFixed(3));
    hud.classList.toggle('armed', p.armed);
    hud.classList.toggle('locked', G.state === 'locked');
    hud.classList.toggle('cancelled', G.state === 'cancelled');
    const dot = hud.querySelector('.vg-dot');
    if (dot) dot.style.transform = `translate(${-clampTo(G.dx, 0, VG.CANCEL_PX + 20)}px, ${-clampTo(G.dy, 0, VG.LOCK_PX + 12)}px)`;
  }
  // fecha a camada; com atraso, o tempo do cadeado "fechar" / da lixeira "engolir" aparecer (um timer, sempre com fim)
  function closeHud(delay = 0) {
    clearTimeout(hudTimer); hudTimer = 0;
    const layer = hud;
    if (!layer) return;
    if (delay > 0) { hudTimer = setTimeout(() => closeHud(0), delay); return; }
    hud = null;
    layer.removeEventListener('pointermove', onPtrMove); layer.removeEventListener('pointerup', onPtrUp); layer.removeEventListener('pointercancel', onPtrUp);
    layer.remove();
  }
  function onPtrMove(e) {
    if (G.by !== 'pointer') return;
    const r = G.move(e.clientX, e.clientY);
    paintHud();
    if (r === 'lock') { paint(); closeHud(650); }
  }
  function onPtrUp() { if (S.by === 'pointer') release(); }

  // ---------- gravar ----------
  async function start(term, by) {
    if (S.phase !== 'idle' || !term) return;
    if (!B.voice) { toast(T.voiceRemote); return; }
    S.phase = 'starting'; S.term = term; S.by = by; S.downAt = performance.now(); S.warned = false; waveLv = []; paint();
    let st = null;
    try { st = await B.voice.status(); } catch (e) { reset(); toast(e.message); return; }
    if (!st.binary) { reset(); toast('O motor de voz não veio nesta instalação. Reinstale a Bancada.', 6000); return; }
    if (!st.model.present) { reset(); downloadModal(st); return; }
    // Mac, 1º uso: aviso sobre a permissão do microfone valer também para os terminais (segurar de novo depois)
    if (!synthetic && await window.UI.macPermNeeded()) {
      reset();
      if (await window.UI.macPermNotice('mic')) toast('Pronto. Segure o 🎤 de novo para falar.', 4000);
      return;
    }
    let stream;
    try { stream = await source(); } catch (e) { reset(); micDenied(e); return; }
    if (S.phase !== 'starting') { stream.getTracks().forEach(t => t.stop()); return; }   // cancelado enquanto pedia
    S.stream = stream;
    try {
      let ctx; try { ctx = new AudioContext({ sampleRate: RATE }); } catch { ctx = new AudioContext(); }
      S.ctx = ctx; S.inRate = ctx.sampleRate; S.chunks = []; S.n = 0;
      S.src = ctx.createMediaStreamSource(stream);
      S.node = ctx.createScriptProcessor(4096, 1, 1);
      S.node.onaudioprocess = (ev) => {
        if (S.phase !== 'recording') return;
        const d = ev.inputBuffer.getChannelData(0);
        let sum = 0; for (let i = 0; i < d.length; i += 8) sum += d[i] * d[i];
        S.level = Math.sqrt(sum / (d.length / 8));
        S.chunks.push(new Float32Array(d)); S.n += d.length;
        // teto por estado: 60 s segurando · 5 min travado (o aviso dos 4:30 sai no relógio da barra)
        const lim = VG.limits(G.state, S.n / S.inRate);
        if (lim.expired) { toast(`Gravação parou em ${mmss(lim.max)}`); finish(true); }
      };
      S.src.connect(S.node); S.node.connect(ctx.destination);   // a saída fica muda (não escrevemos nela)
      if (ctx.state === 'suspended') await ctx.resume();
    } catch (e) { teardown(); reset(); toast('Não deu para gravar: ' + e.message); return; }
    S.phase = 'recording'; S.startAt = performance.now();
    clearInterval(S.tick); S.tick = setInterval(paintPill, 120);     // um único timer, parado no fim
    document.addEventListener('keydown', onEsc, true);
    paint();
  }

  // soltar o botão/tecla (a máquina decide): segurou → envia · toque rápido → trava · armado para a esquerda → cancela
  function release() {
    if (S.phase !== 'starting' && S.phase !== 'recording') return;
    const r = G.release(performance.now() - S.downAt, S.phase === 'recording');
    if (r === 'send') finish(true);
    else if (r === 'cancel') { paintHud(); closeHud(380); finish(false); }
    else if (r === 'lock') { paintHud(); closeHud(hud ? 650 : 0); paint(); }
  }
  // apertar: parado → começa; travado → envia (toque de novo no 🎤)
  function press(term, by, ev) {
    if (S.phase === 'idle') {
      if (!term) return;
      if (!B.voice) { toast(T.voiceRemote); return; }
      G.reset(); G.press(ev ? ev.clientX : 0, ev ? ev.clientY : 0, by);
      if (by === 'pointer' && ev) openHud(ev);
      return start(term, by);
    }
    if ((S.phase === 'recording' || S.phase === 'starting') && G.state === 'locked') return finish(true);
  }

  // Esc cancela (segurando ou travado); ↑ trava quem está segurando (o gesto de teclado)
  function onEsc(e) {
    if (S.phase !== 'recording' && S.phase !== 'starting') return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    else if (e.key === 'ArrowUp' && G.state === 'holding' && G.lock()) { e.preventDefault(); e.stopPropagation(); paintHud(); closeHud(hud ? 650 : 0); paint(); }
  }

  function teardown() {
    clearInterval(S.tick); S.tick = 0;
    document.removeEventListener('keydown', onEsc, true);
    try { if (S.node) { S.node.onaudioprocess = null; S.node.disconnect(); } } catch {}
    try { if (S.src) S.src.disconnect(); } catch {}
    try { if (S.stream) S.stream.getTracks().forEach(t => t.stop()); } catch {}
    try { if (S.ctx) S.ctx.close(); } catch {}
    S.node = S.src = S.stream = S.ctx = null; S.level = 0;
  }
  function reset() { S.phase = 'idle'; S.term = null; S.by = null; S.chunks = []; S.n = 0; waveLv = []; G.reset(); if (!hudTimer) closeHud(0); paint(); }

  async function finish(send) {
    if (S.phase !== 'recording' && S.phase !== 'starting') return;
    const term = S.term;
    const wasRecording = S.phase === 'recording';
    if (send) G.send(); else G.cancel();
    const pcm = wasRecording && send ? resample(join(S.chunks, Math.min(S.n, VG.LOCK_MAX_S * S.inRate)), S.inRate) : null;
    S.chunks = []; S.n = 0;
    teardown();
    if (!send || !pcm) { reset(); if (!send) toast('Gravação cancelada'); return; }
    if (pcm.length < MIN_S * RATE) { reset(); toast('Gravação curta demais: segure o 🎤 enquanto fala'); return; }
    S.phase = 'sending'; paint();
    const t0 = performance.now();
    try {
      const r = await B.voice.transcribe(term, encodeWav(pcm));
      window.__voiceLast = { ms: Math.round(performance.now() - t0), engineMs: r.ms, seconds: r.seconds, chars: (r.text || '').length, pasted: r.pasted };
      if (!r.text) toast('Não deu para entender a gravação. Tente de novo, mais perto do microfone.', 4000);
      else if (!r.pasted) toast('O terminal não está rodando: o texto não foi colado.', 5000);
      else if (window.Terminals) window.Terminals.focus(term);
    } catch (e) {
      const code = window.UI.errCode(e);
      if (code === 'NO_MODEL') { reset(); return openDownload(); }
      toast(String(e.message).replace(/^\[[A-Z_]+\]\s*/, ''), 5000);
    }
    reset();
  }

  async function openDownload() { try { downloadModal(await B.voice.status()); } catch (e) { toast(e.message); } }

  // ---------- microfone negado ----------
  function micDenied(e) {
    const name = e && e.name;
    if (name === 'NotFoundError' || name === 'OverconstrainedError') { toast('Nenhum microfone encontrado neste computador.', 5000); return; }
    if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
      modal((c, close) => c.append(h('h2', { text: 'O microfone está bloqueado para a Bancada' }),
        h('p', { class: 'small', text: 'Para falar com a IA pelo 🎤, libere o microfone:' }),
        h('p', { class: 'small', text: T.micHelp }),
        h('p', { class: 'muted small', text: 'O áudio nunca sai do computador: vira texto aqui mesmo e é apagado.' }),
        h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--primary', onclick: close }, 'Entendi'))));
      return;
    }
    toast('Não deu para abrir o microfone: ' + ((e && e.message) || e), 5000);
  }

  // ---------- baixar o modelo ----------
  const mb = (b) => Math.round(b / 1048576 / 10) * 10;   // "≈ 550 MB"
  function downloadModal(st) {
    let off = null;
    modal((c, close) => {
      const bar = h('progress', { class: 'voice-progress', max: String(st.model.size), value: '0' });
      const info = h('p', { class: 'muted small', text: st.downloading ? 'Baixando…' : '' });
      const go = h('button', { 'data-help': 'voz-baixar', class: 'aurora-btn aurora-btn--primary' }, `Baixar voz (≈ ${mb(st.model.size)} MB)`);
      const stop = h('button', { class: 'aurora-btn aurora-btn--text', onclick: () => { B.voice.cancel().catch(() => {}); } }, 'Parar download');
      off = B.voice.onProgress((p) => {
        bar.value = p.got;
        info.textContent = p.phase === 'conferindo' ? 'Conferindo o arquivo (SHA-256)…' : p.phase === 'pronto' ? 'Pronto.' : `${Math.round(p.got / p.total * 100)}% · ${mb(p.got)} de ${mb(p.total)} MB`;
      });
      go.addEventListener('click', async () => {
        go.disabled = true; info.textContent = 'Começando…';
        try { await B.voice.download(); info.textContent = 'Pronto! Segure o 🎤 e fale. (A 1ª vez prepara o motor em segundo plano.)'; go.textContent = 'Baixado'; }
        catch (e) { go.disabled = false; info.textContent = String(e.message).replace(/^\[[A-Z_]+\]\s*/, ''); }
      });
      if (st.downloading) go.disabled = true;
      c.append(h('h2', { text: 'Voz no terminal' }),
        h('p', { class: 'small', text: `Fale e o texto aparece no terminal, sem Enter (você confere antes). Tudo acontece neste ${T.host}: o áudio não vai para a internet.` }),
        h('p', { class: 'small', text: `Antes, a Bancada precisa baixar o modelo de voz uma vez (${st.model.label}, do Hugging Face, conferido pela assinatura do arquivo). Se a internet cair, continua de onde parou.` }),
        bar, info, h('div', { class: 'row end' }, stop, h('button', { class: 'aurora-btn aurora-btn--text', onclick: close }, 'Fechar'), go));
    }, { onClose: () => { if (off) off(); } });
  }

  // ---------- Checagem (Ajustes → Voz no terminal) ----------
  // checkLine vem do app.js (mesma linha ✅/❌/• das IAs). A Checagem pronta vem do processo principal (checkup.js).
  // um ouvinte de progresso só: o da seção aberta por último; sai ao fechar os Ajustes (closeSettings) ou ao reabrir
  let settingsOff = null;
  function closeSettings() { if (settingsOff) { try { settingsOff(); } catch {} settingsOff = null; } }
  function settingsSection(checkLine) {
    const box = h('div', { class: 'voice-check' });
    if (!B.voice) { box.append(h('p', { class: 'muted small', text: `${T.voiceRemote}.` })); return box; }
    closeSettings();
    let off = null;
    const paint = async () => {
      let st; try { st = await B.voice.status(); } catch (e) { box.replaceChildren(h('p', { class: 'small amber-text', text: e.message })); return; }
      if (!box.isConnected && off) { off(); if (settingsOff === off) settingsOff = null; off = null; return; }
      const lines = (st.checkup ? st.checkup.steps : []).map(sp => checkLine(sp.fix === 'mic' ? { ...sp, hint: T.micHelp } : sp));
      const bar = st.downloading ? h('progress', { class: 'voice-progress', max: String(st.downloading.total), value: String(st.downloading.got) }) : null;
      const fixes = new Set((st.checkup ? st.checkup.steps : []).map(s => s.fix).filter(Boolean));
      const btn = (cls, label, fn, help) => h('button', { 'data-help': help, class: `aurora-btn ${cls} sm`, onclick: fn }, label);
      const model = h('select', { class: 'aurora-input sm', title: 'Modelo de voz' }, st.models.map(m => h('option', { value: m.id, text: m.label, selected: m.id === st.model.id })));
      model.addEventListener('change', async () => { try { await B.voice.setModel(model.value); } catch (e) { toast(e.message); } paint(); });
      box.replaceChildren(...lines, bar || '',
        h('div', { class: 'row wrap' },
          fixes.has('download') && !st.downloading ? btn('aurora-btn--primary', `Baixar voz (≈ ${mb(st.model.size)} MB)`, () => { B.voice.download().then(() => paint(), (e) => { toast(String(e.message).replace(/^\[[A-Z_]+\]\s*/, ''), 5000); paint(); }); setTimeout(paint, 400); }, 'voz-baixar') : null,
          st.downloading ? btn('aurora-btn--text', 'Parar download', () => B.voice.cancel().finally(paint)) : null,
          fixes.has('vc') ? btn('aurora-btn--primary', 'Instalar runtime', () => B.voice.openHelp('vc')) : null,
          fixes.has('mic') ? btn('aurora-btn--glass', 'Abrir ajustes do microfone', () => B.voice.openHelp('mic'), 'voz-ajustes') : null,
          h('label', { class: 'muted small' }, 'Modelo: ', model),
          btn('aurora-btn--text', 'Testar', () => paint())),
        window.MicTest ? window.MicTest.button({ h, win: !!T.win }) : null,   // v1.0 win: Testar meu microfone
        h('p', { class: 'muted small', text: `Segure o 🎤 no cabeçalho do terminal (ou ${T.voiceKey}) e fale; solte e o texto aparece sem Enter. O áudio não sai deste ${T.host}.` }));
    };
    off = settingsOff = B.voice.onProgress((p) => { const b = box.querySelector('.voice-progress'); if (b) b.value = p.got; if (p.phase === 'pronto' || !b) paint(); });
    paint();
    return box;
  }

  // ---------- botão e atalho ----------
  function button(id) {
    // celular/iPad: microfone exige HTTPS (o remoto é HTTP no Tailscale) → botão apagado que explica
    if (!B.voice) return window.__REMOTE ? h('button', { class: 'pane-mic off', 'aria-disabled': 'true', title: T.voiceRemote, 'data-help': 'microfone-celular', 'aria-label': T.voiceRemote,
      onmousedown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); toast(`${T.voiceRemote}: o navegador do celular só libera o microfone em conexão segura (HTTPS).`, 4000); } }, '🎤') : null;
    const mine = S.term === id && S.phase !== 'idle';
    const b = h('button', { 'data-help': 'microfone', class: `pane-mic ${mine ? 'on' : ''} ${mine && S.phase === 'sending' ? 'sending' : ''}`, dataset: { id },
      title: `Falar: segure para gravar e solte para enviar · arraste para cima para travar · para a esquerda para cancelar · toque para ligar/desligar · Esc cancela (${T.voiceKey}). O texto cai no terminal sem Enter.`,
      onmousedown: (e) => e.stopPropagation(), 'aria-label': 'Falar' }, '🎤');
    b.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); e.stopPropagation(); press(id, 'pointer', e); });
    return b;
  }

  const isVoiceKey = (e) => (T.win ? e.ctrlKey && e.shiftKey && !e.metaKey : e.metaKey && e.shiftKey && !e.ctrlKey) && !e.altKey && (e.key === 'm' || e.key === 'M');
  function onKeyDown(e) {
    if (!isVoiceKey(e)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.repeat) return;
    const term = S.phase === 'idle' ? opts.currentTerm() : S.term;
    if (!term) { toast('Abra um terminal para falar com ele'); return; }
    press(term, 'key', null);
  }
  // no Mac o soltar da letra com ⌘ apertado nem sempre chega: soltar o ⌘/Ctrl/Shift também conta
  function onKeyUp(e) { if (S.by === 'key' && ['m', 'M', 'Meta', 'Control', 'Shift'].includes(e.key)) release(); }

  function init(o = {}) {
    opts = { ...opts, ...o };
    if (!B.voice) return;
    // reserva: se a camada do gesto não recebeu o soltar, a janela recebe (a máquina ignora o repetido)
    window.addEventListener('pointerup', () => { if (S.by === 'pointer') release(); });
    window.addEventListener('pointercancel', () => { if (S.by === 'pointer') release(); });
    // janela escondida: as animações do gesto param (a classe pausa os keyframes; o relógio da barra já não pinta)
    document.addEventListener('visibilitychange', () => document.documentElement.classList.toggle('vg-paused', document.hidden));
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    // janela perdeu o foco no meio de "segurar": vira modo toque (não envia sozinho, não perde a gravação)
    window.addEventListener('blur', () => { if (G.state === 'holding' && (S.phase === 'recording' || S.phase === 'starting') && G.lock()) { paintHud(); closeHud(0); paint(); } });
  }

  window.VoiceUI = { init, button, paint, openDownload, settingsSection, closeSettings, cancel: () => finish(false), press, release,
    _setSource: (fn) => { source = fn; synthetic = true; }, _state: () => ({ phase: S.phase, term: S.term, gesture: G.state, mode: G.state === 'holding' ? 'hold' : G.state === 'locked' ? 'toggle' : 'done', seconds: S.n / S.inRate }),
    _test: { resample, encodeWav, join, hud: () => hud, move: (x, y) => onPtrMove({ clientX: x, clientY: y }) } };
})();
