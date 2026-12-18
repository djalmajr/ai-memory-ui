---
id: scope-handoff-expire
name: Expirar um handoff aberto do escopo
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva.
  - O teste cria o projeto próprio (ex.: `e2e-whand-<run>`) dentro de `e2e-ws`
    pela API do root, uma chave de API do root (`POST /admin/api-credentials`,
    revogando as anteriores do mesmo prefixo `e2e-wscope-handoff-`) e uma
    sessão encerrada via hook com ESSA chave — o motor cria o handoff aberto
    ao encerrar a sessão com prompt, e o expire do root só age sobre handoffs
    do próprio root (medido: handoff de outra dona devolve `expired: 0`).
    O teste aguarda o handoff aberto antes de abrir a tela.
---

## User goal
Encerrar um handoff aberto do projeto marcando-o como expirado pela tela de
Handoffs do escopo.

## Steps (each step is a UI ACTION + the expected result)
1. Abre **Handoffs** do projeto de teste → o handoff do próprio root aparece (agente `claude-code`, badge `aberto`); sem precisar de "todos os donos".
2. (topo) **observa o botão "Executar" da seção "Expirar handoffs abertos"** → habilitado (há handoff aberto do próprio usuário no escopo — o dono que o engine considera).
3. **clica em "Executar"** → o diálogo de confirmação ("Expirar") abre.
4. (diálogo) **confirma com "Expirar"** → o strip mostra a contagem expirada (`1`); a linha do handoff passa ao badge `expirado` (a lista recarrega sozinha); o botão "Executar" desabilita (não há mais handoff aberto do próprio usuário no escopo).

## Expected result
O handoff aberto do root sai de `aberto` para `expirado` com confirmação, a
contagem aparece no strip e o botão de expirar desliga quando não sobra
handoff aberto do próprio usuário no escopo.

Regra de dono (correção do defeito 5): o botão só habilita com handoff aberto
do próprio usuário — o engine (`POST /admin/handoffs/expire`) só expira
handoffs do chamador, e a lista sem "todos os donos" é o recorte por dono do
chamador. Com "todos os donos" ligado e só handoffs de outros donos, o botão
fica desabilitado e um texto curto diz por quê ("O engine só expira handoffs
do seu próprio usuário; handoffs de outros donos ficam abertos.").