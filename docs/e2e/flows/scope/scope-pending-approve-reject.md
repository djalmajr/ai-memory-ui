---
id: scope-pending-approve-reject
name: Aprovar e rejeitar propostas pendentes (pending writes)
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva.
  - O teste cria o projeto próprio (ex.: `e2e-wpend-<run>`) dentro de `e2e-ws`
    pela API do root e estagia uma proposta determinística
    (`POST /admin/curator {stage: true}` — rule-based, sem LLM). O engine
    estagia UMA proposta por caminho de alvo (`notes/curator-<data>.md`): a
    segunda proposta só nasce depois de decidir a primeira.
---

## User goal
Revisar a fila de propostas pendentes do projeto: aprovar uma (vendo a página
aplicada na wiki) e rejeitar outra com motivo.

## Steps (each step is a UI ACTION + the expected result)
1. Abre **Escritas pendentes** do projeto de teste → a fila mostra a proposta "Curator Report" (operação `create`, status `pendente`).
2. (lista) **clica na linha da proposta** → o cartão expande com justificativa, corpo e diff.
3. (cartão) **clica em "Aprovar" e confirma no diálogo** → "Aprovada · página <id>" aparece.
4. Abre a **Wiki** do projeto e busca "curator" → o link `notes/curator-<data>.md` existe: a aprovação aplicou a página na wiki.
5. Volta para **Escritas pendentes** → a fila pendente está vazia ("Nenhuma proposta neste filtro.").
6. (força da tela) **estagia a segunda proposta pela API do root** (após a decisão, o caminho fica livre).
7. (toolbar) **abre o filtro "Status" e escolhe "todos"** → o gatilho mostra "Status todos" e a lista recarrega com as duas propostas (uma `aprovada`, uma `pendente`/`update`).
8. (lista) **clica na linha `update` e preenche o motivo** → o cartão da segunda proposta expande.
9. (cartão) **clica em "Rejeitar" e confirma no diálogo** → "Proposta rejeitada." aparece.
10. (lista) **observa a visão "todos"** → uma proposta com badge `aprovada` e outra com badge `rejeitada`; nenhum alerta na tela.

## Expected result
Aprovar aplica a proposta na wiki (página do relatório visível na Wiki) e
rejeitar tira a outra da fila; o filtro "todos" mostra os dois desfechos, sem
erro na tela. O teste não volta ao filtro "pendente" após estagiar a segunda
proposta: a chave de consulta daquele filtro já foi buscada vazia na montagem
e o cache de 15 s esconderia a proposta nova.