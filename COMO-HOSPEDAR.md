# Conquista online

- Link do jogo: https://conquista-f571.onrender.com
- Código: https://github.com/EnzoHost/conquista (público)
- Servidor: Render, plano grátis, região Virginia (EUA), serviço `conquista`

## Como jogar com amigos

1. Abra o link, escreva seu nome e clique em **Criar sala**.
2. Mande o link da sala (ele já tem `?sala=XXXX` no fim) ou o código de 4 letras para os amigos.
3. Com 3 a 8 jogadores na sala, quem criou clica em **Começar**.

## Avisos do plano grátis

- Sem ninguém jogando por 15 minutos o servidor dorme. O primeiro a abrir o link espera cerca de 1 minuto.
- As partidas ficam só na memória: se o servidor dormir ou for atualizado, as salas abertas se perdem.

## Atualizar o jogo

Toda mudança enviada ao GitHub vai para o ar sozinha em uns 30 segundos (Auto-Deploy).

1. No GitHub, abra a pasta certa (`public` para página, estilo e mapa; a raiz para `server.js` e `regras.js`).
2. **Add file → Upload files**, envie os arquivos alterados e clique em **Commit changes**.

Não envie a pasta `node_modules`. Atualizar o servidor no meio de uma partida encerra as salas abertas.
