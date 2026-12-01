// "Fila de atenção no topo" (v1.0 perm, T3.5): o botão "Quem precisa de mim" ganha destaque âmbar enquanto houver algo que PARA a IA
// esperando você (pedido de permissão, cartão de pergunta/lista, plano). O resto da fila (erros, "terminou") continua discreto.
// Só lê a fila que o processo principal já manda; nenhum temporizador.
'use strict';
(function () {
  const { $ } = window.UI;
  const B = window.bancada;
  const BLOCKING = new Set(['permission', 'question', 'list', 'waiting']);

  function paint(q) {
    const items = (q && Array.isArray(q.items) ? q.items : []).filter(i => BLOCKING.has(i.kind));
    for (const sel of ['#btn-attn', '#m-attn-btn']) {
      const b = $(sel); if (!b) continue;
      b.classList.toggle('attn-wait', items.length > 0);
      b.setAttribute('data-wait', String(items.length));
    }
    const btn = $('#btn-attn');
    if (btn && items.length) btn.title = items.length === 1 ? 'A IA está parada esperando 1 resposta sua' : `A IA está parada esperando ${items.length} respostas suas`;
  }

  function init() {
    if (!B.attention || !B.attention.queue) return;
    B.attention.onChanged(paint);
    B.attention.queue().then(paint).catch(() => {});
  }
  window.PendingUI = { init, paint };
})();
