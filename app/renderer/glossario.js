// v1.0 diff (E5-T5.4): glossário central. Uma fonte só para (a) as dicas do nível iniciante (data-help="termo:<id>")
// e (b) a página "Glossário" nos Ajustes. Textos curtos, sem jargão novo, iguais no Mac e no Windows.
'use strict';
(function () {
  const TERMOS = [
    { id: 'commit', termo: 'Commit', texto: 'Um ponto salvo do seu projeto, com data e uma frase dizendo o que mudou. Dá para voltar a ele depois.' },
    { id: 'branch', termo: 'Branch', texto: 'Uma linha de trabalho do projeto. Dá para testar uma ideia numa branch sem estragar a principal.' },
    { id: 'permissao', termo: 'Permissão', texto: 'A IA pede licença antes de mexer em arquivos ou rodar comandos. Você diz sim ou não; nada acontece sem isso.' },
    { id: 'limite', termo: 'Limite', texto: 'Quanto você ainda pode usar a IA na sua conta antes de ela pedir uma pausa. Ele volta a zerar sozinho com o tempo.' },
    { id: 'terminal', termo: 'Terminal', texto: 'A janela de texto onde você conversa com a IA e onde ela trabalha. Digite ou cole um pedido e ela responde ali.' },
    { id: 'pasta', termo: 'Pasta', texto: 'O lugar do computador onde ficam os arquivos do projeto. A IA só trabalha dentro da pasta que você escolheu.' },
    { id: 'diff', termo: 'Diferenças', texto: 'A lista do que mudou num arquivo: o que saiu aparece em vermelho e o que entrou, em verde.' },
    { id: 'push', termo: 'Enviar para a nuvem', texto: 'Mandar o projeto para o GitHub, uma cópia guardada na internet. A Bancada nunca faz isso sozinha.' },
    { id: 'tarefa-isolada', termo: 'Tarefa isolada', texto: 'Uma cópia separada do projeto para a IA testar à vontade. Só entra no projeto de verdade quando você juntar.' },
    { id: 'agente', termo: 'Agente', texto: 'A IA trabalhando por você: ela lê, escreve e roda coisas no seu projeto, passo a passo.' },
  ];
  const byId = new Map(TERMOS.map(t => [t.id, t]));
  const api = {
    TERMOS,
    has: (id) => byId.has(id),
    texto: (id) => (byId.has(id) ? byId.get(id).texto : null),
    // data-help="termo:commit" → a dica do iniciante usa isto (help-texts.js resolve)
    help: (id) => 'termo:' + id,
    // página do Glossário (Ajustes): lista fixa, sem rede, sem temporizador
    openPage() {
      const { h, modal } = window.UI;
      modal((c, close) => {
        c.append(h('h2', { text: 'Glossário' }), h('p', { class: 'muted small', text: 'As palavras que aparecem na Bancada, em linguagem simples.' }),
          h('dl', { class: 'gl-list' }, TERMOS.flatMap(t => [h('dt', { text: t.termo }), h('dd', { text: t.texto })])),
          h('div', { class: 'row end' }, h('button', { class: 'aurora-btn aurora-btn--text sm', onclick: close }, 'Fechar')));
      });
    },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.Glossario = api;
})();
