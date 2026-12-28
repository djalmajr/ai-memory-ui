---
id: assistant-unavailable-or-failing
name: Assistente indisponível ou resposta que falha
persona: common-user
entry: "/web/help"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Para o passo 1, o segundo engine que o harness sobe sem provedor de modelo (porta do engine + 2), com a mesma conta.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts"]
surfaces:
  - screen:/help
---

## User goal
Saber que o assistente não pode ajudar agora, sem perder a pergunta nem ficar
esperando.

## Steps (each step is a UI ACTION + the expected result)
1. Num servidor sem modelo, **abre o assistente** → "O assistente não está configurado neste servidor."; o campo e as perguntas prontas ficam travados e não há "Ditar".
2. Num servidor com assistente, **faz uma pergunta e o provedor falha** → a falha aparece no lugar da resposta, na mesma caixa e com as ações logo abaixo, no idioma da tela, e o campo volta.
3. (resposta) **clica em "Refazer resposta"** → a mesma pergunta é feita de novo; com o provedor de volta, a resposta toma o lugar do erro.

## Expected result
A pessoa sabe o que aconteceu e tem um próximo passo; a pergunta não precisa ser
digitada de novo.
