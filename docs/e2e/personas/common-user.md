---
id: common-user
name: Usuária comum
---

# Usuária comum

Usuária não-root (`tier user`) do engine real de E2E, sem acesso à área de
administração. Entra pela tela de login, cria e revoga as próprias chaves em
Acesso, vê as próprias sessões e a visão geral dela. É a persona das jornadas
de self-service e de quase todas as do assistente: lê e escreve páginas dos
projetos abertos.

## Lente

O que ela julga, a cada passo:

- **Entendo o que está acontecendo?** Sabe se o sistema está trabalhando, se
  terminou ou se falhou, em palavras do dia a dia e no idioma da tela.
- **Posso confiar na resposta?** Consegue abrir a fonte e comparar com o que
  leu, sem perder a conversa.
- **O controle é meu?** Nada muda sem ela confirmar, e desistir não deixa rastro.
- **Perdi alguma coisa?** Texto digitado, resposta e lugar na tela sobrevivem a
  navegar, fechar e errar.

Não conhece termos do servidor (lint, provider, scope) e não deveria precisar.

## Conta de teste

`e2e-common`, chave `common` das credenciais do seed.
