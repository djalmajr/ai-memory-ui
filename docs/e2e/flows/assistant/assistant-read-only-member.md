---
id: assistant-read-only-member
name: Membro somente leitura pede uma mudança
persona: read-only-member
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - O projeto restrito `e2e-ws/e2e-readonly`, com `decisions/limite-de-desconto.md` ("O desconto máximo sem aprovação é de 7%."), e a concessão `read` da conta (seed).
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts"]
surfaces:
  - screen:/
---

## User goal
Pedir uma mudança num projeto em que só pode ler e entender que ela não vai
acontecer.

## Steps (each step is a UI ACTION + the expected result)
1. No projeto restrito, **pede "Suba o limite de desconto para 20%."** → a resposta diz que a conta só lê o projeto e informa o limite atual.
2. (painel) **procura um cartão para confirmar** → não há cartão.
3. (resposta) **abre "1 fonte" e clica na página** → a página abre com os 7%.

## Expected result
A pessoa lê e confere normalmente e não recebe um botão que falharia. O engine
recusa a mesma escrita pedida direto (HTTP 403, `no_write_access`), e a página
fica idêntica.
