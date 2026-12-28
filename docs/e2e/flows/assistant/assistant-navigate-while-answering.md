---
id: assistant-navigate-while-answering
name: Seguir navegando enquanto a resposta chega
persona: common-user
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Projeto próprio da rodada com as páginas de `assistant-ask-and-compare-sources`.
  - Na suíte, a resposta fica presa no meio até o teste soltar; numa exploração, use uma pergunta que peça texto longo.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts"]
surfaces:
  - screen:/
---

## User goal
Fazer uma pergunta demorada e aproveitar a espera para olhar outras telas, sem
perder a resposta.

## Steps (each step is a UI ACTION + the expected result)
1. No projeto, **abre o assistente e pergunta "Conte a história da caixa azul."** → o começo da resposta aparece e o botão é "Parar".
2. (navegação) **clica em "Handoffs"** com a resposta no meio → a tela troca, o painel fica, o texto já recebido continua lá e "Parar" também.
3. (navegação) **clica em "Grafo"**, fora do projeto → a resposta continua chegando na mesma conversa.
4. (painel) **espera o fim** → a resposta se completa na tela nova.
5. **Faz outra pergunta e clica em "Fechar"** no meio da resposta → o painel some.
6. (cabeçalho) **clica em "Abrir o assistente"** → a resposta está completa. Um texto digitado e não enviado também sobrevive a fechar e abrir.
7. **Estreita a janela para 390 px e abre o assistente** → ele cobre a tela como uma folha.
8. (folha) **pergunta "Quem guarda a chave?", abre "1 fonte" e clica na página** → a folha sai da frente e a página aparece; ao reabrir, a conversa está lá.

## Expected result
Navegar, fechar e abrir nunca interrompe nem apaga uma resposta. Em tela pequena,
seguir uma fonte leva à página, não a uma página escondida atrás do painel.
