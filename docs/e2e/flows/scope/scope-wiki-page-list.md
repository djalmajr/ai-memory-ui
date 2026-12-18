---
id: scope-wiki-page-list
name: Wiki do escopo — lista de páginas e busca
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o projeto `e2e-proj` tem a página semeada `notes/e2e-seed.md`.
---

## User goal
Abrir a Wiki do projeto semeado, ver as páginas atuais e usar a busca para
isolar a página do seed.

## Steps (each step is a UI ACTION + the expected result)
1. No escopo `e2e-ws/e2e-proj`, abre **Wiki** na navegação → a tabela lista as páginas atuais (colunas Caminho/Título/Tipo/Tier/Atualizada), com `notes/e2e-seed.md` e o título “Página semeada do E2E”.
2. (busca) **digita `e2e-seed` no campo de busca** → a linha da página semeada permanece; as outras somem.
3. (busca) **troca a busca por um texto inexistente (`zzz-nao-existe`)** → “Nenhum resultado para o filtro.” no lugar das linhas (o vazio filtrado; “Este projeto ainda não tem páginas.” é o vazio de wiki sem páginas, não o de filtro).

## Expected result
A lista mostra as páginas do projeto com tipo e tier; a busca filtra por
caminho/título e um texto inexistente mostra o vazio filtrado.