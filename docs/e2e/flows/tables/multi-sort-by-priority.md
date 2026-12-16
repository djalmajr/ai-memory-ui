---
id: multi-sort-by-priority
name: Ordenação de usuários por várias colunas com prioridade de cima para baixo
persona: root-admin
entry: "/users"
preconditions:
  - Engine real no ar pelo harness (porta própria via `AIMUI_E2E_PORT`, nunca a 49390) com seed fresco dos quatro usuários (e2e-root, e2e-common, e2e-firstlogin, e2e-pwchange).
  - Logada como admin (usuário root `e2e-root`); a tela Usuários exige gerenciar usuários.
---

## User goal
Ordenar a lista de usuários por duas colunas com prioridade de cima para baixo, conferir a ordem das linhas, inverter a prioridade pela alça com o teclado, conferir de novo e limpar a ordenação.

## Steps (each step is a UI ACTION + the expected result)
1. Logada como admin, **abre “Usuários”** → a grade lista os usuários semeados sem ordenação aplicada (“Nenhuma ordenação aplicada” no popover Ordenar).
2. (**users-grid**) **abre “Ordenar” e clica “Adicionar” duas vezes** → duas linhas de critério (Username e Nome) e o badge do gatilho mostra 2.
3. (**users-grid**) **troca o seletor de coluna da primeira linha para “Papel”** → os critérios passam a (Papel, Nome).
4. (**users-grid**) **troca o seletor de coluna da segunda linha para “Username”** → os critérios passam a (Papel, Username); os cabeçalhos das colunas mostram as prioridades 1 (Papel) e 2 (Username).
5. (**users-grid**) **conferir a ordem das linhas** → `e2e-root` primeiro (o papel “root” ordena antes de “user”) e depois `e2e-common`, `e2e-firstlogin`, `e2e-pwchange` — o Username desempata os três papéis “user” em ordem crescente.
6. (**users-grid**) **foca a alça “Reordenar ordenação por Username” e pressiona ArrowUp** → o critério Username move para a posição 1 de 2, anúncio na região aria-live (“Ordenação por Username movida para a posição 1 de 2.”) e os números de prioridade trocam de lugar.
7. (**users-grid**) **conferir a ordem das linhas de novo** → agora o Username comanda: `e2e-common`, `e2e-firstlogin`, `e2e-pwchange` e `e2e-root` por último.
8. (**users-grid**) **clica “Limpar”** → todos os critérios saem, o badge some e o popover volta a “Nenhuma ordenação aplicada”.

## Expected result
As linhas visíveis respeitam os critérios na ordem mostrada no popover (de cima para baixo): com (Papel, Username) a primeira linha é `e2e-root`; depois de inverter a prioridade pela alça com o teclado, (Username, Papel) deixa `e2e-root` na última linha; “Limpar” remove a ordenação e o badge do gatilho.