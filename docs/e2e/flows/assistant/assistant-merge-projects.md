---
id: assistant-merge-projects
name: Unir dois projetos pelo assistente
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados. O binário precisa responder `GET /api/v1/assistant/operations`.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Dois projetos próprios da rodada no mesmo workspace, com uma página de mesmo caminho nos dois. O que some tem também uma página só dele e uma sessão encerrada, com o handoff que o engine cria.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/components/assistant-operation.tsx", "src/lib/assistant-operations.ts"]
surfaces:
  - screen:/
---

## User goal
Juntar dois projetos que são o mesmo, sabendo antes o que vai passar, e continuar
o trabalho no que ficou.

## Steps (each step is a UI ACTION + the expected result)
1. Na lista de projetos do workspace, como root, **abre o projeto que vai sumir** → a wiki dele.
2. **Pede "Una <antigo> com <atual>."** → surge o cartão "Unir projetos", com o que some, o que fica e "Sem volta". Se outro workspace tem um projeto de mesmo nome, e o engine manda `target.same_name`, o cartão diz qual é e que não mexe nele, até a operação terminar.
3. (cartão) **digita o nome** → "Executar" fica habilitado, com ou sem prévia. Quem não quer a prévia clica em "Executar" e a união acontece. Vale também se o projeto mudou de nome depois da proposta: o cartão pede o nome que mostra, o pedido vai por id, e o resultado diz o nome novo.
4. (cartão, opcional) **clica em "Prévia"** → sessões, handoffs, páginas nos dois projetos e versões de página, com os números do engine; nada mudou ainda.
5. (cartão) **digita o nome do outro projeto** → "Executar" fica desabilitado.
6. (cartão) **digita o nome certo e clica em "Executar"** → o cartão sai, e a conversa guarda "concluído", com os números em uma linha; a tela passa sozinha para o projeto que ficou, com as páginas dos dois.
7. **Volta ao workspace pela trilha** → o projeto que sumiu não está na lista, sem recarregar.
8. Num outro projeto, **renomeia pelo cartão e perde a resposta** → o cartão diz que a operação pode ter sido feita; **"Tentar de novo"** conclui e leva ao nome novo, e uma pergunta antiga editada é respondida.

## Expected result
O projeto antigo deixa de existir no engine. Na página de mesmo caminho, o texto do
antigo fica depois do texto do que ficou. Ninguém termina numa tela, lista ou
pergunta do nome que não existe mais.
