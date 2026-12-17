---
id: help-and-scope-breadcrumb
name: Ajuda e breadcrumb só em escopo
persona: common-user
entry: "/web/help"
preconditions:
  - Engine real no ar pelo harness, usuária comum logada, projeto semeado acessível.
---

## User goal
Ler a Ajuda e navegar por uma tela de escopo vendo a faixa de breadcrumb certa — e nenhuma faixa nas telas de servidor.

## Steps (each step is a UI ACTION + the expected result)
1. Em Ajuda (`/help`, tela de servidor), **olha o topo do conteúdo** → nenhuma faixa de breadcrumb; o tutorial de primeiro uso aparece.
2. No projeto (tela de escopo), **abre a visão geral do escopo** → a faixa mostra `Workspaces / <workspace> / <projeto> / <tela>`.
3. (faixa de escopo) **clica em “Copiar escopo”** → o botão indica que copiou (“Escopo copiado”); o conteúdo copiado é `ws/proj`.

## Expected result
Tela de servidor não tem faixa; tela de escopo tem `Workspaces / <ws> / <projeto> / <tela>` com botão de copiar funcional (“Copiar escopo”).
