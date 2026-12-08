# Diário de mudanças da Bancada

Quem mexe no repositório escreve aqui, **com a entrada mais nova no topo**. Assim cada pessoa (e o Claude de cada uma)
sabe o que a outra fez sem precisar perguntar. Leia as últimas entradas antes de começar e escreva uma ao terminar
(regras em [`CLAUDE.md`](../CLAUDE.md)).

Formato:

```
## AAAA-MM-DD — quem (pessoa · Claude)
- **Mudou:** o quê, onde (arquivos/áreas principais) e o PR/commit.
- **Testado:** como (testes, app aberto, Windows/Mac).
- **Pendente:** o que ficou pela metade ou quebrado.
- **Para a outra pessoa:** o que precisa saber, revisar ou decidir ("pedir revisão de segurança" quando mexer em
  atualização, celular, arquivos ou hooks).
```

---

## 2026-12-08 (1.1.1 publicada) — Deckoso (Claude)
- **Mudou:** `main` 667163b (squash do PR #7) e Release v1.1.1 (latest, Mac + Windows). Regra nova no `CLAUDE.md`: tudo
  vale para Mac E Windows na mesma versão.
- **Testado:** CI verde no Mac e no Windows (app empacotado, copiar/colar). Sem login: manifestos 1.1.1, assinaturas OK,
  hash do .exe e do .zip batem. App empacotado do Mac aberto oculto: terminal roda e o ▾ da Nova conversa existe.

## 2026-12-08 (1.1.1, branch conversa-escolher-ia) — Deckoso (Claude)
- **Mudou:** Conversa Simples com escolha de IA por conversa. `chat-ui.js`: ▾ ao lado de "Nova conversa" (menu com as
  IAs, a principal primeiro, não instaladas desligadas); `app.js`: `newChat(engine)`, barra de abas da Conversa com um
  botão por IA instalada; `index.js` `chats:create`: IA pedida e não instalada → erro `NOT_INSTALLED` com o caminho de
  instalar. O motor das conversas (`chat.js`) já aceitava `claude|codex|agy`.
- **Testado:** `npm test` 770/771 (a falha é a conhecida do `files.test.js`); app de dev oculto: ▾ → Codex abriu a
  conversa no Codex; pedir Google sem instalar devolve o aviso; barra de abas com "+ ✳︎ Claude" e "+ ◎ Codex".
- **Para a outra pessoa:** a IA local continua fora da Conversa Simples (decisão da 1.1.0).

## 2026-12-07 (1.1.0 publicada) — Deckoso (Claude)
- **Mudou:** `main` 4be971a (squash do PR #5, já com a 1.0.5) e Release v1.1.0 (latest, Mac + Windows).
- **Testado:** CI verde no Mac e no Windows (Codex instalado de verdade, app empacotado, copiar/colar). App empacotado
  do Mac aberto oculto: terminal roda, assinatura e travas da janela OK. Sem login: manifestos 1.1.0, assinaturas OK,
  hash do .exe e do .zip batem com os manifestos.
- **Atenção no build:** `npm ci` no `~/bancada-build` cria `node_modules/node-pty/bin/darwin-arm64-*`, que quebra o
  universal do Mac; apagar essa pasta antes do `dist:mac` (o node-pty carrega de `build/Release` ou `prebuilds/`).
- **Pendente:** IA local num Windows com servidor real.

## 2026-12-07 (1.1.0 final = 1.0.5 + IA local) — Deckoso (Claude)
- **Mudou:** `main` (1.0.5: IA principal + copiar/colar) juntado no `ia-local` (1.1.0). Conflitos só de soma: `app.js`
  (ícone ⌂ + AI_TOKEN/AI_LABEL; "Novo terminal" com IA local e seleção da IA principal; Ajustes com IA principal e IA
  local), CHANGELOG (1.1.0 em cima da 1.0.5), diário e versão (fica 1.1.0).
- **Testado:** `npm test` 771/771; app de dev oculto: Ajustes mostram IA principal e IA local (servidor).
- **Para a outra pessoa:** o Mac do Victor tinha um build de teste da 1.1.0; a final é instalada nele à mão (o
  atualizador não troca versão igual).

## 2026-12-07 (1.0.5 publicada) — Deckoso (Claude)
- **Mudou:** `main` 17e495c (squash do PR #6) e Release v1.0.5 (latest, Mac + Windows), manifestos assinados.
- **Testado:** CI verde no Mac e no Windows, com a prova nova de copiar/colar no app empacotado (print colado, Ctrl+C,
  Ctrl+V, menu). Sem login: os dois manifestos dizem 1.0.5, assinaturas OK, hash do .exe bate com o `latest.yml`.
- **Pendente:** a 1.1.0 (PR #5, ia-local) precisa receber o `main` antes de sair (conflito esperado em Ajustes, CHANGELOG e
  diário).

## 2026-12-07 (1.0.5, branch ia-principal) — Deckoso (Claude)
- **Mudou:** ajuste "IA principal" (`ai_main`: auto | claude | codex | google). Regra única em `app/main/ai-main.js`
  (`pickMain`: escolhida se instalada, senão o automático de antes), espelhada em `mainAi()` no `app.js`. Usam a regra:
  `chats:create` e `cel:pedirTarefa` (`index.js`, `cel.js`), `defaultTerminal`, botão rápido da barra de abas
  (`quickClaude(skip, ai)`), seleção inicial do "Novo terminal". Campo em Ajustes → Assistentes de IA (`mainAiField`,
  grava na hora). `validate.js` só aceita os 4 valores; o celular não pode mudar (fora de `REMOTE_SETTINGS`).
  Com motor e IA principal ≠ Claude, o 1º terminal é a IA principal na pasta do projeto (o motor é do Claude).
- **Testado:** `npm test` (744 de 745; a falha é a conhecida do `files.test.js`, identidade git global desta máquina).
  Testes novos `test/unit/ai-main.test.js` e um caso no `cel.test.js`. App de dev oculto com dados de teste: Ajustes →
  IA principal = Codex, botão virou "+ ◎ Codex" e abriu o Codex; Nova conversa gravou `engine = codex`.
- **Pendente:** conferir no Windows real; a 1.1.0 (PR #5, branch ia-local) mexe nos mesmos Ajustes: ao juntar, manter os dois.
- **Para a outra pessoa:** o ⚡ "sem permissões" continua só para o Claude.
- **Mudou também (copiar/colar, relato de usuários):** o Electron 45.5 trocou a área de transferência do processo principal
  pela assíncrona (`readText`/`writeText` → Promise, `read()`/`write()` com ClipboardItem; `readImage`/`writeImage`/
  `availableFormats`/`readBuffer` não existem mais). Novo `app/main/clip.js` (adaptador das duas APIs); `attach:clipboard`,
  `winClipImage`, `diag:report` e a vigia do plano B do recorte (`screen-shot.js`, `snapshot` assíncrono, uma leitura por
  vez) passam por ele. Canais `clip:read`/`clip:write` (BLOCKED no celular). `terminals.js`: Ctrl+C/Ctrl+V do Windows e o
  menu do botão direito (Copiar/Colar/Selecionar tudo) usam esses canais; colar via `term.paste` (respeita o modo de
  colagem do programa); `macOptionClickForcesSelection`. Causa extra do Windows: `navigator.clipboard` pede permissão e o
  nosso `setPermissionRequestHandler` só libera microfone.
  **Testado:** `test/unit/clip.test.js` (6 casos); app de dev oculto com a área de transferência real do Mac: print colado
  vira arquivo no terminal, Copiar e Colar pelo menu (o `echo` colado rodou). **Pendente:** Ctrl+C/Ctrl+V num Windows real.

## 2026-12-07 (1.1.0, branch ia-local) — Deckoso (Claude)
- **Mudou:** botão "IA local" (BP-2026-12-04-001). Novos `app/main/tunnel.js` (ssh -L só 127.0.0.1), `localai.js`
  (ajustes, cliente HTTP só de saída, instalação do pi 1.8.0 + jiti 2.7.0 com sha512 fixo, rodando com
  `ELECTRON_RUN_AS_NODE`), `checkpoint.js` (ponto de volta em `refs/bancada/ia-local/*` com índice temporário; Desfazer
  limitado à pasta do projeto; hooks do git desligados; pathspec literal), `pi-guarda.js` (extensão do pi: ponto de volta
  antes de cada pedido, bloqueia escrita fora do projeto/`.git`/`.pi`/`~`/`@`/`file:`/link, limite de passos, estados
  no mesmo `events/<id>.log` do hook do Claude). `index.js`: ramo `bancada:local[:modelo]` no `pty:create`, canais
  `localai:*` (todos BLOCKED em `remote.js`), túnel solto no `pty:exit`/`kill`/quit. Tela: `localai-ui.js`, Ajustes,
  "+ ⌂ IA local", faixa do terminal com Desfazer. Guia `docs/IA-LOCAL.md`. `platform.js`: `sshBin`/`tarBin`.
- **Testado:** `npm test` (759 de 760; a falha é o `files.test.js` "mudanças…", que depende de identidade git global e já
  falhava no `main` desta máquina). Prova real contra um servidor llama-swap pelo túnel: instala em 2 s, cria arquivo
  em 21–39 s, Desfazer volta tudo e o `git status` fica limpo. App de dev oculto com dados temporários: prints dos Ajustes,
  da faixa e do diálogo do Desfazer. Revisão de segurança independente: 10 achados, todos corrigidos com teste
  (C1 guarda contornável com `~`, C3 Desfazer fora do projeto, C4 hooks do git, C5 extensões `.pi` do projeto…).
- **Pendente:** Windows com servidor real; o aviso "fd/ripgrep not found" do pi aparece em inglês ao abrir (inofensivo:
  essas ferramentas não estão ligadas); `pentest --quick` formal da ATHENA.
- **Para a outra pessoa:** **pedir revisão de segurança** (mexe em arquivos do projeto, git e processos externos). A
  IA local nunca vai para a Conversa Simples nem para o orquestrador.

## 2026-12-04 (1.0.4) — Deckoso (Claude)
- **Mudou:** (1) Codex no Windows: `platform.js` `aiCandidates` + `aiBinDirsWin` com `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`
  (lugar do `install.ps1` oficial, conferido no script: `$defaultVisibleBinDir`) e `CODEX_INSTALL_DIR`; `ai-tools.js` `envPath`
  põe essas pastas na frente do PATH; o instalador roda com System32 na frente do PATH (o `install.ps1` chama `tar` e, com o
  Git/usr/bin no PATH, pegava o GNU tar, que falha com `C:\` — achado pela prova nova no windows-latest). (2) Escritório piscando: `app.js` `renderPanel` não redesenha a aba Escritório por aviso de
  fundo (`sessions:changed` a cada 30 s, `data:changed`), só chama `Office.sync`; `office3d.js` `resize` ignora tamanho 0 /
  fora da tela e desenha logo após `setSize`.
- **Testado:** `npm test`; prova nova `test/windows-ci/ai-install.test.js` (instala Codex e Claude no windows-latest e confere
  `find`/`status`/PATH); smoke com app oculto: 3 anotações criadas com a aba Escritório aberta → antes a sala saía da tela 3×,
  depois 0× (mesmo elemento, canvas 630×480).
- **Pendente:** confirmar com o pai do Victor e o amigo (Windows real) depois que a 1.0.4 chegar pelo atualizador.
- **Para a outra pessoa:** quem instalou o Codex pelo npm (`%APPDATA%\npm\codex.cmd`) ainda não é achado; precisaria rodar `.cmd`
  com shell nas chamadas internas.

## 2026-12-02 (1.0.3) — Deckoso (Claude)

- Pedido do Victor ao ver a 1.0.2 instalada: a seção Avisos empilhada no topo do painel "fica horrível"; deve ser uma das abas.
  Feito: aba **Avisos** (primeira) com contagem no nome; o bloco `#avisos` mora fora do `#panel-body` (cartões continuam vivos
  entre trocas de aba) e só aparece com `body.tab-avisos`. Título recolhível da 1.0.2 removido (a aba substitui).
- Diálogo "Adding a new directory" ainda aparecia para `prompt-pad` ao abrir: `claudeTrustsDir` aceitava ancestral confiado
  ("Claudinho e Buchecha"), mas o Claude não. Agora só a pasta exata (`app/main/launch-dirs.js`, teste ajustado).
- Windows: `claudeTrustsDir` compara normalizado (barra `/`, sem maiúsculas no win32), formato do `~/.claude.json` lá; teste novo.
- 740/740 testes; CI Mac + Windows. Publicado como Release v1.0.3 (Mac + Windows) a pedido do Victor em 03/12.

## 2026-12-02 (1.0.2) — Deckoso (Claude)
- **Mudou:** avisos saíram de cima do terminal para a seção **Avisos** no topo do painel direito (`index.html` `#avisos`,
  `avisos-ui.js` novo, `approvals-ui.js` sem cartão sobreposto nem `#apr-strip`, `retomar-ui.js` monta em `#avisos-onde`).
  Painel direito recolhível (`#panel-toggle`, `body.panel-closed`, `bancada.panelClosed`); recolhido, o Escritório e a lista de
  arquivos param. `renderPanel` agora desenha em `#panel-body`. Celular: sem a seta (o painel já é gaveta); o botão "Painel" mostra a contagem.
- **Testado:** `npm test` (739); Bancada de desenvolvimento oculta com dados temporários e 8 sugestões + "onde parei":
  prints com avisos abertos, recolhidos, painel recolhido (botão com a contagem) e reaberto; sem erros na tela.
- **Pendente:** ver no celular real.
- **Para a outra pessoa:** quem desenhar algo novo no painel direito usa `#panel-body` (o `#panel` agora tem a seção Avisos fixa em cima).

## 2026-12-01 (publicação 1.0.1) — Deckoso (Claude)
- **Mudou:** a 1.0.1 entrou no `main` como commit único `4e3b19c` (árvore idêntica ao fim do branch `v1.0`, que já continha
  a 0.9) e saiu na Release **v1.0.1** (latest) com exe/blockmap, dmg/zip universal, `latest*.yml` + `.sig` e `SHA256SUMS.txt`.
  PRs #1 e #2 fechados apontando para esse commit.
- **Testado:** CI Mac + Windows verde no `6e06a0a` (a 1ª tentativa do Windows caiu no download do whisper.cpp, "HTTP 618",
  e passou ao reexecutar); gitleaks sem achados nos 109 commits; download sem login confere com o `SHA256SUMS.txt`.
- **Pendente:** Windows real do pai (CP-1) recebendo pelo atualizador; iPhone (CP-5).
- **Para a outra pessoa:** a revisão de segurança que estava no PR #1 pode ser feita direto sobre o `main`.

## 2026-12-01 (1.0.1) — Deckoso (Claude)
- **Mudou:** (1) `--add-dir` das pastas extras trocado por `permissions.additionalDirectories` num arquivo de ajustes por
  terminal (`hooks/launch/<id>.json` = cópia do `hooks/settings.json` + as pastas): `app/main/launch-dirs.js` (novo),
  `engines.js` `launchSpec` (`launchSettingsDir`, `trusts`), `index.js`. No motor, a pasta do projeto só vai por settings se o
  Claude ainda não confia nela (lê `~/.claude.json`, somente leitura). (2) `terminals.js`: depois de criar a pty reenvia o
  tamanho do xterm (corrida com o painel mudando de largura); `Terminals.size(id)` para diagnóstico. (3) Faixa de sugestões:
  `approvals:bulkOld` (BLOCKED no celular), `Approvals.decideAllOld`, botões em `approvals-ui.js`.
- **Testado:** `npm test`; e2e com o Claude 2.1.333 real: `test/e2e/resume-dir-dialog-claude.js` (antes: diálogo; depois: sem
  diálogo e Read do PNG sem pedir permissão) e `test/e2e/term-size-race.js` (app oculto, dados temporários: antes pty 113 col × xterm 64; depois iguais).
- **Pendente:** a faixa nova e o tamanho da tabela não foram vistos numa janela real do dono (tudo foi medido sem mostrar janela).
- **Para a outra pessoa:** o Claude grava a confiança das pastas temporárias dos e2e no `~/.claude.json` dele (efeito dos testes que abrem o Claude de verdade).

## 2026-12-01 (1.0) — Deckoso (Claude)
**Bancada 1.0 "pronta para todos"** (branch `v1.0`, blueprint BP-2026-12-01-001), em 8 frentes paralelas em worktrees + junção:
- **Windows:** causa do print que não chegava (o Claude Code apaga `\X` de caminho colado → colamos com `/` e aspas, imagem
  também na área de transferência); voz em `%LOCALAPPDATA%` com modelo menor automático e Testar microfone; Smart App
  Control; WINDOWS.md novo; CI no GitHub Actions (provas reais em `test/windows-ci/`).
- **Atualização:** revisão de segurança independente (M-1 botão de baixar à mão na mesma Release, L-1, L-2, I-3, I-4 corrigidos),
  voltar versão conferido, staging assinado, `docs/ATUALIZACAO.md`. Chave do manifesto com cópia cifrada fora do repo.
- **Segurança/permissões:** F-006 = A (`approvals.js`: texto da IA só entra no contexto aprovado), modo automático no
  iniciante + cartão "IA barrada", hooks por versão do Claude, avisos de pedido pendente, F-009/F-011/F-013 e outros.
- **Vontades do dono:** o que a IA fez (resumo por turno, comentário por linha, glossário), dividir tarefa (`orq.js`),
  retomar (onde parei, decisões, lembretes), Produção (⌘⇧D), celular (Pedir tarefa, selo) e leigos (1ª abertura, Checagem
  macOS 13+/ferramentas da Apple, INSTALAR.md).
- Electron 45.5.0. Testes: 518 → 718+.
- **Pendente de máquina real:** Windows (CP-1), iPhone (CP-5), primeira atualização real; Release só com aval (CP-8).

## 2026-12-01 — Deckoso (Victor · Claude)
- **Mudou:** no `v0.9`: (1) ícone escolhido nos Ajustes (`app-icon.js`, `icon-ui.js`, 6 PNGs em
  `app/renderer/assets/icones/`, gerados por `scripts/gerar-icones.swift` a partir do logo oficial, que só é escalado e
  centralizado); (2) "Buscar atualizações" à vista + "Atualizar agora" (`updater.js` `installNow`, `classifyError`;
  `update-ui.js`; menu do Mac em `app-menu.js`; item na bandeja). Canais novos `icon:get/set`, `update:installNow`,
  `update:openReleases` em BLOCKED.
- **Testado:** 518 testes (14 novos); app em dev oculto (`BANCADA_HIDDEN`, dados em pasta temporária): grade de ícones,
  escolha gravada, faixa no topo dos Ajustes e cartão abertos sem erro.
- **Pendente:** Windows real (quitAndInstall silencioso reabrindo, ícone na barra de tarefas); Mac: `dock.setIcon(null)`
  aceito pela API mas sem prova visual de que volta ao ícone do pacote; atualização fim a fim só quando a 0.9.0 sair na Release.
- **Para a outra pessoa:** **pedir revisão de segurança** (mexemos em atualização): nenhuma conferência foi afrouxada;
  "Atualizar agora" repete o hash (Windows) e usa o mesmo script com DR/CDHash (Mac). Causa provável de o pai não atualizar:
  a Release mais nova é a 0.8.0 (0.9.0 ainda não saiu), a 0.7.1 não tinha atualizador, e "instala ao sair" nunca acontece
  porque fechar a janela só esconde a Bancada na bandeja (`createMain`, evento `close`).

## 2026-11-30 (pentest) — Deckoso (Victor · Claude)
- **Mudou:** correções de segurança no `v0.9`, um commit por achado (`1d2a584`, `f038e06`, `c2287e2`, `d64b4e2`, `e22ce48`,
  `ce9e631`, `7e1fd54`).
  - `git-safe.js`: a trava do git automático agora pergunta ao próprio git (onde está o repositório e quais chaves locais
    valem), confere os submódulos e pausa também em `protocol.*` e `gpg.*.defaultKeyCommand`. Todo git da Bancada vai com
    `-c protocol.ext.allow=never` e `-c safe.bareRepository=explicit`.
  - `github.js`: o git não roda mais com a pasta do projeto como pasta atual (Windows procura `git.exe` ali primeiro).
  - `perm.js`: "Sempre nesta sessão" recusa regra de ferramenta inteira e pasta larga; linhas em branco seguidas no
    cartão viram `[… N linhas em branco …]`.
- **Testado:** 504 testes (7 novos; cada um falha no código antigo); repositórios de teste com programa que só cria um
  marcador, antes e depois, inclusive pelo app (oculto) por IPC.
- **Pendente:** provar no Windows real que um `git.exe` na raiz do projeto não roda; decidir as pendências escritas pelo
  modelo que entram no contexto de abertura.
- **Para a outra pessoa:** repositório que define programa na config (inclusive em submódulo) agora fica com o git
  pausado na Bancada; pasta que é um repositório bare deixa de aparecer como repositório.

## 2026-11-30 — Deckoso (Victor · Claude)
- **Mudou:** versão **0.9.0** no branch `v0.9` (PR para o `main`). Novidades em `CHANGELOG.md`; guia em `docs/BANCADA-USO.md`.
  - Conversa Simples + agente central (`chat*.js`, `project-scaffold.js`, `templates/*.tpl`, ferramentas novas no
    `mcp-server.js`: projetos, levar_para_projeto, criar_projeto, resumo, github_*; toda ação só com clique no cartão).
  - Nível iniciante/intermediário + dicas (`level.js`, `help-texts.js`, `help-ui.js`; `data-help` em todo botão — o
    teste `ajuda-botoes.test.js` falha se faltar).
  - Nuvem/GitHub (`github.js`, `github-ui.js`), recorte próprio (`snip-*.js`), áudio com trava (`voice-gesture.js`),
    permissão por cartão (`perm.js`, `perm-ui.js`), contexto de abertura (`opening-context.js`), Codex (`codex-bridge.js`),
    fila de atenção e Modo foco (`attention*.js`, `notify-gate.js`), tarefa isolada (`worktrees.js`) e várias pastas.
  - Banco: 3 migrações novas no fim de `MIGRATIONS` (tasks, seen/archived_at, chats).
- **Testado:**
  - 497 testes (eram 280);
  - app empacotado (Mac universal, "Bancada Local") aberto numa casa limpa sem erro;
  - permissão por cartão e contexto de abertura provados com o Claude Code real (2.1.332);
  - agente central: 10/10 frases de leigo com o Claude real;
  - revisão de segurança das partes novas: 2 HIGH (nome de remote virando opção do git; hooks no fetch automático)
    e 7 LOW, todos corrigidos com teste de regressão.
- **Pendente:**
  - Windows real: recorte (escala 125/150 %, 2 monitores), áudio, login do `gh`/winget, hooks de permissão e contexto;
  - gesto do áudio com mouse/trackpad/toque de verdade;
  - rotação da 4ª conversa com Claude real;
  - com Codex/agy o contexto de "levar para projeto" ainda não chega;
  - pentest completo E0→E11 antes da Release.
- **Para a outra pessoa:**
  - **pedir revisão de segurança**: mexemos em hooks (PermissionRequest, SessionStart), arquivos (scaffold, rotação
    que apaga `.jsonl` da própria sessão), remoto (`perm:answer`, `chats:list`, `github:estado` sem fetch) e git (`github.js`);
  - atalho da fila é ⌘⇧P / Ctrl+Shift+P (⌘K continua limpando o terminal);
  - Release 0.9.0 só depois do teste no Windows.

## 2026-11-16 — Deckoso (Victor · Claude)
- **Mudou:** versão **0.8.0** publicada (commit `bc84d29`, Release v0.8.0):
  - primeira abertura para qualquer pessoa;
  - Escritório fiel ao que roda em segundo plano;
  - voz no terminal (whisper.cpp local);
  - recorte de tela e foto do celular;
  - atualização automática com manifesto assinado (Windows e Mac universal);
  - Relatar problema;
  - medidor de limite;
  - hooks leves no Windows.

  Também este `CLAUDE.md` e este diário.
- **Testado:**
  - 280 testes;
  - app empacotado aberto numa casa limpa;
  - 1 hora seguida com terminais e agentes;
  - auditoria de segurança antes de publicar.
- **Pendente:**
  - teste num Windows real (hooks, voz, recorte, atualização 0.8.0 → 0.8.1);
  - no Mac, quem libera microfone e gravação de tela para a Bancada libera também para os programas dos terminais dela.
    Está avisado na tela e a solução está em aberto.
- **Para a outra pessoa:**
  - a partir daqui, trabalhe em branch + PR para o `main`;
  - Release e versão ficam com o Deckoso (a assinatura da atualização é dele).
