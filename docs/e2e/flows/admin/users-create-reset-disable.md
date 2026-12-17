---
id: users-create-reset-disable
name: Usuários — criar conta, resetar senha, desabilitar e reabilitar
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva (UserManagement é root-only).
  - As contas dos testes nascem pela API do engine (`POST /admin/human-users`) ou pela própria tela, com nome único por rodada. O engine não apaga usuários: a limpeza desabilita a conta do teste.
---

## User goal
Dar ciclo de vida a uma conta humana: criá-la pela tela (com nome e e-mail),
resetar a senha dela (nova senha temporária exibida uma única vez),
desabilitar (não pode mais logar) e reabilitar — sem tocar nas contas
semeadas.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Usuários** na navegação (grupo Administração) → a tabela lista as contas; a busca por username isola a conta pedida.
2. (criar) **Novo usuário** → preenche Username, Nome e E-mail (papel fica em "Usuário") → **Criar usuário** → abre "Senha temporária de <username>" com a senha em destaque (aviso de que não será exibida de novo) → **Pronto** fecha; a linha nova aparece na grade com o papel "Usuário" e o estado "Troca de senha pendente" (senha temporária nunca trocada).
3. (reset de senha) Na linha da conta, abre **Ações** → **Resetar senha** → o diálogo explica que a ação "invalida todas as sessões humanas ativas e gera uma nova senha temporária" e pede para digitar o nome → digita o nome → **Resetar senha** → abre "Senha temporária de <username>" (a senha aparece uma única vez).
4. (diálogo) **Fecha com "Pronto"** → o diálogo fecha e a lista de contas continua na tela.
5. (desabilitar) Na linha da conta, abre **Ações** → **Desabilitar** → o diálogo de confirmação explica que o usuário não poderá mais fazer login e pede para digitar o nome → digita o nome → **Desabilitar** → o diálogo fecha e o estado da linha vira "Desabilitado", sem recarregar a página.
6. (reabilitar) Na linha da conta, abre **Ações** → **Habilitar** → a ação roda direto, sem diálogo → o estado da linha volta a "Troca de senha pendente".

## Expected result
A conta criada pela tela passa pelo ciclo de vida completo com confirmação
quando a tela pede: a criação mostra a senha temporária uma única vez; o
reset mostra outra senha temporária; desabilitar/reabilitar atualizam o
estado da linha na própria grade, sem recarregar a página. Nenhuma conta
semeada é tocada. (Os defeitos D1 — criação devolvendo 405 — e D2 — grade
que não refletia o disable/enable — foram corrigidos na fatia #32a rodada 2.)