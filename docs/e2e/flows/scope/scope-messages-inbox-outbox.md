---
id: scope-messages-inbox-outbox
name: Mensagens do escopo — caixa de entrada, enviadas e o formulário de envio
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o seed não cria mensagens — a jornada cobre os estados vazios.
---

## User goal
Abrir as Mensagens do projeto, ver que a caixa de entrada está vazia no seed
e conhecer o formulário de envio na aba de enviadas — sem enviar nada.

## Steps (each step is a UI ACTION + the expected result)
1. No escopo `e2e-ws/e2e-proj`, abre **Mensagens** na navegação → a aba padrão “Caixa de entrada” mostra “Nenhuma mensagem pendente.”.
2. (abas) **clica na aba “Enviadas”** → o formulário de envio aparece (Workspace destino, Projeto destino, Assunto, Corpo e o botão **Enviar**) e a lista de enviadas também está vazia (“Nenhuma mensagem pendente.”).
3. (formulário) **observa o formulário sem preencher nem enviar** → nenhum clique em “Enviar”; a tela apenas mostra o controle.

## Expected result
As duas abas alternam entre a caixa de entrada e as enviadas; o formulário de
envio existe na aba de enviadas, e o seed mantém ambas as listas vazias sem
erro. Nenhuma mensagem é enviada.