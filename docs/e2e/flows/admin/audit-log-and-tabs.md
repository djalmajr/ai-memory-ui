---
id: audit-log-and-tabs
name: Auditoria — abas e trilha de auditoria recente
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o seed gravou a página `notes/e2e-seed.md`, o que gera eventos na trilha de auditoria.
---

## User goal
Percorrer as abas da Auditoria e encontrar na trilha o evento da página
semeada, sabendo que a inspeção de contaminação está limpa para o seed.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Auditoria** na navegação (grupo Monitoramento) → a aba padrão “Contaminação” mostra o filtro de escopo e, para o seed, “Nenhuma sessão suspeita neste escopo.”.
2. (abas) **clica na aba “Trilha de auditoria recente”** → a tabela de eventos lista as operações do seed (colunas Data/OP/Workspace/Projeto/Página/Autor).
3. (trilha) **busca na trilha** → existe evento `create_page` da página consolidada da sessão semeada do seed corrente (`sessions/<id>.md`); a trilha mostra os 50 eventos mais recentes e a busca filtra antes de render.

## Expected result
As abas alternam conteúdo; a trilha recente mostra os eventos do seed
(inclusive a criação da página consolidada da sessão semeada), e a aba de
contaminação informa ausência de achados.