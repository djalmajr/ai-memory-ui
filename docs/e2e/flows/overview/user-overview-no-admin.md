---
id: user-overview-no-admin
name: Visão geral da usuária comum, sem bloco de erro de admin
persona: common-user
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness, usuária comum logada, com ao menos um projeto acessível.
---

## User goal
Chegar à própria visão geral e ver atalhos de self-service e os seus projetos, sem erro de permissão de administrador.

## Steps (each step is a UI ACTION + the expected result)
1. Logada como usuária comum, **abre “Início”** → a tela mostra os atalhos Minhas chaves de API, Minhas sessões e Ajuda.
2. (visão geral) **olha a seção “Seus projetos”** → o projeto semeado aparece na lista, sem bloco de erro.

## Expected result
A visão geral da usuária comum renderiza atalhos e projetos via `/management/v1/projects` e nenhuma chamada a `/admin` devolve 403 como bloco de erro na tela.
