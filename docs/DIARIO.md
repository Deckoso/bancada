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
