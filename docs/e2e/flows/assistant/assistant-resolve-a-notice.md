---
id: assistant-resolve-a-notice
name: Resolver um problema que o assistente avisou
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`). O binário precisa responder `GET /api/v1/assistant/notices`.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Dois projetos próprios da rodada que respondem pelo mesmo nome no workspace — um simples, `<nome>`, e o de um repositório, `acme-<nome>`, criado por uma sessão com `identity=github.com/acme/<nome>`.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/lib/assistant-notices.ts"]
surfaces:
  - screen:/
---

## User goal
Saber que algo precisa de atenção sem ter perguntado, e resolver sem procurar onde.

## Steps (each step is a UI ACTION + the expected result)
1. Como root, **abre a lista de projetos** → o sino do cabeçalho mostra quantos erros e atenções não lidos há (até 9, depois "9+"); o nome do botão diz a quantidade exata. Sugestões não contam. O botão do assistente não tem número.
2. **Clica no sino** → um painel ancorado nele, "Notificações", com todos os avisos, os mais graves primeiro.
3. (aviso do nome repetido) **clica em "Resolver"** → o painel fecha, o assistente abre e a pergunta sai pronta, com os nomes dos dois projetos e sem ids; acima do campo surge o cartão "Unir projetos". Nada mudou no engine; o aviso fica lido.
4. (cartão) **clica em "Prévia", se quiser, digita o nome e clica em "Executar"** → "concluído"; o aviso some, e o número no sino diminui sem recarregar.
5. Em outro aviso, **clica em "Marcar como lido"** → ele fica no lugar, mais apagado, e continua lido depois de recarregar, até o problema crescer, ficar mais grave, ou acabar e voltar. Um erro volta a não lido em 24 horas.
6. **Sai e entra com outra conta** → o aviso aparece para ela, não lido. Quem não pode executar a operação vê "Ver detalhes" no lugar de "Resolver".
7. **Volta à primeira conta, abre o sino e clica em "Marcar como não lido"** → o ponto e o número voltam.

## Expected result
Nenhuma operação roda sem a confirmação no cartão. Os avisos, o número e o que foi lido
são de cada pessoa: nada passa de uma conta para outra. Sem o assistente, o sino continua, sem
os botões que perguntam. Num engine sem a rota, o sino não aparece.
