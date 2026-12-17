---
id: scope-messages-send-pop-cancel
name: Enviar, cancelar e pegar (pop) mensagens entre projetos
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva.
  - O teste cria os projetos próprios (ex.: `e2e-wmsg-from-<run>` e
    `e2e-wmsg-to-<run>`) dentro de `e2e-ws` pela API do root — a inbox do
    destino fica vazia por construção e `e2e-proj`/`e2e-other` nunca são tocados.
---

## User goal
Mandar uma mensagem de um projeto para outro pela tela de Mensagens do escopo,
retrair uma (cancelar) e pegar (pop) a outra no projeto de destino.

## Steps (each step is a UI ACTION + the expected result)
1. Abre **Mensagens** do projeto de origem → a inbox está vazia ("Nenhuma mensagem pendente.").
2. (tabs) **clica na aba "Enviadas"** → o formulário de envio aparece (Workspace destino, Projeto destino, Assunto, Corpo, botão "Enviar").
3. (formulário) **preenche destino (`e2e-ws` / projeto de destino), assunto e corpo e clica em "Enviar"** → a mensagem aparece na outbox com o assunto e o badge de estado `pending`.
4. (outbox) **clica no botão "Cancelar" da linha** → "1 cancelada" aparece e a linha sai da outbox.
5. (formulário) **envia uma segunda mensagem** (mesmo assunto/corpo) → a linha volta para a outbox.
6. Abre **Mensagens** do projeto de destino → a inbox lista a mensagem (assunto + `pending`).
7. (inbox) **clica no botão "Pegar" da linha** → o corpo da mensagem aparece no painel da mensagem pega e a inbox fica vazia ("Nenhuma mensagem pendente.").

## Expected result
Enviar grava na outbox do projeto de origem; cancelar retrai a mensagem
("1 cancelada", linha removida); o projeto de destino pega (pop) a mensagem
restante — corpo visível e inbox esvaziada. A mensagem cancelada não pode ser
pegada: a jornada envia duas mensagens, uma para cancelar e outra para o pop.