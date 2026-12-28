---
id: assistant-save-while-project-changes
name: Salvar uma página cujo projeto um cartão do assistente mudou
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados. O binário precisa responder `GET /api/v1/assistant/operations`.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Um projeto próprio da rodada com uma página. Para unir, um segundo projeto, com e sem uma página de mesmo caminho.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/components/assistant-proposal.tsx"]
surfaces:
  - screen:/
---

## User goal
Mudar o projeto pelo assistente sem perder o texto que já estava no editor, e salvar
esse texto no lugar certo.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre a página no editor e troca o texto**, sem salvar.
2. **Pede ao assistente para renomear o projeto e clica em "Executar"** → "concluído"; o editor continua aberto, com o texto.
3. **Clica em "Salvar"** → a tela passa para a página no nome novo, com o texto; o nome antigo não volta a existir.
4. **Repete com mover e com unir** → o texto vai para o projeto que ficou.
5. **Repete com unir, quando os dois projetos têm a página** → nada é salvo; o editor diz "Esta página mudou desde que você a abriu", mantém o texto e oferece abrir a página atual em outra aba.
6. **Repete com renomear e perde a resposta** → o texto continua no editor, e "Salvar" diz que o projeto pode ter mudado de nome e que nada foi salvo. Depois de "Tentar de novo" no cartão, "Salvar" grava no nome novo.
7. **Repete com renomear e clica em "Salvar" quando o servidor já renomeou e o cartão ainda espera a resposta** → o mesmo aviso, com o editor aberto. Quando o cartão termina, "Salvar" grava no nome novo o que está no editor, também o que foi escrito nesse meio-tempo.
8. **Continua escrevendo enquanto a gravação não responde** → o editor fica aberto com o texto novo; "Salvar" de novo grava esse texto.
9. **Renomeia, vai a outra tela e usa o Voltar do navegador** → o editor abre com o nome antigo; "Salvar" diz que o projeto pode ter mudado de nome, e o projeto antigo não volta a existir.

## Expected result
O texto do editor não se perde nem apaga outro. Salvar grava no projeto que ficou, ou não
grava e diz por quê; nunca cria de novo o que mudou de nome, de lugar ou foi unido. Quem
decide é o servidor: ver [`docs/engine.md`](../../../engine.md).
