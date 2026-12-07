# IA local — usar a IA de um servidor da sua rede na Bancada

O botão **"+ ⌂ IA local"** abre um agente de código (o [pi](https://github.com/earendil-works/pi)) que usa a IA de um
servidor **da sua rede**. Ele grava os arquivos direto na pasta do projeto, sem copiar e colar do chat.

> **O que esperar:** um servidor caseiro é bem mais lento que o Claude ou o ChatGPT. Use para tarefas pequenas (criar
> um arquivo, corrigir um bug, escrever um teste). A **1ª resposta** pode levar 1–3 min, porque o servidor lê as
> instruções. As seguintes saem em segundos. **Confira as mudanças, não o resumo da IA**: modelos pequenos erram números
> no resumo.

## Como a Bancada protege o seu projeto

- **Ponto de volta antes de cada pedido.** A Bancada guarda o estado da pasta em `refs/bancada/ia-local/*` sem mexer no
  seu git: o índice, o branch, o stash e o `git status` ficam iguais. Ficam os últimos 20 pontos.
- **"Desfazer o que a IA local fez"** mostra quais arquivos voltam, quais são apagados e quais são recriados antes de
  aplicar. Antes de desfazer, o estado atual vira um ponto novo, então dá para refazer.
- **Pasta sem git:** o Desfazer não funciona. A barra do terminal oferece **"Proteger com git"** (só `git init`, sem
  remoto). Nunca acontece sozinho.
- **Só grava dentro da pasta do projeto.** Gravações fora dela são bloqueadas, mesmo por link simbólico.
- **Limite de passos por pedido** (padrão 25). Se passar, a tarefa para com aviso.
- **Iniciante:** a IA só lê e escreve arquivos, sem rodar comandos. **Intermediário:** ela também roda comandos no
  terminal. Comando não tem barreira de pasta, e por isso o ponto de volta vem antes de cada pedido.
- **A IA não grava em `.git/` nem em `.pi/`.** Os hooks do git ficam desligados no ponto de volta e no Desfazer, e o pi
  ignora as configurações e extensões que vêm na pasta do projeto (`--no-approve`).
- **Limites conhecidos:** cada ponto de volta guarda também os arquivos grandes não ignorados (vídeos etc.), e o `.git`
  cresce. Se a IA mudar o `.gitignore`, um arquivo antes ignorado pode entrar no ponto e ser apagado no Desfazer. O
  conteúdo dele fica no ponto "antes de desfazer".
- **Repositório com configuração que roda programa** (filtros, fsmonitor etc.): o ponto de volta fica pausado, como o
  resto do git automático da Bancada.

## Montar o servidor (Linux)

1. Rode um servidor compatível com a API da OpenAI (`/v1/chat/completions` e `/v1/models`):
   [llama.cpp](https://github.com/ggml-org/llama.cpp) (`llama-server`) com `--jinja`, de preferência atrás do
   [llama-swap](https://github.com/mostlygeek/llama-swap) (troca de modelo e descarrega quando fica parado).
2. **Deixe o servidor ouvindo só em `127.0.0.1`**. Exemplos: `llama-server --host 127.0.0.1 --port 8080 …`; no
   llama-swap, `--listen 127.0.0.1:8080`.
3. SSH **só por chave** (`PasswordAuthentication no`). O firewall (`ufw default deny incoming`) libera apenas a porta 22
   para a rede interna. **Não** libere a porta da IA.
4. Modelos que funcionaram em testes (exemplos, sem garantia): Qwen3.6-35B-A3B sem "pensar" e Qwen3.5-9B. O modelo
   precisa saber chamar ferramentas (tool calling) e precisa de pelo menos 16k de contexto.

**Veredito de rede: BAIXO.** Nenhuma porta nova fica aberta, e quem não tem a chave SSH não usa a IA.

## Configurar na Bancada

1. No seu computador, dê um apelido ao servidor no `~/.ssh/config` (no Windows, `C:\Users\<você>\.ssh\config`):

   ```
   Host meu-servidor
     HostName 192.168.0.50
     User eu
     IdentityFile ~/.ssh/id_ed25519
   ```

   Conecte uma vez pelo terminal (`ssh meu-servidor`) para aceitar a chave do servidor.
2. **Ajustes → IA local (servidor)** → modo **Túnel SSH** → servidor `meu-servidor`, porta `8080`.
3. **Instalar a IA local**. A Bancada baixa o pi do registro npm, confere o hash e instala na pasta de dados dela,
   **não** no `~/.pi`. Não precisa de Node: a Bancada usa o próprio motor.
4. **Testar** abre o túnel, mostra os modelos e diz se o servidor está livre. Escolha o modelo padrão e salve.
5. Num projeto (com pasta e, de preferência, com git): **+ ⌂ IA local**.

### Endereço direto (sem túnel)

Use quando o servidor já está protegido de outro jeito (VPN, rede isolada). O modo aceita `http://` só para endereço da
rede local (10.x, 172.16–31.x, 192.168.x, `.local`, nome Tailscale `.ts.net`). Fora disso exige `https://`.

**Cuidado:** em `http://`, um aparelho da mesma rede que se passe pelo servidor responde no lugar da IA. Ele pode mandar
o agente gravar arquivos e, no nível intermediário, **rodar comandos no seu computador**. Por isso o túnel é o
recomendado.

## Servidor ocupado

Quando o servidor atende uma pessoa por vez (uma "vaga"), o chat de um colega e o seu terminal se revezam. Cada troca
faz o servidor reler as instruções, e é aí que vem a espera de 1–3 min. A barra do terminal avisa quando outra pessoa
está usando.

## Problemas comuns

| Mensagem | O que fazer |
|---|---|
| "o servidor recusou a chave SSH" | A sua chave não está no `~/.ssh/authorized_keys` do servidor |
| "chave do servidor desconhecida" | Conecte uma vez pelo terminal (`ssh meu-servidor`) e confirme |
| "servidor não encontrado" | Confira o `Host` no `~/.ssh/config` |
| "o servidor não respondeu a tempo" | O serviço de IA está parado ou a porta remota está errada |
| A tarefa parou no limite de passos | Confira as mudanças e faça um pedido novo, menor |
