# Instalar a Bancada (passo a passo)

Escolha o seu computador. Não precisa saber programar. Se algo não bater com o que você vê, vá até
[Se travar](#se-travar).

> **Por que aparece um aviso?** A Bancada é assinada por nós, não pela Apple nem pela Microsoft (essa assinatura é paga e
> anual). Por isso o sistema pede uma confirmação **na primeira vez**. O arquivo é o mesmo que está na página de
> [versões](https://github.com/Deckoso/bancada/releases); para conferir, compare com o `SHA256SUMS.txt` de lá.

---

## Mac (macOS 13 Ventura ou mais novo; vale para Sequoia e Tahoe)

1. Baixe `Bancada-<versão>-universal-mac.dmg` na página de versões. Serve para Mac com chip Apple e para Mac Intel.
2. Dê dois cliques no arquivo e **arraste a Bancada para a pasta Aplicativos**. Abra sempre a de dentro de **Aplicativos**
   (só ela se atualiza sozinha).
3. Abra a Bancada. O Mac mostra *"Não foi possível verificar…"* ou *"A Bancada não foi aberta"*. Clique em **Concluído** (ou OK).
4. Abra **Ajustes do Sistema → Privacidade e Segurança**, desça até a parte de **Segurança**. Vai aparecer
   *"A Bancada foi bloqueada para proteger o Mac"* com o botão **Abrir Mesmo Assim**. Clique nele.
5. Confirme com a **senha** ou o **Touch ID** e, no aviso seguinte, clique em **Abrir**.
6. Pronto. Das próximas vezes abre direto, inclusive depois das atualizações.

**Atenção:** nas versões antigas do macOS dava para fazer *Control + clique → Abrir*. **No Sequoia (15) e no Tahoe (26) isso
não funciona mais**; o caminho é o dos passos 4 e 5 acima. O botão **só aparece depois de você ter tentado abrir a Bancada
uma vez** e só fica disponível por cerca de uma hora: se sumiu, tente abrir de novo.

**Ferramentas da Apple:** na primeira vez, a Bancada confere se o Mac tem as *ferramentas de linha de comando* (trazem o
git). Se faltarem, **Ajustes → Assistentes de IA → Este computador → Instalar ferramentas da Apple** abre o instalador
oficial. É grátis e leva alguns minutos.

*Imagens deste passo a passo: pendentes (precisam de captura num Mac real com a Bancada ainda bloqueada).*

---

## Windows (10 versão 1809 ou mais novo, ou 11; 64 bits)

1. Baixe `Bancada-Setup-<versão>-windows-x64.exe` na página de versões.
2. Dê dois cliques. A instalação é só para o seu usuário e **não pede senha de administrador**.
3. Aparece **"O Windows protegeu o computador"** (SmartScreen, tela azul). Clique em **Mais informações** e depois em
   **Executar assim mesmo**. (Antes de clicar em *Mais informações* só se vê o botão *Não executar*: é normal.)
4. O instalador termina sozinho e abre a Bancada. Ficam atalhos na Área de Trabalho e no menu Iniciar.

### Se não aparece "Executar assim mesmo" (Controle Inteligente de Aplicativos / Smart App Control)

No **Windows 11**, o **Controle Inteligente de Aplicativos** (*Smart App Control*) pode estar **Ativado**. Nesse estado ele
bloqueia programa sem assinatura **sem oferecer botão para continuar**. Para ver: **Segurança do Windows → Controle de
aplicativos e navegador → Configurações do Controle Inteligente de Aplicativos**.

| Estado | O que fazer |
|---|---|
| **Desativado** ou **Avaliação** | Siga os passos 3 e 4 acima. |
| **Ativado** | Não há botão para contornar. Quem cuida do PC decide: ou a Bancada não é instalada nesse PC, ou o recurso é desligado. **Depois de desligado o Windows não deixa religar** sem reinstalar o Windows; por isso não desligue sem pensar. |

Quando a Bancada tiver assinatura de código, esse bloqueio deixa de existir. Detalhes e a parte técnica: [WINDOWS.md](WINDOWS.md).

*Imagens deste passo a passo: pendentes (precisam de captura num Windows real).*

---

## Depois de abrir
Escolha **"Estou começando"**, instale e entre na conta de uma IA (a Bancada guia, um passo por vez) e abra a sua primeira
conversa. O resto está em [PASSAR-A-BANCADA.md](PASSAR-A-BANCADA.md).

## Se travar
| Sintoma | O que fazer |
|---|---|
| Mac: não aparece o botão **Abrir Mesmo Assim** | Tente abrir a Bancada de novo e volte a **Privacidade e Segurança**; o botão só aparece logo depois da tentativa. |
| Mac: *"a Bancada está danificada"* | O arquivo foi copiado de um jeito que estragou a assinatura. Baixe de novo pela página de versões. |
| Mac: *"precisa do macOS 13"* | Seu Mac é antigo demais para esta versão. Veja **Ajustes do Sistema → Geral → Atualização de Software**. |
| Windows: o instalador some ou não abre | Veja o estado do Controle Inteligente de Aplicativos (tabela acima). |
| Qualquer um | **Ajustes → Problemas → Relatar problema** copia um relatório curto (sem conversa nem senha) para mandar a quem te passou a Bancada. |
