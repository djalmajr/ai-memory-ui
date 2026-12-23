---
id: assistant-control-the-conversation
name: Parar, refazer, editar e limpar
persona: common-user
entry: "/web/help"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
---

## User goal
Corrigir o rumo da conversa: interromper uma resposta, pedir outra, consertar a
pergunta e recomeçar do zero.

## Steps (each step is a UI ACTION + the expected result)
1. **Pergunta algo longo e clica em "Parar"** com a resposta no meio → o texto recebido fica, o campo volta na hora, e nada mais entra nessa resposta, nem depois de outra pergunta.
2. Numa resposta pronta, **clica em "Refazer resposta"** → a resposta antiga sai na hora e aparece “Pensando…”; se a nova falhar ou for parada antes de ter texto, a antiga volta, sob a mesma pergunta.
3. (última pergunta) **clica em "Editar pergunta"** → o texto volta ao campo, com o foco nele; nada é enviado.
4. (campo) **corrige e envia** → a pergunta corrigida entra como nova, com a própria resposta.
5. (cabeçalho do painel) **clica em "Limpar conversa"** → a conversa some e as perguntas prontas voltam; a pergunta seguinte não carrega nada do que foi apagado.

## Expected result
Cada controle faz só o que diz: parar não apaga, refazer não deixa a pessoa sem
resposta, editar não envia e limpar esquece de verdade.
