---
id: sign-out-during-a-refetch
name: A conta muda enquanto as listas são relidas
persona: common-user
entry: "/web/login"
preconditions:
  - Engine real no ar pelo harness, com as contas `common` e `root` semeadas.
  - A segunda parte pede o assistente (`AIMUI_E2E_ENGINE_BIN`); sem ele, aparece como pulada.
---

## User goal
Sair, ou perder a sessão, e deixar a próxima pessoa entrar na mesma aba, mesmo com o servidor lento.

## Steps (each step is a UI ACTION + the expected result)
1. Logada, **abre Workspaces, deixa a aba e volta depois de 15 segundos** → a tela relê os dados; as respostas ficam presas.
2. **Sai pelo menu do avatar** → a tela de login aparece na hora, sem esperar as respostas.
3. (login, sem recarregar a página) **outra pessoa entra** → o console abre com o nome e o menu dela.
4. As respostas presas chegam → a tela continua a ser a da nova pessoa.
5. Outra vez no passo 1, com uma pergunta escrita no assistente, **envia, e o servidor responde 401** → a tela de login aparece, e a próxima pessoa entra.

## Expected result
Trocar de conta não depende das consultas em curso, a página não para, e nada da pessoa anterior aparece para a seguinte.
