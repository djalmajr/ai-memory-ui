---
id: scope-ops-dry-run-lint
name: Operações do projeto — Lint dry-run sem LLM
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o projeto `e2e-proj` tem páginas semeadas.
---

## User goal
Rodar o Lint do projeto em dry-run (sem escrita e sem LLM) e ver o resultado
no cartão, entendendo que o escopo resolvido é sempre o da rota.

## Steps (each step is a UI ACTION + the expected result)
1. No escopo `e2e-ws/e2e-proj`, abre **Operações** no grupo Manutenção da navegação → o cartão “Escopo resolvido” mostra `e2e-ws/e2e-proj` (o engine não defaulta scratch quando o escopo vem da rota) e os cartões Lint, Gerar embeddings, Varredura de esquecimento e Melhoria automática aparecem.
2. (cartão Lint) **confirma que “dry-run” está marcada (já vem por padrão) e marca “sem LLM”** → as flags ficam marcadas.
3. (cartão Lint) **clica em “Executar” do cartão Lint** → o resultado aparece no cartão: para o seed, “Nenhum finding.” (a wiki semeada não tem achados de lint), sem erro.

## Expected result
O Lint do projeto roda em dry-run sem LLM e reporta “Nenhum finding.” para o
seed; o cartão confirma que o escopo é o da rota. Nenhuma escrita é feita
(dry-run), e as outras operações não são disparadas.