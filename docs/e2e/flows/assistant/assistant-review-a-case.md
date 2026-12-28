---
id: assistant-review-a-case
name: Entender por que uma resposta do assistente falhou
persona: common-user
entry: "/web/assistant-cases"
preconditions:
  - Engine real no ar pelo harness com o binário local e os casos ligados (`AI_MEMORY_ASSISTANT_CASES__ENABLED=true AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`). O binário precisa responder `GET /api/v1/assistant/cases`.
  - Na suíte, o modelo é o stub do harness, que recusa a pergunta (`fail`) ou para no limite de tokens (`cut`). O caso, a permissão e o que é apagado são do engine.
  - Para os passos do administrador, o root e mais de 50 casos.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/screens/assistant-cases.tsx", "src/lib/assistant-cases.ts"]
surfaces:
  - screen:/assistant-cases
---

## User goal
Saber por que uma resposta deu errado e apagar o texto depois de analisar.

## Steps (each step is a UI ACTION + the expected result)
1. **Pergunta algo ao assistente, e a resposta falha** → a conversa mostra o erro, e o engine guarda o caso.
2. **Clica em "Casos do assistente" no menu Conta** (em Monitoramento, para o administrador) → a lista, com o caso mais novo primeiro, "A analisar". Só o administrador vê a coluna Pessoa e a contagem do dia.
3. **Clica na data do caso** → os motivos em frases, a pergunta, a resposta ou o erro, os passos e as páginas lidas. Conversa anterior, argumentos, texto cortado e dados técnicos vêm fechados.
4. **Abre "O que foi escrito até parar"** → o pedaço que o modelo escreveu. Página lida que a pessoa pode abrir é um link.
5. **Clica em "Copiar caso"** → o que está na tela, em Markdown.
6. **Clica em "Marcar como analisado" e aperta Esc** → nada muda, e o foco volta ao botão.
7. **Clica de novo e confirma em "Apagar e marcar"** → a tela diz que o texto foi apagado e mostra só os motivos e os dados técnicos. Se o servidor recusa, a confirmação continua aberta, diz que nada foi apagado e aceita outra tentativa.
8. **Volta pela trilha ou pelo navegador** → a mesma página da lista, com o caso "Analisado".
9. **Abre o endereço de um caso de outra pessoa** → "Caso não encontrado".

Uma resposta que a pessoa marcou como ruim também vira caso: ver `assistant-rate-an-answer`.

## Expected result
Nada é apagado sem a confirmação. O texto do caso aparece como texto: HTML, imagem e link escritos nele
não funcionam. Num servidor que não guarda casos, o menu não tem o item, e o endereço direto explica por quê.
