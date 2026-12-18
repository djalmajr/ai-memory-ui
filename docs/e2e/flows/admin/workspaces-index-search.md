---
id: workspaces-index-search
name: Workspaces — lista do servidor e busca por nome
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o seed cria o workspace `e2e-ws` com dois projetos.
---

## User goal
Ver os workspaces do servidor com contagem de projetos e páginas, e isolar o
workspace semeado pela busca.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Workspaces** na navegação → a tabela lista `e2e-ws` com o número de projetos (2) e páginas, e o subtítulo “Workspaces neste servidor.”.
2. (busca) **digita `e2e-ws` no campo de busca (“Buscar…”)** → a linha do workspace semeado permanece.
3. (busca) **troca a busca por um nome inexistente (`zzz-nao-existe`)** → “Nenhum workspace neste servidor.” aparece no lugar das linhas.

## Expected result
A lista mostra os workspaces com contagens; a busca filtra por nome e um nome
inexistente leva ao estado vazio nomeado (não a um erro).