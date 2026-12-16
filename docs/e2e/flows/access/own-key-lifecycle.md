---
id: own-key-lifecycle
name: Chave própria — criar, ver a prévia, excluir
persona: common-user
entry: "/web/login"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com self-service de chaves ligado.
  - Usuária comum com a senha já trocada (sessão salva `common`).
---

## User goal
Criar uma chave de API própria, guardar o segredo mostrado uma única vez, reconhecer a prévia na lista e excluir a chave.

## Steps (each step is a UI ACTION + the expected result)
1. Entrada em Acesso (`/access`), **clica em “Nova chave”** → abre o modal “Nova chave de API” com o campo Rótulo.
2. (modal de criação) **informa um rótulo e confirma** → o modal do segredo aparece uma vez, com o token `aim_…` e os exemplos de configuração.
3. (modal do segredo) **fecha com “Concluído”** → a lista Minhas chaves de API mostra o rótulo com a prévia `aim_…XXXX`.
4. (lista) **exclui a chave (lixeira) e confirma** → a linha some da lista.

## Expected result
O segredo aparece uma só vez ao criar; a lista mostra a prévia começando por `aim_`; após excluir, a chave sai da lista e outra chave da usuária continua nela.
