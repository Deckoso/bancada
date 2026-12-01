// v1.0 cel (E10/T10.4): botão "O que acabou de acontecer?" na faixa de cada terminal. Explica o ÚLTIMO estado que a Bancada
// conhece (pediu permissão, perguntou, terminou, limite, login, erro…) em português simples e diz o que fazer. Só lê o que a
// tela já tem; não muda nada. Funciona também no celular.
'use strict';
(function (root) {
  // s = estado do Claude neste terminal ({ state, message, reset, resetsAt, compacting }) ou null; perm = pedido aberto ({ tool }) ou null;
  // ask = cartão de pergunta aberto ou null; hhmm = formata hora (opcional).
  function explain({ s, perm, ask, hhmm } = {}) {
    const st = s && s.state;
    if (perm) return { titulo: 'A IA pediu permissão', texto: `A IA quer usar "${String(perm.tool || 'uma ferramenta').slice(0, 60)}" e parou para perguntar se pode. Nada acontece até você responder.`, fazer: 'Veja o cartão amarelo neste painel, leia o comando inteiro e toque em Permitir ou Negar. Na dúvida, Negar: a IA tenta outro jeito.' };
    if (ask) return { titulo: 'A IA fez uma pergunta', texto: 'A IA precisa de uma resposta sua para continuar.', fazer: 'Responda no cartão que está neste painel (as opções são botões).' };
    switch (st) {
      case 'working': return { titulo: 'A IA está trabalhando', texto: s.compacting ? 'A IA está resumindo a conversa para liberar espaço. É normal e leva um instante.' : 'A IA está lendo, escrevendo arquivos ou rodando comandos para fazer o seu pedido.', fazer: 'Pode esperar. Quando ela terminar, a bolinha da aba fica verde.' };
      case 'waiting': return { titulo: 'A IA está esperando você', texto: 'A IA parou porque precisa de algo seu (uma confirmação ou uma resposta).', fazer: 'Leia as últimas linhas do terminal: elas dizem o que ela quer.' };
      case 'done': return { titulo: 'A IA terminou', texto: 'A IA acabou o que você pediu.', fazer: 'Leia a resposta no terminal. A aba "Mudanças" do painel mostra o que ela alterou. Se quiser algo diferente, escreva o próximo pedido.' };
      case 'background': return { titulo: 'A IA terminou a parte principal', texto: 'Sobraram tarefas rodando em segundo plano (por exemplo, um teste ou um servidor).', fazer: 'Espere elas acabarem ou escreva no terminal o que quer fazer agora.' };
      case 'limit': { const at = s.resetsAt && hhmm ? hhmm(s.resetsAt) : s.reset; return { titulo: 'O limite de uso acabou', texto: `O seu plano atingiu o limite de uso por agora${at ? ` e volta às ${at}` : ''}. Não é erro seu nem da Bancada.`, fazer: 'Espere o limite voltar ou abra outra IA (Codex, por exemplo) neste projeto.' }; }
      case 'auth': return { titulo: 'O login da IA venceu', texto: 'A IA perdeu a ligação com a sua conta.', fazer: 'Em Ajustes → Assistentes de IA, clique em "Entrar na minha conta". Depois escreva "continue" no terminal.' };
      case 'error': return { titulo: 'A IA teve um erro', texto: `A resposta falhou${s.message ? ` (${String(s.message).slice(0, 80)})` : ''}. Costuma ser passageiro (internet ou instabilidade do serviço).`, fazer: 'Escreva "continue" no terminal. Se repetir, Ajustes → Problemas → Relatar problema.' };
      case 'ended': return { titulo: 'A conversa foi encerrada', texto: 'A IA deste terminal foi fechada.', fazer: 'Para recomeçar, feche esta aba e abra uma nova com a IA.' };
      case 'unknown': return { titulo: 'Sem notícia da IA', texto: 'A Bancada não recebe sinal dela há um bom tempo: ela pode ter travado ou terminado sem avisar.', fazer: 'Olhe o terminal. Se estiver parado, aperte Enter ou escreva "continue".' };
      case 'idle': case 'off': return { titulo: 'Nada de especial', texto: 'A IA está parada, esperando o seu próximo pedido.', fazer: 'Escreva o que quer no terminal.' };
      default: return { titulo: 'Sem o que explicar', texto: 'A Bancada não acompanha uma IA neste terminal (pode ser um terminal comum).', fazer: 'Olhe as últimas linhas do terminal.' };
    }
  }

  const api = { explain };

  if (typeof window !== 'undefined' && window.UI && window.bancada) {
    const { h, modal, ago } = window.UI;
    let src = { state: () => null, hhmm: null };
    api.init = (o) => { src = { ...src, ...(o || {}) }; };
    api.show = (termId) => {
      const s = src.state(termId);
      const perm = window.PermUI ? window.PermUI.forTerm(termId)[0] : null;
      const ask = window.AskUI ? window.AskUI.forTerm(termId)[0] : null;
      const e = explain({ s, perm, ask, hhmm: src.hhmm });
      modal((c, close) => {
        c.append(h('h2', { text: e.titulo }), h('p', { text: e.texto }), h('p', { class: 'small', text: `O que fazer: ${e.fazer}` }),
          s && s.since ? h('p', { class: 'muted small', text: `Desde ${ago(s.since)}.` }) : null,
          h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--primary', onclick: close }, 'Entendi')));
      });
    };
    api.button = (termId) => h('button', { 'data-help': 'Explica em palavras simples o que a IA acabou de fazer neste terminal e o que você pode fazer agora.', class: 'mini acabou-btn', title: 'O que acabou de acontecer?',
      onmousedown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); api.show(termId); } }, '❓ O que acabou de acontecer?');
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AcabouUI = api;
})(typeof window !== 'undefined' ? window : globalThis);
