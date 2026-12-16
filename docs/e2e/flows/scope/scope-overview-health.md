---
id: scope-overview-health
name: Visão geral do escopo — briefing e saúde da memória
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o projeto `e2e-proj` tem páginas, sessões e observações semeadas.
---

## User goal
Abrir a visão geral do projeto e ver briefing (contagens e atividade) e a
saúde da memória, e seguir para a Wiki pela navegação do escopo.

## Steps (each step is a UI ACTION + the expected result)
1. No escopo `e2e-ws/e2e-proj`, abre **Visão geral** na navegação → o cartão de escopo mostra briefing com contagens (páginas, sessões, observações) e a atividade de 7/30 dias do seed.
2. (seções) **rola até “Saúde da memória”** → os contadores de obsoletas/duplicadas/órfãs renderizam sem erro.
3. (navegação) **clica em “Wiki” na navegação do escopo** → a lista de páginas do projeto abre.

## Expected result
A visão geral do escopo combina briefing e saúde da memória para o projeto
semeado; a navegação do escopo leva à Wiki.