---
id: scope-sessions-include-open
name: Sessões do escopo — lista encerrada, observações e abertas
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva.
  - A jornada cria duas sessões próprias via hook no engine descartável (uma aberta, sem `session-end`, e uma encerrada) — o engine não garante quais sessões semeadas ficam abertas, e a jornada `my-sessions-filter-and-delete` apaga uma das sessões `e2e-sess-*` a cada rodada. O helper (`e2e-cli/helpers.ts`) só retorna quando a sessão existe e, encerrada, tem `ended_at` preenchido (reenviando o `session-end` se a fila assíncrona de hooks do engine o ignorar) — determinístico apesar da fila. O prefixo `/tmp/e2e-scope-sess-` é apagado pelo purge do próximo seed.
---

## User goal
Ver as sessões do projeto (a coluna Dono mostra de quem é cada uma), abrir as
observações de uma sessão encerrada e usar o controle “incluir abertas” para
ver a sessão que continua aberta.

## Steps (each step is a UI ACTION + the expected result)
1. No escopo `e2e-ws/e2e-proj`, abre **Sessões** na navegação do escopo → a tabela lista a sessão encerrada criada pela jornada (coluna Sessão com o id truncado, agente, início, fim e contagem de observações); a sessão aberta não aparece (o controle “incluir abertas” vem desmarcado).
2. (linha) **clica na linha da sessão visível** → o painel “Observações” abre com as observações registradas naquela sessão (inclusive o prompt semeado).
3. (controle) **marca “incluir abertas”** → a sessão que estava aberta entra na lista, marcada como “aberta” na coluna Fim.

## Expected result
A lista padrão mostra só sessões encerradas (identificadas pelo id na coluna
Sessão); o painel de observações abre a partir da linha; “incluir abertas”
acrescenta a sessão aberta à lista.