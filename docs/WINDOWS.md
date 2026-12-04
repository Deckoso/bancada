# Bancada no Windows

A Bancada roda no Windows 10 (versão 1809 ou mais nova) e no Windows 11, em PCs de 64 bits (x64). Este guia é da **1.0**.
Tudo o que é descrito aqui como "provado" roda no **CI do GitHub em um Windows de verdade** (`.github/workflows/ci.yml`,
pasta `test/windows-ci`): terminal (ConPTY), colagem do recorte, proteção do git, `hook.cmd` com acento e voz.

> **Tem a 0.7.1 (ou a 0.7.0) instalada?** Ela ainda não sabe se atualizar. **Baixe uma vez** o instalador da 1.0
> (`Bancada-Setup-1.0.0-windows-x64.exe`), feche a Bancada (ícone ao lado do relógio → **Sair**) e rode o instalador por
> cima. Projetos, notas, terminais e ajustes continuam (ficam em `%APPDATA%\Bancada`, fora do app). Da 0.8 em diante ela se
> atualiza pelos Ajustes (veja **Atualização**).

## Instalar

1. Baixe `Bancada-Setup-<versão>-windows-x64.exe` na página de [versões](https://github.com/Deckoso/bancada/releases).
2. Dê dois cliques no arquivo. A instalação é só para o seu usuário, não pede senha de administrador e termina sozinha. A Bancada abre no fim.
3. Ficam um atalho na Área de Trabalho e outro no menu Iniciar. A Bancada é instalada em `%LOCALAPPDATA%\Programs\Bancada`; os
   seus dados ficam em `%APPDATA%\Bancada` e o modelo de voz em `%LOCALAPPDATA%\Bancada\voz`.
4. Para conferir o arquivo antes: `certutil -hashfile Bancada-Setup-<versão>-windows-x64.exe SHA256` no PowerShell e compare
   com o `SHA256SUMS.txt` da mesma página.

Para desinstalar: **Configurações → Aplicativos → Bancada → Desinstalar**. Os seus dados continuam; para apagar tudo, apague
também `%APPDATA%\Bancada` e `%LOCALAPPDATA%\Bancada`.

### Se o Windows reclamar do instalador

A Bancada ainda não tem certificado de assinatura de código (custa caro e é anual; existe assinatura gratuita para
projetos de código aberto, mas o pedido ainda não foi feito). Por isso o Windows desconfia do arquivo. Há duas telas possíveis:

**1. "O Windows protegeu o computador" (SmartScreen, tela azul).** Acontece na primeira vez de cada versão.

1. Clique no texto **Mais informações** (o botão **Não executar** é o único visível antes).
2. Aparece o botão **Executar assim mesmo**. Clique nele.
3. O instalador abre normalmente. Nas próximas vezes dessa versão o aviso não volta.

*(Imagens do passo a passo: pendentes, precisam de uma captura num Windows real; veja "Pendências" no fim.)*

**2. Bloqueio SEM botão para continuar: Controle Inteligente de Aplicativos (Windows 11).** Em **Segurança do Windows →
Controle de aplicativos e navegador → Configurações do Controle Inteligente de Aplicativos** há três estados:

| Estado | O que acontece com a Bancada |
|---|---|
| **Desativado** | Cai no caso 1 (SmartScreen): "Executar assim mesmo" resolve. |
| **Avaliação** | Aceita, mas pode ligar sozinho depois de alguns dias de uso do PC. |
| **Ativado** | Bloqueia programa sem assinatura **e não oferece "Executar assim mesmo"**: a Bancada não instala nem se atualiza. |

Se estiver **Ativado**, a escolha é de quem cuida do PC: ou o PC fica sem a Bancada, ou desliga-se o recurso. Atenção: **depois
de desligado, o Windows não deixa religar** sem reinstalar o Windows. A Bancada lê esse estado (só leitura) e mostra em
**Ajustes → Windows** se ele vai atrapalhar. Quando houver assinatura de código, este caso deixa de existir.

## Atualização

- **Ajustes → Atualização → Buscar atualizações** procura uma versão nova na página oficial de versões e, achando, baixa em
  segundo plano. **Atualizar agora** instala na hora (a Bancada pede confirmação se houver terminal trabalhando); a Bancada
  fecha, instala e abre sozinha. Sem clicar, a versão instala quando você sai de verdade (ícone ao lado do relógio → **Sair**).
- Segurança: só fala com o GitHub (saída HTTPS; nenhuma porta aberta). O `latest.yml` vem **assinado** (Ed25519,
  `latest.yml.sig`) e a Bancada confere com a chave fixa dentro do app; depois do download confere o **SHA-512** do instalador e
  só então instala. Sem assinatura válida ou com hash diferente: não instala e apaga o arquivo. **Nunca** aceita versão mais
  velha. Atualização só por **Release** assinada, nunca por branch.
- Se a atualização não funcionar (Controle Inteligente de Aplicativos ligado, antivírus, rede de empresa), a página das versões (link nos **Ajustes →
  Atualização**, ou o endereço acima) tem o instalador novo para rodar por cima.

## Conectar uma IA

**Ajustes → Assistentes de IA → Instalar** e depois **Entrar na minha conta**, igual ao Mac. A Bancada usa os instaladores oficiais para Windows:

| IA | Instalador | Onde fica |
|---|---|---|
| Claude | `https://claude.ai/install.ps1` | `%USERPROFILE%\.local\bin\claude.exe` |
| Codex | `https://chatgpt.com/codex/install.ps1` | `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe` (ou `CODEX_INSTALL_DIR`); a pasta entra na frente do PATH dos terminais (1.0.4) |
| Google (agy) | `https://antigravity.google/cli/install.ps1` | `%LOCALAPPDATA%\agy\bin\agy.exe` |

**Recomendado:** instale também o [Git para Windows](https://git-scm.com/downloads/win). Com ele o Claude roda os comandos pelo Git Bash, como no Mac, e as abas **Arquivos** e **Mudanças** mostram o git. Sem ele o Claude usa o PowerShell, o que também funciona.

## Voz no terminal 🎤

Segure o 🎤 no cabeçalho do terminal (ou **Ctrl+Shift+M**), fale e solte: o texto aparece no terminal **sem Enter**. Um toque
liga e trava a gravação; **Esc** cancela. Serve para o Claude, o Codex ou qualquer programa do terminal.

- O reconhecimento é o whisper.cpp **no próprio PC** (sem internet depois de baixar o modelo). **Ajustes → Voz no terminal →
  Baixar voz.** O áudio é apagado logo depois.
- **Onde fica o modelo:** `%LOCALAPPDATA%\Bancada\voz` (não mais em `%APPDATA%`, que pode sincronizar com a rede da empresa ou
  o OneDrive). Quem já tinha baixado numa versão anterior não baixa de novo: a Bancada move os arquivos sozinha na primeira abertura.
- **Três modelos:** *Preciso* (≈ 550 MB), *Rápido* (≈ 180 MB) e *Leve* (≈ 60 MB). Num PC com até 4 núcleos ou menos de 8 GB de
  memória a Bancada já começa no *Leve*. Se a voz demorar demais (a frase estourou o tempo, ou duas frases seguidas foram bem
  mais lentas que a fala), **ela desce sozinha um degrau** (Preciso → Rápido → Leve), baixa o modelo menor em segundo plano e
  avisa na tela e na Checagem. Dá para voltar ao mais preciso em **Modelo**.
- **Testar meu microfone:** em **Ajustes → Voz no terminal**. Abre o microfone por 3 segundos, mostra se o som chegou e, se
  não, diz o motivo (bloqueado, ausente, ocupado). Nada é gravado.
- **Permissão de microfone do Windows.** A Bancada é um aplicativo **da área de trabalho**, e o Windows tem um interruptor
  separado para esse tipo. Em **Configurações → Privacidade e segurança → Microfone** ligue os três: **Acesso ao microfone**,
  **Permitir que aplicativos acessem seu microfone** e, mais abaixo, **Permitir que aplicativos da área de trabalho acessem seu
  microfone**. Em PC de empresa essa chave pode estar travada pela TI.
- **Runtime do Visual C++:** o motor precisa do "Microsoft Visual C++ Redistributable (x64)", que muitos PCs já têm. A
  Checagem confere e, se faltar, leva ao instalador oficial da Microsoft (`https://aka.ms/vs/17/release/vc_redist.x64.exe`).
- **Mensagens de erro:** o motor devolve o código de saída do Windows e a Bancada traduz: DLL faltando → instalar o runtime;
  bloqueio do antivírus ou do Controle Inteligente de Aplicativos → liberar a Bancada; processador sem uma instrução
  necessária → trocar para o modelo *Rápido* ou *Leve*; travou ou faltou memória → fechar programas pesados.
- **Velocidade:** só o processador faz o trabalho. Em PC comum, espere alguns segundos por frase de ~10 s; a Checagem mede no
  seu PC.

## Recorte de tela 📷

Clique em 📷 no cabeçalho do terminal (ou **Ctrl+Shift+R**). A tela congela, você arrasta um retângulo e solta: a imagem vai para
`%APPDATA%\Bancada\anexos` (apagada em 14 dias) e o **caminho** entra no terminal que estava em foco no momento do clique, sem
Enter. **Esc** cancela. Funciona com vários monitores e com ampliação de 125%, 150% e mais.

- **Como o Claude recebe a imagem:** o caminho vai entre aspas e **com barras normais** (`'C:/Users/Ana/AppData/Roaming/Bancada/anexos/…png'`).
  Motivo: o Claude Code apaga contrabarras de qualquer texto colado que pareça caminho (é o "desescape" de arrastar arquivo no
  Mac e no Linux); num caminho do Windows com contrabarras ele enxergava `C:UsersAna…` e não achava a imagem. Foi a causa mais
  provável do "o print não chegou no terminal" da 0.8.
- **Alt+V como reserva:** a Bancada também deixa a imagem na **área de transferência**. Se o Claude **não** mostrar `[Image #1]`
  depois do recorte, aperte **Alt+V** (no Windows e no WSL o Claude cola imagem com Alt+V, não com Ctrl+V; documentação:
  [Interactive mode → General controls](https://code.claude.com/docs/en/interactive-mode#general-controls)).
- **O foco volta para a Bancada** ao terminar o recorte, para o que você digitar a seguir ir para o terminal e não para outro
  programa.
- **Plano B:** se a captura própria não funcionar no seu PC, a Bancada abre a **Ferramenta de Captura** do Windows e avisa por
  quê. Também dá para escolher esse modo em **Ajustes → Recorte de tela**. Nele a imagem sai da área de transferência (a
  Bancada espera até 30 s).
- **Cópias fora da Bancada:** a Ferramenta de Captura do Windows 11 pode guardar sozinha uma cópia em **Imagens\Capturas de
  Tela** (às vezes no backup do OneDrive), e o recorte fica no histórico da área de transferência (Win+V). Isso não é apagado
  pela Bancada. Para evitar: Ferramenta de Captura → Configurações → desligue "Salvar capturas de tela automaticamente"; e
  **Configurações → Sistema → Área de transferência** → histórico desligado.
- No celular, o 📷 do terminal abre a câmera ou a galeria e a foto vai para o terminal do PC.

## Hooks mais leves

Para mostrar o estado de cada IA (trabalhando, esperando você, terminou) e o Escritório, o Claude avisa a Bancada a cada
passo. Na 0.7 cada aviso abria um PowerShell (medido como referência: ~0,3 s e ~110 MB por vez; o modo leve, ~0,06 s e ~13 MB). Na 0.8 o aviso é um `cmd.exe` curto que roda a
própria Bancada em modo leve (`hook.cmd`, gerado em `%APPDATA%\Bancada\hooks`), bem mais rápido e leve. Nada é escrito
nas configurações do Claude: os hooks vão só nos terminais abertos pela Bancada. (Reserva, se algo der errado no seu PC:
variável de ambiente `BANCADA_HOOKS_PS=1` volta ao PowerShell.)

## O que muda em relação ao Mac

| No Mac | No Windows |
|---|---|
| ⌘1 … ⌘5 (projeto em foco) | Ctrl+1 … Ctrl+5 |
| ⌘T (novo terminal) | Ctrl+Shift+T |
| ⌘J (Hoje) | Ctrl+Shift+J |
| ⌘\\ (dividir a tela) | Ctrl+Shift+\\ |
| ⌘↩ (salvar nota/prompt) | Ctrl+Enter |
| ⌥Space (anotar de qualquer lugar) | Alt+Espaço |
| ⌘⇧M (voz) | Ctrl+Shift+M |
| ⌘⇧R (recorte de tela) | Ctrl+Shift+R |
| ⌘C / ⌘V no terminal | **Ctrl+C copia se houver texto selecionado**; sem seleção, interrompe, como sempre. Ctrl+V cola. Ctrl+Shift+C também copia |
| ⌘K limpa o terminal | Ctrl+Shift+K |
| Terminal: zsh | Terminal: PowerShell |
| Finder / Safari | Explorador de Arquivos / navegador padrão |

Ctrl+T, Ctrl+J, Ctrl+F e Ctrl+R sozinhos continuam com o terminal, porque o Claude usa esses atalhos.

Fechar a janela não fecha a Bancada: ela continua no ícone ao lado do relógio, com os terminais rodando. Para sair de verdade, clique com o botão direito nesse ícone e escolha **Sair**.


## Limitações conhecidas

- **Resposta de cartão depois que a conversa acabou:** no Mac, se o Claude que perguntou já fechou, a resposta é colada no terminal quando ele ainda é o programa aberto ali. No Windows não dá para saber com segurança qual programa está em primeiro plano, então a Bancada **não cola nada** e avisa. Responder com o Claude aberto funciona normalmente.
- **Acesso pelo celular:** funciona pelo Tailscale, como no Mac. Na primeira vez em que você ligar, o Firewall do Windows pergunta se a Bancada pode receber conexões. Ela só escuta no endereço do Tailscale.
- **Microfone no celular:** o navegador do celular só libera o microfone em HTTPS; pelo Tailscale a voz fica só no computador.
- **Nome do programa em primeiro plano:** o terminal do Windows não diz qual programa está rodando; por isso a Bancada não
  cola respostas de cartão "às cegas" quando o Claude já fechou, e o "Desfazer" do recorte pode aparecer mesmo com o Claude
  aberto (ele só apaga o caminho se você não digitou nada depois).
- **Sem assinatura de código:** SmartScreen na primeira vez de cada versão e, com o Controle Inteligente de Aplicativos
  **Ativado**, bloqueio sem saída (veja acima).

## Pendências (precisam de uma pessoa com um PC Windows)

- Imagens do passo a passo do SmartScreen e do Controle Inteligente de Aplicativos em `docs/img/` (capturas reais).
- Conferir no PC do dono e do pai: recorte colando `[Image #1]` no Claude, voz transcrevendo e **Testar meu microfone**.
  Se algo falhar, **Ajustes → Problemas → Relatar problema** (o diagnóstico traz o motivo).

## Gerar o instalador (para quem desenvolve)

Dá para gerar no Mac ou no próprio Windows, com Node.js 20+:

```bash
npm ci --ignore-scripts      # o Windows usa os binários prontos do node-pty e do better-sqlite3
npm run dist:win             # → dist-win/: .exe + .exe.blockmap + latest.yml + SHA256SUMS.txt
npm run release:pack         # (depois do dist:mac também) junta em release/ só o que vai para a Release e assina os .yml
```

O `latest.yml`, o `latest.yml.sig` e o `.blockmap` são o que a atualização automática lê: sobem para a Release junto com o `.exe` (sem o `.sig`, ninguém atualiza). A chave que assina fica só na máquina de quem publica (`~/.config/bancada-assinatura/atualizacao-ed25519.pem`), nunca no repositório. O motor de voz vem do zip oficial do whisper.cpp, conferido por SHA-256 fixo. O instalador sai sem assinatura. Os módulos nativos (terminal e banco) já vêm compilados para Windows dentro dos pacotes, então não é preciso ter Visual Studio.
