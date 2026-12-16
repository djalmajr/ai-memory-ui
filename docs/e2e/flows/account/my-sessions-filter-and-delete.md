---
id: my-sessions-filter-and-delete
name: Minhas sessões — filtrar, ver observações, apagar a própria
persona: common-user
entry: "/web/my-sessions"
preconditions:
  - Engine real no ar pelo harness, gestão de sessões ligada, usuária comum logada.
  - Duas sessões dessa usuária no projeto semeado, criadas pela fixture com a chave dela via hook.
---

## User goal
Ver as sessões dos seus agentes no projeto certo, ler as observações de uma e apagar uma sessão própria.

## Steps (each step is a UI ACTION + the expected result)
1. Em Minhas sessões, **escolhe o projeto no filtro “Projeto”** → a grade lista as sessões do projeto, com agente, diretório e contagem de observações.
2. (grade) **clica em “Ver observações” de uma sessão** → o painel mostra as observações registradas naquela sessão.
3. (grade) **clica em “Apagar sessão” da outra sessão e confirma no diálogo** → a sessão some da lista e a primeira continua lá.

## Expected result
O filtro por projeto mostra só as sessões dele; as observações abrem; apagar a segunda sessão mostrada a remove sem tocar na primeira.
