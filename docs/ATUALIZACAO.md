# Atualização da Bancada

Como a Bancada se atualiza, como publicar uma versão, como liberar aos poucos, como voltar de versão e onde fica a chave que assina tudo.

## Como funciona

A única origem de atualização é a **Release assinada** do repositório no GitHub. Nunca um branch, nunca outro endereço.

1. Quem publica gera o `latest.yml` (Windows) e o `latest-mac.yml` (Mac) e **assina cada um** com uma chave Ed25519. A assinatura vai no arquivo `.sig` ao lado.
2. A chave **pública** está fixa no app (`UPDATE_PUBLIC_KEY`, em `app/main/updater.js`). A Bancada baixa o manifesto e o `.sig` por conta própria e confere **antes** de aceitar qualquer versão. Sem `.sig` válido, não atualiza (falha fechada).
3. O SHA-512 que vale é o do manifesto assinado. Depois do download, a Bancada confere o arquivo de novo contra ele (e outra vez no instante de instalar). Quem só consegue subir arquivos na Release, mas não tem a chave, não instala nada em ninguém.
4. Só entram versões **maiores** (`X.Y.Z`, sem pré-lançamento). Versão igual ou menor na Release é recusada (sem downgrade pelo caminho automático).
5. Rede: só HTTPS de saída para os hosts do GitHub, com o endereço conferido a cada redirecionamento. Nenhuma porta é aberta.

| | Windows | Mac |
|---|---|---|
| Quem baixa | `electron-updater` (só baixa) | atualizador próprio da Bancada |
| Arquivo | `Bancada-Setup-X.Y.Z-windows-x64.exe` | `Bancada-X.Y.Z-universal-mac.zip` |
| Conferências | assinatura do manifesto + SHA-512 do arquivo | assinatura do manifesto + SHA-512 + `codesign` + identidade (DR) igual à do instalado + CDHash + versão |
| Instala | "Atualizar agora" (silencioso, reabre) ou ao sair | "Atualizar agora" ou ao sair, por um script que espera a Bancada fechar |

Há 1 procura por dia (desligável) e o botão **Buscar atualizações** (topo dos Ajustes, menu do app, bandeja).

### Quando a Bancada não se atualiza sozinha

- **GitHub fora do ar ou Release sem o manifesto:** a tela só oferece "Tentar de novo". Ela **não** manda baixar nada à mão, porque quem consegue mexer na Release poderia deixar ali um arquivo que a Bancada não confere.
- **Cópia do Mac instalada de um jeito diferente do oficial** (assinatura local): a tela avisa que o download manual **não é conferido** e mostra o SHA-512 do manifesto assinado, para a pessoa comparar.
- **Manifesto vencido** (campo opcional `validUntil`, abaixo): erro de segurança, nada é baixado.

## Como publicar

1. Suba a versão no `package.json` e gere os pacotes (`npm run dist:win` e `npm run dist:mac`).
2. `npm run release:pack` monta `release/` só com o que vai para a Release: instalador + `.blockmap` + `latest.yml`, zip + dmg + `latest-mac.yml`, os dois `.sig` e o `SHA256SUMS.txt`. Ele confere versão, SHA-512 e que nenhum yml tem caminho local, assina com a chave e confere a assinatura com a chave pública do app. **Não publica nada.**
3. Quem tem o aval sobe a Release no GitHub (tag `vX.Y.Z`) com **todos** os arquivos de `release/`. Mantenha os `.blockmap` das versões antigas na Release delas (veja "Atualização diferencial").

Opções do `release:pack` (entram no manifesto **antes** de assinar, então são cobertas pela assinatura):

| Opção | Efeito |
|---|---|
| `-- --staging N` | só N% das máquinas recebem pela busca automática (0 a 100) |
| `-- --validade DIAS` | o app recusa o manifesto depois de DIAS dias (opcional) |

Sem nenhuma opção, o manifesto sai igual ao do `electron-builder`, compatível com tudo que já foi assinado.

## Atualização em etapas (staging)

Para liberar uma versão aos poucos: publique com `--staging 10`, olhe se está tudo bem e republique o manifesto com `--staging 50` e depois sem a opção (ou `100`).

- Cada máquina tem um id aleatório, guardado no banco local (`update_staging_id`, 32 caracteres hexadecimais; nunca dado pessoal). Dele sai um "balde" de 0 a 99, estável. Quem está no balde menor que N% recebe.
- Subir o percentual só **acrescenta** gente: quem já recebeu com 10% continua recebendo com 50%.
- O botão **Buscar atualizações** ignora a fila. Quem precisa da versão já, pega.
- No Windows o sorteio do próprio `electron-updater` é desligado: quem decide é a Bancada, a partir do manifesto assinado.
- Um `stagingPercentage` inválido no manifesto (fora de 0 a 100) faz a versão ser recusada, para um erro de digitação não virar "libera para todo mundo".

## Voltar para a versão anterior

Ajustes, seção Atualização, botão **Voltar para a versão anterior**. Pede confirmação, avisa que terminais abertos serão encerrados, volta e reabre sozinha.

É um caminho **manual e local, separado do automático**: o bloqueio de downgrade do automático não muda (`allowDowngrade` continua desligado). Só vale a cópia que a própria Bancada guardou e conferiu:

- **Mac:** ao preparar uma atualização, a Bancada registra o app instalado (versão, CDHash e identidade). Depois da troca, o app antigo fica em `atualizacao/anterior/` e o registro vira definitivo se o app guardado é o mesmo. Para voltar, a Bancada confere versão, CDHash e identidade, e o script de troca confere tudo de novo antes de mover. A cópia fica **7 dias** depois da troca.
- **Windows:** ao baixar uma atualização, a Bancada copia o instalador da versão instalada (que o `electron-updater` mantém em cache) e só o guarda se o SHA-512 bater com o manifesto **assinado daquela versão** (tag dela na Release). Para voltar, confere o SHA-512 guardado e roda esse instalador.
- Depois de voltar, a busca **automática** pula a versão de que a pessoa saiu (`update_skip`). Para trazê-la de volta, é só clicar em Buscar atualizações.
- No celular o canal é bloqueado.

Limitação: se não houver cópia conferida (por exemplo, o cache do instalador não bate com o manifesto), o botão fica desligado e explica por quê. Não existe volta "sem conferência".

## Atualização diferencial (blockmap, Windows)

Conferido no código do `electron-updater` 6.8.11 (`NsisUpdater` e `AppUpdater.differentialDownloadInstaller`):

- O diferencial vem **ligado** (não desligamos `disableDifferentialDownload`).
- Ele baixa o `.blockmap` da versão nova (`<instalador>.blockmap`, na mesma tag) e o da antiga (mesmo nome com a versão antiga na tag antiga). Por isso o `.blockmap` de cada versão **precisa continuar na Release dela**. O `release:pack` já o inclui.
- Lê o instalador antigo do cache local (`installer.exe` na pasta de cache do atualizador) e busca só os blocos que mudaram, por requisições de faixa (`Range`) ao mesmo endereço do instalador. Os hosts são os mesmos do GitHub que já liberamos.
- No fim, o `electron-updater` confere o SHA-512 do arquivo montado contra o do manifesto. Se falhar, ele **volta ao download completo**. Em seguida a **nossa** conferência roda do mesmo jeito, contra o manifesto assinado. Os dois SHA-512 vêm do mesmo `latest.yml` assinado, então o diferencial não abre brecha.
- O `.blockmap` em si não é assinado, mas não precisa ser: um blockmap adulterado só pode produzir um arquivo com hash diferente, que é descartado.

**O que não foi provado:** rodar uma atualização diferencial de verdade exige um Windows com a Bancada instalada pelo instalador oficial (para existir o `installer.exe` em cache) e uma Release real (ou servidor de arquivos com suporte a `Range`). Isso fica para o CI do Windows e para o teste com a primeira Release publicada. Se o diferencial falhar, o efeito é só baixar o instalador inteiro.

## A chave que assina

- A chave **privada** nunca fica no repositório. O `release:pack` a lê de `~/.config/bancada-assinatura/atualizacao-ed25519.pem` (permissão 0600) e se recusa a rodar se ela estiver dentro do repo ou com permissão aberta.
- A cópia de segurança fica no cofre cifrado `~/.config/bancada-assinatura/COFRE.tar.enc` (junto do `LEIA.txt` da mesma pasta, que explica como abrir). Perder a chave significa não conseguir mais publicar atualizações que as instalações existentes aceitem: seria preciso uma versão nova com outra chave pública, instalada à mão.
- A chave pública fixada no app só muda de propósito, numa versão assinada com a chave antiga. `npm run release:pack -- --chave` mostra a pública e diz se ela é igual à do app.
- Nunca cole a chave, a senha do cofre ou o conteúdo do `.pem` em issue, PR, log ou chat.

## Como testar sem publicar

Os testes (`npm test`, arquivos `updater.test.js` e `update-v10.test.js`) usam um "GitHub" em memória, um transporte injetado, e chaves de teste geradas na hora. Nenhuma rede e nenhuma porta. Cobrem: 1.0.0 para 1.0.1 assinada, Mac até a troca agendada (ferramentas injetadas) e Windows até o `quitAndInstall` simulado, staging, voltar de versão, manifesto vencido e todos os cenários de recusa.

Com um build de verdade: `npm run test:update-mac` e `npm run test:update-win` (precisam de `dist-mac/` e `dist-win/`).
