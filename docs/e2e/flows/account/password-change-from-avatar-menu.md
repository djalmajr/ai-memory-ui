---
id: password-change-from-avatar-menu
name: Troca de senha pelo menu do avatar
persona: common-user
entry: "/web/login"
preconditions:
  - Engine real no ar pelo harness, com a usuária dedicada `pwchange` semeada (senha conhecida, já trocada uma vez).
---

## User goal
Trocar a própria senha pelo menu do avatar, sem sair do console, e entrar de novo com a senha nova.

## Steps (each step is a UI ACTION + the expected result)
1. Logada, **abre o menu do avatar e clica em “Trocar senha”** → abre o modal com Senha atual, Nova senha e Confirmar nova senha.
2. (modal) **informa a senha atual e a nova (duas vezes) e salva** → o modal mostra “Senha alterada com sucesso.”.
3. (modal) **fecha e sai pelo menu do avatar** → volta à tela de login.
4. (login) **entra com usuário e a senha nova** → chega à visão geral, sem o formulário de troca.

## Expected result
O modal confirma a troca; um novo login com a senha nova entra no console (e o formulário de troca obrigatória não reaparece).
