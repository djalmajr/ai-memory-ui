---
id: scope-handoffs-empty-filter
name: Handoffs do escopo — filtro por dono e o handoff da sessão encerrada
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o seed cria uma sessão EXCLUSIVA deste fixture (`/tmp/e2e-handoff-sess-*`, encerrada via hook, dono: a usuária comum), que nenhum outro teste apaga — o teste antigo `my-sessions-filter-and-delete` só apaga sessões `/tmp/e2e-sess-*`. O motor cria um handoff aberto ao encerrar essa sessão e o seed espera pelo handoff DELA (não de qualquer sessão semeada) antes de gravar as credenciais — a pré-condição é determinística para a suíte.
---

## User goal
Ver a tela de Handoffs do projeto, entender o filtro por dono (root não vê os
handoffs dos outros por padrão) e revelar o handoff da sessão encerrada.

## Steps (each step is a UI ACTION + the expected result)
1. No escopo `e2e-ws/e2e-proj`, abre **Handoffs** na navegação → a tabela (filtra por dono) mostra “Nenhum handoff neste escopo.” — os handoffs do seed pertencem à usuária comum; o botão **Executar** de “Expirar handoffs abertos” fica **desabilitado**: o engine só expira handoffs do próprio usuário, e o handoff aberto que o seed garante é da usuária comum.
2. (controle) **marca a caixa “todos os donos (Root)”** → a tabela lista o handoff da sessão encerrada: agente `claude-code`, estado “aberto”. O **Executar** continua desabilitado, com o texto “O engine só expira handoffs do seu próprio usuário; handoffs de outros donos ficam abertos.”
3. (controle) **desmarca a caixa** → a lista volta ao estado vazio por dono, sem erro.

## Expected result
O filtro por dono esconde handoffs de outros donos; “todos os donos (Root)”
revela o handoff aberto da sessão encerrada (agente e estado visíveis) e
desmarcar restaura a lista filtrada. O botão de expirar só fica desabilitado
quando não há handoff aberto — e nenhuma expiração é executada aqui.