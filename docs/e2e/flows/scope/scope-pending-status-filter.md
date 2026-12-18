---
id: scope-pending-status-filter
name: Pending writes do escopo — fila vazia do seed e filtro de status
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o seed não cria propostas pendentes — a jornada cobre o estado vazio.
---

## User goal
Ver a fila de propostas de página do projeto (vazia no seed) e trocar o
filtro de status sem erro.

## Steps (each step is a UI ACTION + the expected result)
1. No escopo `e2e-ws/e2e-proj`, abre **Escritas pendentes** na navegação → o filtro **Status** começa em “pendente” e a tabela mostra “Nenhuma proposta neste filtro.”.
2. (filtro) **abre o filtro “Status” e escolhe “todos”** → a tabela recarrega sem erro e continua vazia para o seed (nenhuma proposta em nenhum status).
3. (filtro) **volta o Status para “pendente”** → o estado vazio nomeado aparece de novo.

## Expected result
A fila de propostas renderiza o estado vazio para o seed; o filtro de status
recarrega a consulta em ambos os sentidos, sem erro e sem propostas inventadas.