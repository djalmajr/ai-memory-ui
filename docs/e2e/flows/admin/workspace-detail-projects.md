---
id: workspace-detail-projects
name: Detalhe do workspace — projetos e métricas
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o workspace semeado `e2e-ws` tem os projetos `e2e-proj` e `e2e-other`.
---

## User goal
Abrir o workspace semeado, ver seus projetos e as métricas de memória do
workspace, sem disparar as ações da zona de risco.

## Steps (each step is a UI ACTION + the expected result)
1. Em **Workspaces**, **clica no nome `e2e-ws`** → o detalhe abre na aba “Projetos” com as linhas `e2e-proj` e `e2e-other` (colunas Páginas/Atualizado e ações Renomear/Mover/Purgar).
2. (abas) **clica na aba “Métricas”** → o resumo mostra Páginas/Versões/Sessões/Observações, a atividade de 7/30 dias e “Saúde da memória” (obsoletas/duplicadas/órfãs).
3. (projetos) **volta para a aba “Projetos”** → as duas linhas de projeto voltam a aparecer.

## Expected result
O detalhe alterna entre projetos e métricas; a saúde da memória renderiza com
os contadores do seed. As ações de risco (renomear/mover/purgar/apagar) não
são executadas.