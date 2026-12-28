---
id: assistant-dictate-a-question
name: Ditar a pergunta, revisar e enviar
persona: common-user
entry: "/web/help"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Na suíte, o microfone é um oscilador entregue por `getUserMedia`; a gravação, o envio e o engine são os de verdade. O texto transcrito vem do stub.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/components/assistant-composer.tsx", "src/lib/dictation.ts"]
surfaces:
  - screen:/help
---

## User goal
Perguntar falando e conferir o texto antes de enviar.

## Steps (each step is a UI ACTION + the expected result)
1. **Clica em "Ditar"** e permite o microfone → a barra de gravação aparece, com o relógio andando e o limite ao lado.
2. (barra) **clica em "Parar e transcrever"** → o microfone desliga já e a barra indica a transcrição.
3. (campo) **espera o texto** → ele entra no campo, com o foco nele; nada foi enviado.
4. (campo) **corrige o texto e envia** → a pergunta corrigida entra na conversa e é respondida.
5. Com um rascunho no campo, **clica em "Ditar" e depois em "Cancelar ditado"** → o microfone desliga, nenhum áudio sai e o rascunho continua.
6. **Nega o microfone** quando o navegador pergunta → o painel diz que o acesso foi negado e como permitir; digitar e enviar continua funcionando, e o aviso some.
7. **Dita e o serviço recusa a gravação** → um aviso aparece, o rascunho continua e "Ditar" volta.

## Expected result
A fala nunca é enviada sem revisão, o microfone nunca fica ligado depois de parar
ou cancelar, e nenhum erro do ditado apaga o que a pessoa escreveu.
