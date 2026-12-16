---
id: scope-page-reader
name: Leitor de página — abrir a página semeada da Wiki
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o projeto `e2e-proj` tem a página semeada `notes/e2e-seed.md`.
---

## User goal
Abrir a Wiki do projeto, entrar na página semeada pelo caminho e ler o
conteúdo no leitor, com as ações do root visíveis (sem executá-las).

## Steps (each step is a UI ACTION + the expected result)
1. No escopo `e2e-ws/e2e-proj`, abre **Wiki** na navegação → a lista mostra `notes/e2e-seed.md`.
2. (lista) **clica no caminho `notes/e2e-seed.md`** → o leitor abre a página com o título “Página semeada do E2E” e o corpo “Página criada pelo seed da suíte determinística.”.
3. (leitor) **observa as ações disponíveis** → os botões de escrita do root (Editar e Restaurar de checkpoint) aparecem na barra da página; nenhum é clicado.

## Expected result
O caminho da lista abre a página no leitor com título e corpo semeados; as
ações de escrita do root são visíveis mas não executadas.