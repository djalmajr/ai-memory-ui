---
id: table-fits-screen
name: Tabela com a altura da tela e paginação sempre à vista
persona: root-admin
entry: "/users"
preconditions:
  - Engine real no ar pelo harness (porta própria via `AIMUI_E2E_PORT`, nunca a 49390) com seed.
  - Logada como admin (usuário root `e2e-root`); a tela Usuários exige gerenciar usuários.
  - Mais contas do que cabem na janela. O seed tem poucas, então o teste cria 24 contas com prefixo único e as desabilita e apaga no fim.
---

## User goal
Percorrer uma lista longa sem perder de vista os filtros, o nome das colunas e a paginação.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre “Usuários” com mais linhas do que cabem** (1280x720 e 390x844) → a barra de ferramentas, o cabeçalho das colunas e a paginação estão na janela, e a página não rola.
2. (**users-grid**) **rola com o ponteiro sobre as linhas** → só as linhas andam, até a última; o cabeçalho das colunas e a paginação continuam no lugar.
3. (**users-grid**) **vai para a página seguinte, ordena por uma coluna e busca**, rolando até o fim antes de cada ação → a lista nova começa sempre na primeira linha.
4. (**users-grid**) **busca um trecho que deixa cinco linhas** → a tabela encolhe para a altura delas, sem rolagem, e a paginação fica logo abaixo.
5. **Abaixa a janela para 340 px com a página aberta** → ficam cinco linhas de tabela e a página passa a rolar; a mesma roda do mouse leva à última linha e depois à paginação, que responde ao clique.
6. **Volta a janela para 720 px** → a paginação volta a ficar sempre à vista e a página deixa de rolar.

## Expected result
A tabela usa a altura que sobra na tela. Com muitas linhas só elas rolam; com poucas não há espaço vazio entre a última linha e a paginação; e numa janela baixa tudo continua alcançável.
