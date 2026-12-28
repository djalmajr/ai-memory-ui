---
id: assistant-control-the-conversation
name: Parar, refazer, editar e limpar
persona: common-user
entry: "/web/help"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/components/assistant-composer.tsx"]
surfaces:
  - screen:/help
---

## User goal
Corrigir o rumo da conversa: interromper uma resposta, pedir outra, consertar a
pergunta e recomeçar do zero.

## Steps (each step is a UI ACTION + the expected result)
1. **Pergunta algo longo e clica em "Parar"** com a resposta no meio → o texto recebido fica, o campo volta na hora, e nada mais entra nessa resposta, nem depois de outra pergunta. Parada antes de sair texto, "Resposta interrompida" aparece na mesma caixa das respostas, com "Refazer resposta" logo abaixo.
2. Numa resposta pronta, **clica em "Refazer resposta"** → a resposta antiga sai na hora e aparece “Pensando…”; se a nova falhar ou for parada antes de ter texto, a antiga volta, sob a mesma pergunta.
3. Em qualquer pergunta, **clica em "Editar pergunta"** → o balão vira um campo no mesmo lugar, com o texto e o foco nele; nada é enviado, e o campo de baixo não muda. Quando o campo de baixo cresce ou encolhe, quem estava no fim da conversa continua nele, e quem não estava não se move. Esc ou "Cancelar" desfaz.
4. (campo da pergunta) **corrige e envia** → a pergunta antiga e tudo abaixo dela saem na hora, aparece “Pensando…” e a resposta nova parte só do que está acima.
5. (seletor "2/2" sob a pergunta) **clica em "Versão anterior"** → a pergunta antiga volta com tudo o que vinha abaixo dela; "Próxima versão" traz a corrigida.
6. (cabeçalho do painel) **clica em "Limpar conversa"** → a conversa some e as perguntas prontas voltam; a pergunta seguinte não carrega nada do que foi apagado.

## Expected result
Cada controle faz só o que diz: parar não apaga, refazer não deixa a pessoa sem
resposta, editar não perde a versão anterior e limpar esquece de verdade.
