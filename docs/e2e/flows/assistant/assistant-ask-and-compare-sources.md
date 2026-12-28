---
id: assistant-ask-and-compare-sources
name: Perguntar, acompanhar as etapas e conferir nas fontes
persona: common-user
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Projeto próprio da rodada com as páginas `decisions/caixa-azul.md` ("O contrato fica na caixa azul.") e `notes/chave-do-armario.md` ("A chave fica com a recepção.").
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/components/assistant-surface.ts"]
surfaces:
  - screen:/
---

## User goal
Descobrir uma informação que está espalhada na memória do projeto e conferir, na
página original, se a resposta é fiel.

## Steps (each step is a UI ACTION + the expected result)
1. No projeto, **clica em "Abrir o assistente"** no cabeçalho → o painel abre à direita e o cursor já está no campo.
2. (painel) **digita "Onde fica o contrato e quem tem a chave?" e aperta Enter** → a pergunta aparece na conversa, uma linha diz a etapa em curso ("Leitura de página"), o campo trava e "Enviar" vira "Parar".
3. (painel) **espera a resposta** → o texto aparece, a linha vira o resumo "Concluiu N etapas" e o campo volta.
4. (resposta) **clica em "Concluiu N etapas" e depois numa etapa** → a lista abre; a etapa mostra o que foi consultado e em qual projeto.
5. (resposta) **clica em "2 fontes"** → aparecem as páginas citadas, pelo título.
6. (fontes) **clica em "Chave do armário"** → a página abre na tela ao lado, na mesma aba, com "A chave fica com a recepção."; a conversa continua no painel.
7. (fontes) **clica em "Caixa azul"** → a tela ao lado troca para essa página; nada fica por baixo do painel.

## Expected result
Cada fonte abre exatamente a página que nomeia, ao lado da resposta, e a pessoa
compara as duas sem voltar nem reabrir nada.
