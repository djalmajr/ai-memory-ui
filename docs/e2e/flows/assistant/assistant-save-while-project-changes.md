---
id: assistant-save-while-project-changes
name: Salvar uma página cujo projeto um cartão do assistente mudou
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados. O binário precisa responder `GET /api/v1/assistant/operations`.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Um projeto próprio da rodada com uma página. Para unir, um segundo projeto, com e sem uma página de mesmo caminho.
---

## User goal
Mudar o projeto pelo assistente sem perder o texto que já estava no editor, e salvar
esse texto no lugar certo.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre a página no editor e troca o texto**, sem salvar.
2. **Pede ao assistente para renomear o projeto e clica em "Executar"** → "concluído"; o editor continua aberto, com o texto.
3. **Clica em "Salvar"** → a tela passa para a página no nome novo, com o texto; o nome antigo não volta a existir.
4. **Repete com mover e com unir** → o texto vai para o projeto que ficou.
5. **Repete com unir, quando os dois projetos têm a página** → nada é salvo; o editor diz que a página mudou, mantém o texto e oferece abrir a página atual em outra aba.
6. **Repete com renomear e perde a resposta** → o texto continua no editor, e "Salvar" diz que o projeto não foi encontrado. Depois de "Tentar de novo" no cartão, "Salvar" grava no nome novo.

## Expected result
O texto do editor nunca se perde nem apaga outro, e salvar nunca cria de novo o projeto
que mudou de nome, de lugar ou foi unido.
