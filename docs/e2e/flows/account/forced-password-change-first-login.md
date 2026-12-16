---
id: forced-password-change-first-login
name: Troca obrigatória no primeiro login
persona: common-user
entry: "/web/login"
preconditions:
  - Engine real no ar pelo harness, com uma usuária nova semeada ainda com `must_change_password` (senha temporária conhecida só pelo arquivo ignorado).
---

## User goal
No primeiro acesso, trocar a senha temporária antes de chegar ao console.

## Steps (each step is a UI ACTION + the expected result)
1. (login) **informa usuário e senha temporária e entra** → o próprio card vira “Trocar senha”, com o aviso de que é preciso definir uma nova senha antes de acessar o console.
2. (troca obrigatória) **informa a senha atual, a nova (duas vezes) e confirma** → entra no console já autenticada.

## Expected result
A troca obrigatória substitui o login no primeiro acesso; ao concluir, a usuária está dentro do console e não volta a ver o formulário no próximo login.
