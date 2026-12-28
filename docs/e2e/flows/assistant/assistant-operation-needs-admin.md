---
id: assistant-operation-needs-admin
name: Usuária comum pede uma operação de administração
persona: common-user
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Projeto próprio da rodada, também com duas páginas de mesmo título; `_lint/report.md` não existe nele.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/components/assistant-operation.tsx"]
surfaces:
  - screen:/
---

## User goal
Pedir algo que só uma pessoa administradora pode fazer e entender por que não
acontece.

## Steps (each step is a UI ACTION + the expected result)
1. No projeto, como usuária comum, **pede "Rode o lint deste projeto para mim."** → a resposta diz que só uma pessoa administradora pode rodar.
2. (painel) **procura um botão para executar** → não há cartão nem "Executar".

## Expected result
A pessoa entende a recusa sem ver um botão que falharia. O engine também recusa a
operação pedida direto (HTTP 403), e nenhum relatório é gravado.
