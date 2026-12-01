// v1.0 win (H1.2): "Testar meu microfone" (Ajustes → Voz). Abre o microfone por 3 s, mostra o nível e, se algo impede, diz em
// português o que é e onde ligar. Nada é gravado nem enviado: só o nível do som é medido e tudo é solto no fim (stream,
// contexto de áudio e o único temporizador). As mensagens são puras (testadas em test/unit/mic-test.test.js).
'use strict';
(function (root) {
  const MIC_WIN = 'Abra Configurações do Windows → Privacidade e segurança → Microfone. Ligue "Acesso ao microfone", "Permitir que aplicativos acessem seu microfone" e, mais abaixo, "Permitir que aplicativos da área de trabalho acessem seu microfone" (a Bancada é um aplicativo da área de trabalho). Depois clique em Testar de novo.';
  const MIC_MAC = 'Abra Ajustes do Sistema → Privacidade e Segurança → Microfone e ligue a Bancada. Depois feche e abra a Bancada.';
  const TEST_MS = 3000;
  const SILENT = 0.012;     // pico abaixo disso em 3 s = nenhum som chegou

  // nome do erro do getUserMedia → { ok:false, text }
  function messageFor(name, win) {
    const HOST = win ? 'PC' : 'Mac', SOUND = win ? 'Configurações → Sistema → Som → Entrada' : 'Ajustes do Sistema → Som → Entrada';
    switch (name) {
      case 'NotAllowedError': case 'SecurityError': case 'PermissionDeniedError':
        return `O sistema não deixou a Bancada usar o microfone. ${win ? MIC_WIN : MIC_MAC}`;
      case 'NotFoundError': case 'DevicesNotFoundError': case 'OverconstrainedError':
        return `Não encontrei nenhum microfone neste ${HOST}. Plugue um (ou o fone com microfone) e confira em ${SOUND}.`;
      case 'NotReadableError': case 'TrackStartError': case 'AbortError':
        return 'O microfone está ocupado ou travado. Feche programas que usam o microfone (Teams, Zoom, Discord, gravadores) e tente de novo; se continuar, desplugue e plugue o microfone.';
      default: return `Não consegui abrir o microfone (${name || 'erro desconhecido'}). Tente de novo; se repetir, veja Ajustes → Voz.`;
    }
  }
  // pico (0–1) → frase
  function verdict(peak, win) {
    if (peak < SILENT) return { ok: false, text: `O microfone abriu, mas nenhum som chegou. Fale perto dele ao testar. Se continuar mudo, ${win ? 'confira Configurações → Sistema → Som → Entrada (o microfone certo e o volume)' : 'confira Ajustes do Sistema → Som → Entrada'}.` };
    if (peak > 0.98) return { ok: true, text: 'Funciona, mas o som está estourando: baixe o volume de entrada do microfone.' };
    return { ok: true, text: `Funciona: o microfone ouviu você${peak < 0.05 ? ' (som baixo; se a voz errar muito, aumente o volume de entrada)' : ''}.` };
  }

  // pico de um bloco de amostras de tempo (Uint8Array do AnalyserNode: 128 = silêncio)
  function peakOf(bytes) { let m = 0; for (let i = 0; i < bytes.length; i++) { const v = Math.abs(bytes[i] - 128) / 128; if (v > m) m = v; } return m; }

  // botão + resultado. deps = { h, toast, win, getUserMedia }
  function button({ h, win, getUserMedia = (c) => navigator.mediaDevices.getUserMedia(c) }) {
    const out = h('p', { class: 'small muted', role: 'status' });
    let busy = false;
    const bar = h('progress', { max: '100', value: '0', class: 'hidden' });
    const btn = h('button', { 'data-help': 'testar-microfone', class: 'aurora-btn aurora-btn--glass sm' }, 'Testar meu microfone');
    btn.addEventListener('click', async () => {
      if (busy) return; busy = true; btn.disabled = true; bar.classList.remove('hidden'); bar.value = 0;
      out.className = 'small muted'; out.textContent = `Fale algo por ${TEST_MS / 1000} segundos…`;
      let stream = null, ctx = null, iv = null;
      const stop = () => { if (iv) { clearInterval(iv); iv = null; } try { stream && stream.getTracks().forEach(t => t.stop()); } catch {} try { ctx && ctx.close(); } catch {} stream = null; ctx = null; };
      try {
        stream = await getUserMedia({ audio: true });
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an);
        const buf = new Uint8Array(an.fftSize); let peak = 0; const t0 = Date.now();
        await new Promise((resolve) => {
          iv = setInterval(() => {
            an.getByteTimeDomainData(buf); peak = Math.max(peak, peakOf(buf));
            bar.value = Math.min(100, Math.round((Date.now() - t0) / TEST_MS * 100));
            if (Date.now() - t0 >= TEST_MS) resolve();
          }, 100);
        });
        const v = verdict(peak, win);
        out.className = `small ${v.ok ? '' : 'amber-text'}`; out.textContent = v.text;
      } catch (e) { out.className = 'small amber-text'; out.textContent = messageFor(e && e.name, win); }
      finally { stop(); busy = false; btn.disabled = false; bar.classList.add('hidden'); }
    });
    return h('div', { class: 'mic-test' }, h('div', { class: 'row wrap' }, btn, bar), out);
  }

  const api = { messageFor, verdict, peakOf, button, MIC_WIN, MIC_MAC, TEST_MS, SILENT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MicTest = api;
})(typeof window !== 'undefined' ? window : this);
