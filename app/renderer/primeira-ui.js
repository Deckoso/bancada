// v1.0 cel (E10/T10.3): 1ª abertura do iniciante, UM passo por vez: instalar a IA → entrar na conta → abrir a 1ª conversa.
// Cada passo tem "O que é isso?" e um botão só para seguir. O passo vem do que a Checagem das IAs já sabe (não guarda estado).
// Passo 3 traz o aviso curto do F-012 (microfone/gravação de tela valem para os programas dos terminais), só no Mac.
'use strict';
(function (root) {
  const STEPS = [
    { n: 1, titulo: 'Instalar a IA', oque: 'Uma IA de programar é um programa que fica neste computador e escreve ou muda arquivos para você, quando você pede em português. A Bancada instala o programa oficial da empresa dela. Basta uma IA: escolha a que você assina e clique em Instalar.' },
    { n: 2, titulo: 'Entrar na sua conta', oque: 'Entrar liga o programa à sua assinatura (Claude, ChatGPT ou Google). O navegador abre no site oficial da empresa para você entrar e autorizar. A Bancada nunca vê a sua senha.' },
    { n: 3, titulo: 'Abrir a sua primeira conversa', oque: 'A conversa é um terminal onde você escreve o pedido em português. A Bancada cria a pasta "Meu primeiro projeto" em Documentos e abre a IA dentro dela. Você acompanha tudo na tela.' },
  ];
  const TOTAL = STEPS.length;

  // list = resultado de B.ai.status() (cada item: installed, connected). Devolve o passo atual.
  function stepOf(list) {
    const l = Array.isArray(list) ? list : [];
    if (!l.some(x => x && x.installed)) return 1;
    if (!l.some(x => x && x.installed && x.connected === true)) return 2;
    return 3;
  }

  function render(ctx) {
    // ctx: { UI, list, aiSection, onRecheck, onBack, onOpen, perm }
    const { h } = ctx.UI;
    const n = stepOf(ctx.list); const st = STEPS[n - 1];
    const dots = h('div', { class: 'small muted', text: STEPS.map(s => (s.n < n ? '✅' : s.n === n ? '▶' : '○') + ' ' + s.titulo).join('   ') });
    const oque = h('details', { class: 'small' }, h('summary', { 'data-help': 'Explica em palavras simples o que é este passo.', text: 'O que é isso?' }), h('p', { text: st.oque }));
    const kids = [h('h2', { text: `Passo ${n} de ${TOTAL} · ${st.titulo}` }), dots, oque];
    if (n < 3) {
      kids.push(ctx.aiSection());
      kids.push(h('div', { class: 'row between' },
        h('button', { class: 'aurora-btn aurora-btn--text', onclick: ctx.onBack }, 'Voltar'),
        h('button', { class: 'aurora-btn aurora-btn--primary', 'data-help': n === 1 ? 'Depois de instalar a IA, clique aqui para ir ao próximo passo.' : 'Depois de entrar na conta, clique aqui para ir ao próximo passo.', onclick: ctx.onRecheck }, 'Já fiz, conferir')));
    } else {
      kids.push(h('p', { class: 'small ok-text', text: '✅ A sua IA está instalada e conectada à sua conta.' }));
      if (ctx.perm) kids.push(h('p', { class: 'small amber-text', text: `Bom saber: ${ctx.perm}` }));
      kids.push(h('div', { class: 'row between' },
        h('button', { class: 'aurora-btn aurora-btn--text', onclick: ctx.onRecheck }, 'Conferir de novo'),
        h('button', { class: 'aurora-btn aurora-btn--primary', 'data-help': 'Cria a pasta "Meu primeiro projeto" e abre a IA nela.', onclick: ctx.onOpen }, 'Abrir minha primeira conversa')));
    }
    return kids;
  }

  const api = { STEPS, TOTAL, stepOf, render };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PrimeiraUI = api;
})(typeof window !== 'undefined' ? window : globalThis);
