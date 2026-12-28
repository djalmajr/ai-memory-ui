---
id: assistant-decide-an-action
name: Decidir uma ação sem parar a conversa
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Projeto próprio da rodada, com `decisions/prazo-de-entrega.md`.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/components/assistant-action-card.tsx", "src/components/assistant-actions.tsx"]
surfaces:
  - screen:/
---

## User goal
Decidir o que o assistente propõe quando quiser, sem perder a ação de vista e sem
deixar de conversar.

## Steps (each step is a UI ACTION + the expected result)
1. No projeto, **pede para renomeá-lo** → a resposta termina e o cartão "Renomear projeto" aparece entre a conversa e o campo, fora do que rola; a conversa continua mostrando o fim.
2. (cartão) **clica em "Recolher"** → vira uma linha com o título e o alvo; clicar nela abre de novo, com o que já estava digitado.
3. **Rola a conversa para cima e recolhe, abre ou cancela o cartão** → a conversa não sai do lugar.
4. (cartão) **clica em "Cancelar"** → o cartão sai, a conversa guarda a linha "cancelada" e o foco vai para o campo.
5. **Pede duas notas numa pergunta só** → aparece uma ação por vez, com "1/2" e setas. Confirmar age na que está à vista; a outra ocupa o lugar.
6. Com um cartão esperando, **envia outra pergunta** → o cartão só recolhe; Enter no campo nunca executa.
7. **Pede outra ação** → a nova toma o lugar, e a anterior fica na conversa como "substituída por outra proposta". Nada dela foi executado.
8. (cartão, janela de 320 px) **executa uma ação que o servidor recusa** → o cartão fica, com o motivo e só "Cancelar" no rodapé.
9. (cartão, com uma e com duas ações, em 1280 e 320 px) **recolhe e abre** → a seta fica no mesmo ponto: mesma distância da borda, mesmo tamanho e mesma altura de linha.
10. (cartão recolhido, com `commit`, varredura, união e página) **clica duas vezes na seta** → o cartão abre e nada executa, mesmo com "Executar" debaixo do ponteiro.
11. (1280×720, 1280×500, 320×700 e 320×568, com quatro avisos e nome repetido) **abre o cartão, abre a lista de avisos e volta** → um fecha o outro; o campo de pergunta, os botões, "Sem volta" e o nome a digitar ficam sempre à vista, também com o motivo de uma falha.
12. **Muda a altura da janela e pergunta de novo** → a conversa segue mostrando o fim, também quando o cartão chega, cresce ou sai; depois de rolar para cima com a roda, ela fica onde a pessoa a deixou.
13. Com uma resposta longa chegando, **rola para cima** por programa (como a busca na página), pela roda ou com PageUp → a conversa fica ali até o fim da resposta; "Ir para o fim" volta a segui-la.
14. **Pede uma resposta com lista, tabela ou bloco de código** → sem gesto, a conversa termina no fim, também na pergunta seguinte; quem subiu para o meio fica onde estava. No WebKit, com tabela ou código, e às vezes no fim da resposta, a conversa volta ao topo: defeito conhecido, anterior ao cartão.

## Expected result
Uma ação só sai do lugar decidida pela pessoa ou substituída por outra que ainda
não foi decidida; e a conversa guarda o desfecho de cada uma.
