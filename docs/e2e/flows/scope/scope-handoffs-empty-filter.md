---
id: scope-handoffs-empty-filter
name: Handoffs do escopo — filtro por dono e o handoff da sessão encerrada
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o seed não cria handoffs manualmente, mas o motor cria um handoff aberto ao encerrar as sessões semeadas (dono: a usuária comum) e o seed espera por esse handoff antes de gravar as credenciais — a pré-condição é determinística para a suíte.
---

## User goal
Ver a tela de Handoffs do projeto, entender o filtro por dono (root não vê os
handoffs dos outros por padrão) e revelar o handoff da sessão encerrada.

## Steps (each step is a UI ACTION + the expected result)
1. No escopo `e2e-ws/e2e-proj`, abre **Handoffs** na navegação → a tabela (filtra por dono) mostra “Nenhum handoff neste escopo.” — os handoffs do seed pertencem à usuária comum; o botão **Executar** de “Expirar handoffs abertos” fica **habilitado** (o seed garantiu um handoff aberto no projeto).
2. (controle) **marca a caixa “todos os donos (Root)”** → a tabela lista o handoff da sessão encerrada: agente `claude-code`, estado “aberto”.
3. (controle) **desmarca a caixa** → a lista volta ao estado vazio por dono, sem erro.

## Expected result
O filtro por dono esconde handoffs de outros donos; “todos os donos (Root)”
revela o handoff aberto da sessão encerrada (agente e estado visíveis) e
desmarcar restaura a lista filtrada. O botão de expirar só fica desabilitado
quando não há handoff aberto — e nenhuma expiração é executada aqui.