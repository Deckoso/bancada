// v0.9 nível: dicionário ÚNICO das explicações dos botões (id → frase simples, 1–2 linhas, PT-BR de quem está começando).
// Uso na tela: data-help="<id>" ou data-help="<texto solto>" (se não for um id conhecido, o próprio texto é mostrado).
// Textos que mudam com o sistema do computador passam por T (window.UI.T): nunca "⌘", "Finder" ou "Mac" fixos aqui.
'use strict';
(function () {
  function build(T) {
    return {
      // --- barra lateral ---
      'hoje': 'Sua lista do dia: até 3 coisas para fazer hoje, escolhidas entre os seus projetos.',
      'inbox': 'Onde caem as anotações rápidas que ainda não têm um projeto.',
      'estante': 'Projetos guardados que você não está tocando agora. Clique para ver ou esconder a lista.',
      'projeto-item': 'Abre este projeto: o terminal com a IA, as anotações e os arquivos dele.',
      'novo-projeto': 'Cria um projeto novo: uma pasta onde a IA vai trabalhar para você.',
      'guiado': 'A IA faz perguntas, uma de cada vez, e no fim monta o pedido do seu projeto. Bom para quando você ainda não sabe por onde começar.',
      // v0.9 atenção
      'quem-precisa': `Mostra, numa lista só, tudo o que está esperando por você: pedidos, perguntas, erros e o que terminou. Atalho: ${T.attnKey}.`,
      'modo-foco': 'Liga um modo sem interrupções: as bolinhas continuam acendendo, mas os avisos do sistema esperam você fazer uma pausa. Se algo ficar travado por mais de 15 minutos, avisa mesmo assim.',
      'fila-item': 'Leva direto ao terminal ou ao cartão que espera por você.',
      'resumo-ver': 'Abre a lista de quem precisa de você agora.',
      'esfriando-projeto': 'Abre este projeto. Ele está parado há um tempo — sem pressa, é só um lembrete.',
      'ajustes': 'Contas das IAs, voz, atualizações, tema e o resto das configurações.',
      'conversa-nova': 'Abre um chat sem projeto: para tirar dúvida, pesquisar ou começar uma ideia. Se virar projeto, a Bancada cria a pasta para você.',
      'conversas': 'Suas conversas soltas, as que ainda não viraram projeto. Clique numa para continuar de onde parou.',
      'abrir-lista-projetos': 'Abre a lista dos seus projetos.',
      'abrir-painel': 'Abre o painel do projeto: anotações, arquivos e o que mudou.',
      'teclas': 'Teclas que faltam no teclado do celular, para mexer no terminal.',

      // --- cabeçalho do projeto ---
      'estacionar': 'Guarda este projeto na Estante, para abrir espaço entre os que você está tocando agora. Nada é apagado.',
      'trazer-foco': 'Coloca este projeto de volta entre os que você está tocando agora.',
      'tarefa-isolada': 'Cria uma cópia do projeto para a IA trabalhar sem mexer no que você tem aberto. Quando terminar, você junta o resultado ou joga fora.',
      'tarefas-abertas': 'Mostra as tarefas isoladas que ainda estão abertas neste projeto.',
      'abrir-cursor': 'Abre a pasta deste projeto no Cursor, um editor de programas. É opcional.',
      'ajustes-projeto': 'Nome, pastas, motor e outras opções só deste projeto.',
      'motor': 'O motor é uma pasta com instruções que a IA lê antes de trabalhar. Se você não usa, tudo funciona do mesmo jeito.',
      'abrir-terminal': 'Abre um terminal: a janela onde você conversa com a IA.',

      // --- terminal ---
      'novo-claude': 'Abre uma conversa nova com o Claude, a IA da Anthropic, neste projeto. Ele pergunta antes de mexer nos seus arquivos.',
      'novo-claude-livre': 'Igual ao botão ao lado, mas o Claude age sem perguntar nada antes. Só use se confiar no que vai pedir.',
      'novo-terminal': `Abre um terminal novo neste projeto. Atalho: ${T.win ? 'Ctrl+Shift+T' : '⌘T'}.`,
      'dividir': 'Divide a tela para você ver dois terminais lado a lado.',
      'fechar-terminal': 'Fecha este terminal. O que a IA estava fazendo nele para.',
      'fechar-painel': 'Fecha só esta metade da tela. O terminal continua funcionando na aba.',
      'previa': 'Abre no navegador o que este projeto está mostrando agora, para você ver funcionando.',
      'terminal-tamanho': 'O terminal está no tamanho de outro aparelho. Clique para ajustar ao desta tela.',
      'camera-recorte': `Recorta um pedaço da tela e manda a imagem para a IA, para ela ver o seu problema. Atalho: ${T.shotKey}.`,
      'camera-foto': 'Tira ou escolhe uma foto e manda para a IA deste terminal.',
      'microfone': `Segure para falar e solte para enviar: o que você disser vira texto no terminal, sem apertar Enter. Atalho: ${T.voiceKey}.`,
      'microfone-celular': 'O microfone só funciona no computador. No celular, use o teclado.',
      'perguntas-aviso': 'A IA está esperando uma resposta sua. Clique para ver a pergunta.',

      // --- abas do painel e cartões ---
      'aba-project': 'Anotações, próximo passo e o que importa deste projeto.',
      'aba-files': 'Os arquivos do projeto. Clique num para ler.',
      'aba-changes': 'O que a IA mudou nos arquivos desde a última vez que você guardou.',
      'aba-office': 'Mostra o que cada IA está fazendo agora, como num escritório.',
      // v1.0 dash
      'producao': `O painel para olhar de manhã: como anda cada projeto, o que está parado, quanto você produziu e quanto sobra do limite das IAs. Atalho: ${T.win ? 'Ctrl+Shift+D' : '⌘⇧D'}.`,
      'producao-atualizar': 'Refaz as contas agora. Sem clicar, a Bancada guarda o resultado por 5 minutos para não pesar.',
      'producao-dias': 'Depois de quantos dias sem mexer um projeto em foco aparece como parado.',
      'producao-projeto': 'Abre este projeto.',
      'producao-escala': 'Troca os gráficos entre os últimos 14 dias e as últimas 8 semanas.',
      // v1.0 retomar
      'aba-decisions': 'As decisões que você já aprovou neste projeto, com busca. A IA lê elas ao abrir o projeto, para não perguntar tudo de novo.',
      'onde-fechar': 'Esconde este resumo até amanhã.',
      // v1.0 orq
      'aba-split': 'Acompanhe cada parte da tarefa dividida: se a IA está trabalhando, se espera você ou se já terminou, e o que ela mudou.',
      'dividir-tarefas': 'Para um pedido grande: a IA propõe dividir em 2 a 5 partes, cada uma numa cópia separada do projeto, trabalhando ao mesmo tempo. Você aprova antes.',
      'dividir-abrir': 'Abre uma IA neste projeto com o seu pedido. Ela propõe as partes num cartão; nada é criado até você aprovar.',
      'dividida-terminal': 'Vai para o terminal desta parte, onde a IA dela está trabalhando.',
      'dividida-ia-resumo': 'Pede à IA um resumo do que esta parte mudou, em poucas linhas. Sem clicar, você vê só um resumo simples feito pela própria Bancada.',
      'dividida-colar': 'Cola de novo no terminal a instrução desta parte, sem apertar Enter. Você confere e envia.',
      'dividida-resolver': 'Cola no terminal desta parte um pedido para a IA resolver o conflito. Você lê e aperta Enter.',
      'dividida-juntar': 'Junta o que esta parte fez na sua branch principal, só neste computador. Antes de juntar, a Bancada mostra o que muda.',
      'dividida-descartar': 'Apaga esta parte: a cópia e a branch somem, com tudo que a IA fez nela e não foi juntado.',
      'cartao-dividir': 'Confirma e cria uma cópia do projeto e um terminal para cada parte. Nada vai para a internet.',
      'onde-aprovar': 'Deixa o Claude abrir este projeto já sabendo o que a IA resumiu aqui. Sem o seu OK, ele não recebe esse texto.',
      'lembrar': 'Marca um aviso numa hora. Escreva do seu jeito: "amanhã às 10h testar o login".',
      'lembrar-criar': 'Cria o lembrete com a hora que a Bancada entendeu (ela mostra antes, para você conferir).',
      'lembrete-feito': 'Marca como resolvido e tira da lista.',
      'lembrete-adiar': 'Adia o aviso: a Bancada avisa de novo mais tarde.',
      'lembrete-apagar': 'Apaga o lembrete. Só no computador.',
      'decisoes-busca': 'Procura uma palavra nas decisões deste projeto.',
      'decisao-registrar': 'Guarda uma decisão sua no projeto (arquivo DECISOES.md na pasta dele).',
      'decisao-apagar': 'Tira esta decisão da lista. O arquivo DECISOES.md guarda o histórico.',
      'escopo-projeto': 'Mostra só as IAs deste projeto.',
      'escopo-todos': 'Mostra as IAs de todos os seus projetos.',
      'escritorio-centrar': 'Volta o escritório para a vista inicial.',
      'escritorio-tela-cheia': 'Abre o escritório em tela cheia. Esc volta.',
      'cartao-titulo': 'Abre ou recolhe este quadro.',
      'resumo-atualizar': 'Pede um resumo novo do que aconteceu na última conversa com a IA neste projeto.',
      'colar-terminal': 'Cola o texto no terminal sem apertar Enter: você confere antes de enviar.',
      'passo-feito': 'Marca como feito e pergunta qual é o próximo passo.',
      'item-feito': 'Marca como feito.',
      'por-hoje': 'Põe na sua lista de hoje.',
      'apagar': 'Apaga esta anotação.',
      'arquivar': 'Tira da lista e guarda. Não apaga.',
      'copiar': 'Copia o texto para você colar em outro lugar.',
      'virar-prompt': 'Transforma a anotação num pedido pronto para mandar para a IA.',
      'o-que-resta': 'Pede para a IA mostrar o que falta fazer numa lista, para você marcar o que já fez.',
      'sessao-tirar': 'Diz que esta conversa não é deste projeto e a tira daqui.',
      'comandos-todos': 'Mostra todos os comandos que a IA conhece neste projeto.',
      'comando': 'Cola este comando no terminal para você completar e enviar.',
      'pasta-principal': 'Faz desta a pasta principal: os terminais novos abrem nela.',
      'pasta-tirar': 'Tira esta pasta do projeto. Nada é apagado do computador.',
      'pasta-adicionar': 'Acrescenta ao projeto a pasta que você digitou.',
      'pasta-escolher': `Escolhe uma pasta no ${T.files}.`,
      'motor-selecionar': 'Escolhe a pasta do motor, aquela com as instruções para a IA. É opcional.',
      'motor-remover': 'Tira este motor da lista. A pasta dele não é apagada.',
      'tarefa-chip': 'Esta aba trabalha numa tarefa isolada. Clique para ver, concluir ou descartar.',
      'tarefa-concluir': 'Junta o que a IA fez nesta tarefa ao seu projeto.',
      'tarefa-claude': 'Abre uma conversa com o Claude dentro desta tarefa.',
      'tarefa-juntar': 'Junta o resultado da tarefa ao projeto principal. Nada vai para a internet.',

      // --- Hoje / Inbox ---
      'hoje-feito': 'Marca esta tarefa do dia como feita (ou desfaz).',
      'hoje-tirar': 'Tira da lista de hoje. Ela volta para o projeto.',
      'hoje-projeto': 'Abre o projeto desta tarefa.',
      'onboarding-foco': 'Põe este projeto entre os que você está tocando agora (até 3).',
      'terminal-sem-permissoes': 'Reabre o Claude neste terminal no outro modo (com ou sem perguntar antes de agir). A conversa continua.',
      'terminal-conversa-nova': 'Começa uma conversa nova neste terminal. A antiga continua salva no histórico do Claude.',
      'tela-ajustes': 'Abre as configurações do computador para você liberar a gravação de tela.',
      'github-instalar': 'Instala o programa oficial do GitHub no computador, sem pedir senha de administrador.',
      'hoje-sugestao': 'Põe esta sugestão na sua lista de hoje.',

      // --- arquivos e mudanças ---
      'atualizar': 'Confere de novo os arquivos.',
      'arquivo-abrir': 'Abre este arquivo para ler.',
      'arquivo-cursor': 'Abre este arquivo no Cursor, um editor de programas.',
      'arquivo-revelar': `Mostra este arquivo no ${T.files}.`,
      'arquivo-colar': 'Cola o caminho do arquivo no terminal, para a IA saber de qual você está falando.',
      'arquivo-mudancas': 'Mostra o que mudou neste arquivo.',
      'guardar-selecionados': 'Guarda uma versão com os arquivos marcados, só neste computador.',
      'voltar': 'Volta para o que você estava vendo.',

      // --- Ajustes ---
      'ia-instalar': 'Instala esta IA no computador. Você não precisa digitar nada.',
      'ia-entrar': 'Entra na conta que você assina desta IA. A Bancada nunca vê a sua senha.',
      'ia-atualizar': 'Instala a versão mais nova desta IA.',
      'ia-testar': 'Confere de novo se está instalada, atualizada e com a conta conectada.',
      'ia-trocar-conta': 'Troca a conta ou entra de novo.',
      'ajustar-terminal': `Arruma o ${T.terminal} do computador para ele achar as IAs. Só mexe se um terminal de fora da Bancada não achar o comando.`,
      'celular-parear': 'Mostra um código para ligar o seu celular à Bancada. Só funciona pela rede privada Tailscale.',
      'celular-revogar': 'Desliga este celular. Para voltar, será preciso ligar de novo.',
      'relatar-problema': 'Copia um relatório curto para você colar numa mensagem pedindo ajuda. Não leva conversas nem senhas.',
      'importar-notas': 'Traz as anotações do PromptPad para cá. As que já estão aqui não se repetem.',
      'atualizacao-procurar': 'Vê se existe uma versão nova da Bancada. Se existir, ela baixa sozinha e aparece o botão Atualizar agora.',
      'atualizar-agora': 'Instala a versão nova agora: a Bancada fecha e abre de novo sozinha em poucos segundos. Seus projetos e ajustes continuam.',
      'abrir-versoes': 'Abre no navegador a página oficial com as versões da Bancada. Atenção: o que você baixa por lá a Bancada NÃO confere sozinha; compare o código SHA-512 mostrado aqui.',
      'voltar-versao': 'Volta para a versão que você tinha antes da última atualização. A Bancada só aceita a cópia que ela mesma guardou e conferiu. Seus projetos e ajustes continuam.',
      'icone-escolher': 'Troca o ícone da Bancada na hora. Dá para voltar ao padrão do sistema quando quiser.',
      'voz-baixar': 'Baixa o que a Bancada precisa para entender a sua voz. Depois disso ela funciona sem internet.',
      'voz-ajustes': 'Abre as configurações do computador para você liberar o microfone.',
      'win-testar': 'Confere de novo se o Windows está bloqueando programas sem assinatura, como a Bancada.',   // v1.0 win
      'testar-microfone': 'Escuta o seu microfone por 3 segundos e diz se está funcionando. Nada é gravado.',   // v1.0 win
      'nivel-trocar': 'Escolha como a Bancada aparece: com explicações em cada botão ou do jeito enxuto.',
      'dicas-de-novo': 'Mostra de novo os avisos de primeira vez e as dicas.',

      // --- nuvem / GitHub (as frases do quadro ficam em github-ui.js; estas são dos botões de fora dele) ---
      'github-projeto': 'Baixa para este computador um projeto que já está na sua conta do GitHub e abre aqui.',
      'github-conectar': 'Liga a sua conta do GitHub. Você digita a senha só no site oficial deles.',
      'github-nuvem': 'A nuvem é uma cópia do seu projeto guardada no GitHub, um site que guarda código. Se o computador quebrar, nada se perde.',

      // v1.0 diff: o que a IA fez
      'mudou-resumir': 'Pede à IA um resumo do que mudou, em poucas linhas. Se a IA não estiver disponível, a Bancada mostra um resumo simples feito aqui mesmo.',
      'mudou-ia-fez': 'Explica em palavras simples o que a IA fez no seu projeto, sem termos técnicos.',
      'mudou-esta-certo': 'Escreve no terminal um pedido para a IA conferir o que fez e explicar se está tudo certo. Nada é enviado: você lê e aperta Enter.',
      'mudou-mandar-comentarios': 'Junta os comentários que você deixou nas linhas e escreve tudo num pedido só no terminal. Nada é enviado até você apertar Enter.',
      'mudou-comentar': 'Salva o seu comentário nesta linha. Depois você manda todos juntos para a IA.',
      'mudou-ver': 'Abre a lista do que mudou, arquivo por arquivo.',
      // 1.1 IA local
      'localai-instalar': 'Baixa e instala a IA local no seu computador (uns 30 MB). Só precisa fazer uma vez.',
      'localai-testar': 'Confere se o servidor responde e mostra os modelos que ele tem. Também diz se alguém está usando a IA agora.',
      'localai-salvar': 'Guarda estas configurações da IA local.',
      'localai-desfazer': 'Mostra os arquivos que a IA local mexeu e, se você confirmar, volta tudo ao ponto de antes do pedido. Dá para refazer.',
      'localai-proteger': 'Cria um histórico local (git) nesta pasta, sem enviar nada para a internet. Sem ele, o Desfazer não funciona.',
      'mudou-fechar-cartao': 'Esconde este resumo. Ele volta no próximo turno da IA.',
      'glossario-abrir': 'Abre a lista de palavras que aparecem na Bancada, cada uma com uma explicação curta.',
      // v1.0 perm: a IA sugeriu guardar algo; só entra nas próximas conversas se você aprovar
      'aprov-guardar': 'Guarda esta anotação para as próximas conversas. Só depois disso a IA passa a saber dela.',
      'aprov-editar': 'Deixa você corrigir o texto antes de guardar. Depois clique em Guardar.',
      'aprov-descartar': 'Joga a sugestão fora. Nada é guardado e a IA não fica sabendo.',
      'neg-entendi': 'Fecha este aviso. A IA já foi barrada e segue o trabalho sem fazer aquilo.',
      'neg-deixar': 'Diz ao Claude, só desta vez, que você autoriza aquela ação específica. Use só se você entendeu o que ela faz.',
      'neg-faixa': 'A IA foi barrada neste terminal. Clique para ir até ele e ver o motivo.',
      'aprov-todas-guardar': 'Guarda de uma vez todas as pendências antigas sugeridas (de todos os projetos). Antes de fazer, a Bancada mostra quantas são e pede a sua confirmação.',
      'aprov-todas-descartar': 'Joga fora de uma vez todas as pendências antigas sugeridas (de todos os projetos). As anotações originais continuam onde estavam; só a sugestão some. Antes, a Bancada pede a sua confirmação.',
      'aprov-faixa': 'A IA sugeriu guardar algo neste terminal. Clique para ir até ele e decidir.',
      'aprov-ir': 'Mostra de qual terminal veio a sugestão. Clique para ir até ele.',
      'aba-avisos': 'O que espera você: sugestões da IA para guardar nas próximas conversas e onde você parou. O número no nome da aba diz quantos são.',
      'painel-recolher': 'Recolhe o painel da direita para o terminal ficar mais largo. Recolhido, fica um botão fino na borda para trazer de volta, com o número de avisos.',
    };
  }

  // Balões de primeira vez, um por vez, nesta ordem. anchor = onde o balão aponta; se não existir na tela, o passo é pulado.
  const TIPS = [
    { id: 'conversa-nova', anchor: '[data-tip-anchor="conversa-nova"]', title: 'Conversa nova', text: 'conversa-nova' },
    { id: 'projetos', anchor: '#btn-new-project', title: 'Seus projetos', text: 'novo-projeto' },
    { id: 'terminal', anchor: '#tabs .tab.add:not(.claude):not(.split-btn)', title: 'O terminal', text: 'abrir-terminal' },
    { id: 'camera', anchor: '.pane-cam', title: 'Mostrar a tela para a IA', text: 'camera-recorte' },
    { id: 'microfone', anchor: '.pane-mic:not(.off)', title: 'Falar em vez de digitar', text: 'microfone' },
    { id: 'nuvem', anchor: '.card[data-id="cloud"]', title: 'Nuvem', text: 'github-nuvem' },
  ];

  function make(dict, glossario) {
    return {
      dict, TIPS,
      has: (id) => Object.prototype.hasOwnProperty.call(dict, id),
      // id conhecido → frase do dicionário; qualquer outra coisa → o próprio texto
      get(v) {
        const s = String(v == null ? '' : v);
        // v1.0 diff: "termo:<id>" vem do glossário central (glossario.js)
        if (s.startsWith('termo:')) { const g = glossario || (typeof window !== 'undefined' && window.Glossario); const t = g && g.texto(s.slice(6)); if (t) return t; }
        return Object.prototype.hasOwnProperty.call(dict, s) ? dict[s] : s;
      },
    };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { build, make, TIPS };
  if (typeof window !== 'undefined' && window.UI) window.HelpTexts = make(build(window.UI.T));
})();
