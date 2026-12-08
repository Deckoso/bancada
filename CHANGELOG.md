# Novidades da Bancada

Versões mais novas no topo. Os arquivos de cada versão ficam na página de
[versões (Releases)](https://github.com/Deckoso/bancada/releases), com o `SHA256SUMS.txt` para conferir.

## 1.1.1

- **Escolha a IA de cada Conversa Simples.** Sem projeto também dá para usar a IA que você quiser:
  - **▾ ao lado de "Nova conversa"** (na lateral): Claude, Codex ou Google. O botão "Nova conversa" sozinho (e o ⌘N /
    Ctrl+Shift+N) continua abrindo a sua IA principal na hora.
  - **Na barra de abas da Conversa Simples:** um botão por IA instalada ("+ ✳︎ Claude", "+ ◎ Codex", "+ ✦ Google"),
    a principal primeiro.
  - IA não instalada aparece desligada; pedida mesmo assim, a Bancada avisa onde instalar em vez de abrir um terminal
    quebrado. Cada conversa da lista mostra o ícone da IA dela.

## 1.1.0

- **Botão "IA local": a IA de um servidor da sua rede grava direto no projeto.** Em vez de copiar e colar código do chat
  do servidor, o "+ ⌂ IA local" abre um agente de código (o pi) que lê e escreve os arquivos na pasta do projeto. A
  conexão é por **túnel SSH**: nada fica aberto na rede, e entra só quem tem a chave SSH. Configure em **Ajustes → IA
  local (servidor)**: Instalar (sem precisar de Node; a Bancada baixa o pi e confere o hash), Testar (mostra os
  modelos e se o servidor está livre), modelo padrão e limite de passos. Guia do servidor em `docs/IA-LOCAL.md`.
- **Rede de segurança:** antes de cada pedido, a Bancada guarda um **ponto de volta** invisível, sem mexer no seu git
  (índice, branch, stash e status ficam iguais). O botão **"Desfazer o que a IA local fez"** mostra antes quais arquivos
  voltam, quais são apagados e quais são recriados, e também guarda o estado de agora, para dar para refazer. A IA só
  grava dentro da pasta do projeto (fora de `.git` e `.pi`), para no limite de passos e, no nível iniciante, não roda
  comandos. Pasta sem git ganha o botão "Proteger com git" (só quando você clica).
- **Avisos na faixa do terminal:** túnel conectado/caiu (religa sozinho), "outra pessoa está usando a IA agora" e "a
  1ª resposta pode levar 1–3 min; as seguintes são rápidas".
- Fora desta versão: a Conversa Simples e o "Dividir em tarefas" continuam só com Claude/Codex/Google. No Windows a
  IA local foi testada só em teste automático, sem um servidor real.

## 1.0.5

- **Copiar e colar no terminal voltaram a funcionar** (Mac e Windows). A Bancada passou a rodar numa versão do Electron
  (45.5) em que a área de transferência mudou de jeito, e três coisas quebravam sem aviso: o **Ctrl+C do Windows** não
  copiava nada, **colar um print** no terminal dava erro ("clipboard.readImage is not a function") e o recorte pela
  Ferramenta de Captura do Windows não via a imagem. Agora tudo passa por um adaptador que funciona com o jeito novo e
  o antigo, e o Ctrl+C/Ctrl+V do Windows usa a área de transferência do sistema diretamente.
- **Botão direito no terminal:** menu com Copiar, Colar e Selecionar tudo. Ao copiar aparece "Copiado".
- **Arrastar não seleciona?** Quando a IA está usando o mouse, segure **Shift** (Windows) ou **Option ⌥** (Mac) enquanto
  arrasta. O menu do botão direito lembra isso.
- **Escolha a sua IA principal.** Em Ajustes → Assistentes de IA há o campo **IA principal**: Automático (como antes:
  Claude, senão a que estiver instalada), Claude, Codex ou Google. Vale na hora para a **Nova conversa**, o primeiro
  terminal de cada projeto, o botão rápido da barra de abas (vira "+ ◎ Codex" ou "+ ✦ Google"), o diálogo "Novo terminal"
  (já vem nela) e o "Pedir tarefa" do celular. Se a IA escolhida ainda não estiver instalada, a Bancada avisa e usa o
  automático até você instalar. O celular não muda esse ajuste.

## 1.0.4

- **Codex instala no Windows.** O instalador oficial da OpenAI põe o Codex em
  `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`, e a Bancada não procurava ali: instalava e dizia que o Codex "não apareceu".
  Agora ela acha o Codex nesse lugar (e em `CODEX_INSTALL_DIR`), e a pasta entra no PATH dos terminais, para `codex`
  funcionar mesmo num terminal aberto antes da instalação. Quem já tinha instalado passa a ver o Codex sem reinstalar.
  Além disso, o próprio instalador falhava em PCs com as ferramentas Unix do Git no PATH: ele chama `tar`, e vinha o `tar` do
  Git, que não entende `C:\` ("Error is not recoverable"). Agora a instalação roda com o `tar` do Windows na frente.
  Prova nova no Windows do GitHub: instala Codex e Claude de verdade e confere que a Bancada acha os dois.
- **O Escritório não pisca mais** (Mac e Windows). A cada 30 s, enquanto uma IA trabalhava, a Bancada relia as sessões e
  redesenhava o painel inteiro, arrancando a sala 3D da tela e pondo de volta; nesse meio-tempo a sala virava 50×50 e voltava.
  Agora, com a aba Escritório aberta, esses avisos de fundo só atualizam os bonecos, e a sala ignora tamanho zero.

## 1.0.3

- **Avisos virou uma aba do painel.** Em vez de ficar empilhado em cima dos outros quadros, agora é a aba **Avisos** (a
  primeira), ao lado de Projeto, Arquivos, Mudanças, Escritório e Decisões. O nome da aba mostra quantos são
  ("Avisos · 9"); as outras abas ficam limpas. As abas quebram linha quando o painel é estreito.
- **"Adding a new directory" ao abrir, de novo corrigido.** A 1.0.1 considerava confiada uma pasta cujo ANCESTRAL o
  Claude confiava, mas o Claude só pula o diálogo do `--add-dir` para a pasta exata. Agora só a pasta exata conta; o
  resto entra pelo arquivo de ajustes da Bancada, sem diálogo. No Windows a comparação aceita o jeito como o Claude grava
  as pastas lá (`C:/...`, sem diferenciar maiúsculas).

## 1.0.2

**Mais espaço para o terminal**
- **Avisos ao lado, não mais em cima do terminal.** A faixa "💾 N sugestões para guardar", o cartão "Guardar isto para as
  próximas conversas?" e o "Onde você parou" agora ficam numa seção **Avisos**, no topo do painel da direita. Cada
  sugestão diz de qual terminal veio (clique para ir até ele). A seção abre e fecha pelo título e mostra quantos avisos há.
- **Painel da direita recolhível.** Uma seta na borda recolhe o painel inteiro e o terminal ganha a largura dele. Fica um
  botão fino na borda, com o número de avisos, para trazer de volta. A Bancada lembra como você deixou.

## 1.0.1

**Correções**
- **O Claude não pergunta mais "Adding a new directory" toda vez que você reabre a Bancada.** Ao reabrir um terminal, a
  conversa volta (`--resume`), mas antes aparecia o diálogo "Is this a directory you created or one you trust?" para a
  pasta de anexos (onde caem os recortes de tela), com "No, exit" marcado: dar Enter fechava o Claude. Agora essas pastas
  entram pelo arquivo de ajustes que a Bancada já entrega ao Claude (`permissions.additionalDirectories`), que dá o mesmo
  acesso aos arquivos sem o diálogo. Com motor, a pasta do projeto também (quando o Claude ainda não confia nela; se ele
  já confia, continua como antes, para as skills da pasta seguirem carregando). A Bancada não escreve nos ajustes do
  Claude do usuário: só no arquivo dela, por terminal.
- **Tabela do Claude "quebrada" no terminal.** Quando o painel mudava de largura enquanto o terminal estava abrindo, o
  processo nascia com a largura antiga e ficava maior que a área visível; o Claude desenhava tabelas largas demais e a
  linha quebrava. Agora, ao ligar o processo, a Bancada reenvia o tamanho de agora.
- **Faixa "💾 N sugestões para guardar":** novos botões **Guardar todas as antigas** e **Descartar todas as antigas**
  (com confirmação e a contagem), só para as pendências anotadas antes da 1.0. Texto novo da IA continua um a um. Só no
  computador (não aparece no celular).

## 1.0.0 (em preparação)

> Quem tem a 0.8.0 recebe pela atualização automática (ou Ajustes → Procurar atualização) e ela instala quando você
> **sai** da Bancada (menu Bancada → Sair, ou Sair na bandeja do Windows; fechar a janela só esconde). Quem está na 0.7.x
> instala uma vez à mão (ver `docs/INSTALAR.md`). Projetos, notas e ajustes continuam.

**Atualização sem susto e ícone**
- **Buscar atualizações** à vista: no topo dos Ajustes, no menu Bancada (Mac), no menu Ajuda e na bandeja (Windows). O
  cartão diz em português o que está acontecendo: procurando, "você já tem a mais nova", "baixando 37%", "pronta" e o
  que fazer em cada erro (sem internet, GitHub fora, falha de segurança, cópia que não se atualiza sozinha).
- **Atualizar agora**: fecha, instala e abre de novo sozinha, sem esperar você sair. Com terminal aberto, pergunta antes.
  Se você fechou a janela e a Bancada ficou na bandeja, o aviso "Atualização pronta" continua na lateral.
- **Ícone da Bancada** (Ajustes): 6 estilos (preto, branco ou só o logo; quadrado ou redondo; com brilho) ou o padrão do
  sistema. Vale na hora no Dock (Mac) e na barra de tarefas (Windows); o ícone do Finder/Launchpad e do instalador não muda.
- **Voltar para a versão anterior** (Ajustes), só com a cópia que a própria Bancada guardou e conferiu.
- Atualização em etapas (a Release pode chegar primeiro para uma parte das máquinas). Detalhes em `docs/ATUALIZACAO.md`.

**Windows**
- **Print que não chegava no terminal**: o Claude Code apaga as contrabarras de um caminho colado (`C:\Users\…` virava
  `C:Users…`). Agora o caminho vai com barras normais e entre aspas, e a imagem também fica na área de transferência
  (Alt+V no Claude, se precisar).
- **Voz**: o modelo fica em `%LOCALAPPDATA%`, o computador mais fraco usa um modelo menor sozinho, os erros dizem o que
  fazer e há o botão **Testar meu microfone**.
- Checagem avisa do **Controle Inteligente de Aplicativos** (que bloqueia o instalador sem botão). `docs/WINDOWS.md` novo.

**Segurança e permissões**
- O que a IA escreve para lembrar (pendência, decisão, "onde parei") **só entra nas próximas conversas depois que você
  aprova** no cartão "Guardar isto?".
- Nível iniciante: o Claude trabalha no **modo automático**; quando ele barra algo arriscado, aparece o cartão
  **"A IA foi barrada"** explicando o porquê. O modo aparece na faixa do terminal.
- Pedido de aprovação não passa despercebido: selo e pulo no Dock, destaque na fila e lembrete a cada 2 min.
- Os hooks se ajustam à versão do Claude Code instalada (versão antiga não abre aviso estranho).
- "Abrir ao ligar o computador" virou opção nos Ajustes.

**O que a IA fez**
- Ao fim de cada turno, **"o que mudou"** em até 5 linhas; na aba Mudanças, **comentário por linha** que vai para a IA num
  pedido só (sem Enter). **"O que a IA fez?"** em linguagem simples e **"Está certo?"**. **Glossário** nos Ajustes.

**Dividir tarefa entre agentes**
- **Dividir em tarefas**: a IA propõe de 2 a 5 partes, você edita e aprova, e cada parte vira uma Tarefa isolada com
  terminal próprio. Aba **Dividida** com o estado e o "o que mudou" de cada parte, e **Juntar** por parte.

**Retomar**
- **Onde você parou** em 3 linhas ao abrir o projeto, aba **Decisões** (com `DECISOES.md` no projeto) e **lembretes com
  hora** ("amanhã às 10h", "daqui 2 horas"), com aviso do sistema e no celular.

**Produção** (⌘⇧D / Ctrl+Shift+D)
- Painel com andamento por projeto, o que está travado, quanto você produziu (commits, pendências, horas de agente) e
  quanto sobra do limite do Claude e do Codex. Tudo calculado no seu computador.

<!-- v1.0 cel -->
**Celular e primeiros passos**
- **macOS 13 (Ventura) ou mais novo** é o mínimo (o Electron 44+ não roda no macOS 12). A Checagem avisa em português se o Mac
  for mais antigo.
- **Ferramentas da Apple**: a Checagem confere se as ferramentas de linha de comando (que trazem o git) estão instaladas e
  tem o botão **Instalar ferramentas da Apple**.
- **Celular**: selo "N esperando você" com vibração, campo **Pedir tarefa** (toque no microfone do teclado para ditar; a
  tarefa é colada no terminal, sem Enter no nível iniciante), guia de uso fora de casa pela VPN e aviso na tela de pareamento
  se a conexão é pelo Tailscale. Veja `docs/CELULAR.md`.
<!-- v1.0 cel (fim) -->

**Ainda não testado em máquina real** (testado só por teste automático ou no runner do GitHub)
- Windows: o Claude aceitando o caminho com barras normais, recorte com 125/150 % e 2 monitores, voz, selo da barra de
  tarefas, instalar por cima.
- Celular real (iPhone): selo, Pedir tarefa por ditado, cartões.
- Primeira atualização real 0.8.0 → 1.0.0.

## 0.9.0 — 30/11/2026

> Projetos, notas e ajustes continuam.

**Para quem está começando**
- Primeira abertura pergunta: **Sou iniciante** ou **Sei usar agentes de programação** (troca em Ajustes → Nível).
  No iniciante, todo botão tem explicação (passe o mouse ou toque) e as dicas de primeira vez aparecem uma de cada vez.
- **Conversa Simples** (＋ Nova conversa na lateral): um chat com a IA sem criar projeto nem escolher pasta, para
  dúvida, pesquisa ou ideia sem nome. O guia da Bancada conhece seus projetos: se o assunto é de um deles, oferece levar
  a conversa para lá; se está virando projeto, oferece criar a pasta certa (README, instruções para a IA, contexto).
  Nada é criado sem o seu clique. Ficam as 3 últimas conversas e até 20 resumos (o que vira projeto sai do rascunho).
- **Nuvem (GitHub) sem confusão**: no projeto, "Tudo guardado na nuvem" / "3 mudanças só neste computador", com
  **Guardar versão**, **Mandar para a nuvem** e **Trazer novidades**. Conectar a conta pelo login oficial (a Bancada não
  vê senha nem token), repositório novo **privado** por padrão, abrir projeto que já está no GitHub, trocar de conta.
  Nunca manda sozinha nem força por cima da nuvem.

**Imagem e voz**
- 📷 **Recorte próprio**: a tela congela, você arrasta e a imagem cai direto no terminal em que estava (sem prévia).
  No shell dá para Desfazer por 5 s; na IA, apague o [Image].
  No Windows, a Ferramenta de Captura continua como opção em Ajustes.
- 🎤 **Áudio com trava**: segure para gravar, **arraste para cima** para travar (pode soltar e falar até 5 min),
  **arraste para a esquerda** para cancelar. Teclado: segure o atalho, ↑ trava, Esc cancela.

**Atenção**
- **Permissão por cartão**: quando o Claude pede permissão, aparece um cartão com o comando inteiro: Permitir · Negar ·
  Sempre nesta sessão (no celular, só Permitir/Negar). O terminal continua funcionando junto.
- **Quem precisa de mim** (⌘⇧P / Ctrl+Shift+P): uma lista só, na ordem do que mais trava você.
- **Modo foco**: os avisos esperam a próxima pausa (exceto algo travado há mais de 15 min). Resumo às 09:00, 13:00 e
  17:30 (editáveis). Faixa discreta com mais de 5 agentes ao mesmo tempo; "esfriando" em projeto parado há 2 dias.
- **Já vi / Arquivar** terminais (a conversa fica guardada).
- Estados novos: limite atingido (com a hora que zera), erro de login, erro, encerrada. O Claude abre sabendo onde
  parou no projeto (desligável por projeto). Limite do plano do Codex no topo.

**Trabalho**
- **Tarefa isolada**: uma cópia separada do projeto para a IA trabalhar (branch `tarefa/…`), com Concluir (junta, sem
  forçar) ou Descartar. Nunca manda para a nuvem.
- **Projeto com várias pastas**: adicionar e remover pela tela; o terminal novo pergunta em qual pasta abre.

## 0.8.0 — 16/11/2026

> **Quem tem a 0.7.x (Windows ou Mac):** a 0.7 não sabe se atualizar. Instale a 0.8.0 **por cima, uma última vez**
> (Windows: feche a Bancada pelo ícone ao lado do relógio → Sair e rode o instalador; Mac: arraste a Bancada nova para
> Aplicativos e substitua). Projetos, notas e ajustes continuam. Da 0.8.0 em diante ela se atualiza sozinha.

**Instalar e atualizar**
- Atualização automática nos dois sistemas: procura 1× por dia (ou em **Ajustes → Atualização → Procurar atualização**),
  baixa em segundo plano, confere e avisa *"Nova versão 0.8.x — instala quando você fechar"*. Instala só ao sair; dá
  para desligar. Windows pelo electron-updater; Mac por um atualizador próprio que confere o SHA-512 e a assinatura do
  app novo (mesma identidade do instalado) antes de trocar. Nunca aceita versão mais velha; só fala com o GitHub.
- O aviso de versão nova (`latest.yml` / `latest-mac.yml`) vem **assinado** (Ed25519) e a Bancada confere com a chave
  fixa no app antes de aceitar; o arquivo baixado tem de ter o SHA-512 desse aviso assinado. Sem assinatura válida,
  não atualiza (fica no registro). Publicar uma Release sem a chave de quem assina não instala nada em ninguém.
- Mac **universal** (chip Apple e Intel, macOS 12+) em `.dmg` e `.zip`, assinado sempre com a mesma identidade: as
  permissões do Mac não precisam ser dadas de novo a cada versão.
- Release com `SHA256SUMS.txt`; o motor de voz é compilado da fonte oficial (Mac) ou vem do zip oficial conferido (Windows).

**Voz e imagem**
- 🎤 **Voz no terminal**: segure para falar, solte e o texto cai no terminal sem Enter; toque alterna; Esc cancela
  (⌘⇧M / Ctrl+Shift+M). Reconhecimento local (whisper.cpp), modelo baixado uma vez (≈ 550 MB), áudio apagado.
- 📷 **Recorte de tela** direto para o terminal (⌘⇧R / Ctrl+Shift+R), sem passar pela Área de Trabalho, com prévia
  Enviar/Cancelar. No celular, o 📷 abre a câmera ou a galeria e a foto vai para o terminal do computador.

**Escritório**
- Mostra tudo o que roda no projeto: tarefas em segundo plano, agentes e subagentes, monitores, terminais comuns
  (`npm run dev`, testes, build), servidor local e git. Pose "acompanhando · N" quando o turno acabou mas há coisas
  rodando; tarefa calada aparece como "rodando em silêncio", não "sem sinal". Codex e Google aparecem pelo terminal.

**Primeira abertura e ajuda**
- Acha projetos com git em Documentos, Área de Trabalho, Developer, Projects e repos; motor "Nenhum" por padrão.
- **Checagem** de cada IA (instalada → conectada → plano) com o conserto em português; sem plano do Claude, sugere o Codex.
- Resumo por IA vem desligado em instalação nova (a primeira abertura pergunta).
- **Relatar problema** (Ajustes → Problemas): copia um relatório curto, sem terminal, conversa ou senha. Registro de
  erros com tamanho limitado. Cartões curtos "Como foi a semana?" e "Travou?".
- **Medidor de limite** do Claude ("Limite 5 h · semana"), âmbar a partir de 80%, encadeado com a sua barra de status.

**Windows**
- Textos do Windows (sem "Finder", "⌘" ou "Mac" na tela).
- Hooks bem mais leves: `cmd.exe` + a própria Bancada em modo leve no lugar de um PowerShell por evento.
- A voz precisa do runtime do Visual C++ (a Checagem confere e mostra o link oficial).

**Segurança (revisão de 16/11)**
- **Barra de status encadeada:** a Bancada passa a encadear **só a barra do próprio usuário** (`~/.claude/settings.json`
  e `~/.claude/settings.local.json`). O `statusLine` que um projeto declara no `.claude/` da pasta dele **não roda mais**
  pela Bancada (um repositório baixado traria o próprio comando). Respeita o `disableAllHooks` do usuário, e uma barra que
  passa dos 2 s é encerrada junto com os processos filhos.

**Ainda não testado em máquina real (vai no próximo retorno):** atualização 0.8.0 → 0.8.1 nos dois sistemas, voz e
`hook.cmd` num PC Windows, Mac Intel físico.

## 0.7.1 — 14/11/2026

- Corrige a tela travada da 0.7.0 (erro de aspas no `app.js`) e acrescenta um teste que compila todos os scripts da tela.
- Segurança: origem das chamadas internas conferida também no Windows, caminho de rede recusado, aspas do PowerShell,
  git sem `fsmonitor`, navegação e revogação de aparelhos mais rígidas, markdown mais seguro; Electron 45.3.2 com
  proteções de execução (fuses) ligadas.

## 0.7.0 — 14/11/2026

- **A Bancada roda no Windows** 10 (1809+) e 11, x64: instalador por usuário (sem administrador), terminais em
  PowerShell, atalhos com Ctrl, instaladores oficiais das IAs (`.ps1`), hooks do Claude, acesso pelo celular via Tailscale.
- Guia em [docs/WINDOWS.md](docs/WINDOWS.md). Sem atualização automática nesta versão (chegou na 0.8.0).
