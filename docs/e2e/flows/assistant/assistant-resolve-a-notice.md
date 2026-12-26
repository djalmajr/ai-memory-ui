---
id: assistant-resolve-a-notice
name: Resolver um problema que o assistente avisou
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`). O binário precisa responder `GET /api/v1/assistant/notices`.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Dois projetos próprios da rodada que respondem pelo mesmo nome no workspace — um simples, `<nome>`, e o de um repositório, `acme-<nome>`, criado por uma sessão com `identity=github.com/acme/<nome>`.
---

## User goal
Saber que algo precisa de atenção sem ter perguntado, e resolver sem procurar onde.

## Steps (each step is a UI ACTION + the expected result)
1. Como root, **abre a lista de projetos** → o botão do assistente mostra quantos erros e avisos há (até 9, depois "9+"); o nome do botão diz a quantidade exata. Sugestões não contam.
2. **Abre o assistente** → acima das perguntas prontas, até três avisos, os mais graves primeiro; "Ver todos" mostra o resto no mesmo lugar.
3. (aviso do nome repetido) **clica em "Resolver"** → a pergunta sai pronta, com os nomes dos dois projetos e sem ids; acima do campo surge o cartão "Unir projetos". Nada mudou no engine, e os avisos ficam numa linha no topo da conversa.
4. (cartão) **clica em "Prévia", se quiser, digita o nome e clica em "Executar"** → "concluído"; o aviso some, e o número no botão diminui sem recarregar.
5. Em outro aviso, **clica em "Não avisar mais"** → só ele some, e continua escondido depois de recarregar, até o problema acabar, crescer ou ficar mais grave. Se era o último e há conversa, a linha do topo passa a dizer "1 aviso escondido", e abri-la oferece trazê-lo de volta.
6. **Sai e entra com outra conta** → o aviso aparece para ela. Quem não pode executar a operação vê "Entender" no lugar de "Resolver".
7. **Volta à primeira conta, clica em "Ver todos" e em "Trazer de volta 1 escondido"** → o aviso volta.

## Expected result
Nenhuma operação roda sem a confirmação no cartão. Os avisos, o número e o que foi escondido
são de cada pessoa: nada passa de uma conta para outra. Num engine sem a rota, ou com os
avisos desligados, a tela é a de antes.
