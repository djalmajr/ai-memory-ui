---
id: users-list-and-search
name: Usuários — lista de contas e busca por username
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva (UserManagement é root-only); o seed cria root e três usuárias comuns.
---

## User goal
Ver as contas humanas do engine com papel e estado, e encontrar uma conta
específica pela busca de username.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Usuários** na navegação (grupo Administração) → a tabela lista as contas semeadas (colunas Usuário/Nome/Papel/Estado/…), com `e2e-root` como Root e as comuns como Usuário.
2. (busca) **digita `e2e-common` no campo de busca (“Usuário”)** → a tabela filtra e mantém a linha `e2e-common`; as outras somem.
3. (busca) **limpa a busca** → a lista completa volta a aparecer.

## Expected result
A lista mostra as contas com papel e estado; a busca por username isola a
conta pedida e limpar restaura a lista. Nenhuma ação de escrita é disparada.