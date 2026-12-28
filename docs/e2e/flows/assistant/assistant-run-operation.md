---
id: assistant-run-operation
name: Rodar uma operação do servidor pelo assistente
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Projeto próprio da rodada com duas páginas de mesmo título (um achado certo; sem achado, o engine não grava relatório); `_lint/report.md` não existe nele.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/components/assistant-operation.tsx", "src/lib/assistant-operations.ts"]
surfaces:
  - screen:/
---

## User goal
Pedir o lint do projeto pela conversa, ver o que ele acharia e só então rodar
de verdade.

## Steps (each step is a UI ACTION + the expected result)
1. No projeto, como root, **pede "Rode o lint deste projeto."** → surge o cartão "Lint do projeto" com o projeto alvo, "Cancelar", "Prévia" e "Executar" no rodapé, e recolher no cabeçalho.
2. (cartão) **clica em "Prévia"** → o número de problemas aparece no cartão; nenhum relatório é gravado.
3. (cartão) **clica em "Executar"**, com ou sem a prévia → o cartão sai, e a conversa guarda "Lint do projeto · <projeto> · concluído" com o resultado; `_lint/report.md` passa a existir no projeto.
4. **Pede de novo e clica em "Cancelar"** → "cancelada"; nada roda.

## Expected result
A prévia não escreve, executar escreve o relatório no projeto certo e cancelar
não executa nada.
