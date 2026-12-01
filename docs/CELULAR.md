# Usar a Bancada no celular, inclusive fora de casa

O celular abre a **mesma tela** da Bancada, pelo **Tailscale** (uma VPN privada só entre os seus aparelhos).
A Bancada não abre nenhuma porta na internet nem no Wi-Fi: o endereço só existe dentro do túnel do Tailscale (faixa `100.64.0.0/10`).

## Uma vez só
1. Instale o **Tailscale** no computador e no celular (loja de apps) e entre com a **mesma conta** nos dois.
2. Na Bancada: **Ajustes → Acesso remoto** → ligue → **Parear aparelho (QR)**. Leia o QR com a câmera do celular (vale 5 minutos, uma vez só).
3. Na tela de pareamento, confira a linha verde: **"Conexão pelo Tailscale"**. Se aparecer o aviso amarelo, o endereço não é do Tailscale: não pareie.

## Fora de casa (4G, Wi-Fi do trabalho)
1. Computador **ligado e acordado** (a Bancada o mantém acordado enquanto o acesso remoto está ligado), com o Tailscale conectado.
2. No celular, **ligue o Tailscale**. Abra o endereço da Bancada (o mesmo do QR). Pronto.
3. Se aparecer "Sem conexão": o computador dormiu, ou o Tailscale está desligado em um dos lados.

## O que o celular faz
- Responde cartões de **permissão, pergunta, aprovação e lembrete** com um toque. O selo **"N esperando você"** mostra quantos há; o aparelho vibra quando chega um novo (se ele tiver vibração; o iPhone não tem).
- **Pedir tarefa**: escreva, ou toque no **microfone do teclado** do celular para ditar. A tarefa é **colada** no terminal da IA do projeto (ou na Conversa Simples) e você confere antes de mandar.
  - Nível **iniciante**: a Bancada nunca aperta Enter por você. Toque em ⏎ no terminal quando estiver certo.
  - Nível **intermediário**: o botão **Enviar já** cola e aperta Enter.
  - Só texto de uma linha, até 2000 letras.
- O celular **nunca pode mais do que digitar no terminal**: instalar, atualizar, apagar e ajustes do computador ficam só no computador.

## Perdeu o celular?
**Ajustes → Acesso remoto → revogar** ao lado do aparelho. Ele cai na hora e precisa de um QR novo.
