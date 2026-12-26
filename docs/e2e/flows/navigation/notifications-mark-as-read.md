---
id: notifications-mark-as-read
name: Marcar uma notificação como lida e ver o que falta
persona: root-admin
entry: "/web/help"
preconditions:
  - Engine real no ar pelo harness e sessão do root. A lista de avisos é escrita pelo teste, porque os casos pedem dias de espera ou disco cheio; a tela, o foco, o teclado e o armazenamento são os do navegador.
---

## User goal
Separar o que já viu do que ainda não viu, sem perder nada de vista.

## Steps (each step is a UI ACTION + the expected result)
1. **Clica no sino** → o painel abre ancorado nele, na aba "Todas", com lista de rolagem própria; no celular ocupa a largura da janela; em janela muito baixa, rola inteiro. O sino fica entre o tema e o assistente. Abrir não marca nada.
2. **Aperta Esc, clica de novo no sino ou clica fora** → o painel fecha e o foco volta ao sino.
3. (um aviso) **com o teclado, aperta "Marcar como lido"** → o aviso fica no mesmo lugar, sem o ponto e com o texto mais apagado; o botão vira "Marcar como não lido" e mantém o foco; o número do sino diminui; o leitor de tela ouve "Marcado como lido", a frase e o projeto. Um clique duplo marca uma vez só.
4. **Com as setas, passa por "Problemas" e "Sugestões"** → cada aba mostra só os seus, com a contagem de não lidos num selo.
5. (em "Sugestões") **aperta "Marcar todos como lidos"** → só as sugestões mudam, e o botão fica desabilitado, com o foco.
6. **Fecha e abre o sino** → abre em "Todas", com os não lidos primeiro e os lidos depois.
7. (disco quase cheio, lido) **deixa a tela aberta por 24 horas** → ele volta sozinho a não lido, na lista e no número. Um aviso que não é erro continua lido.
8. **Marca um aviso em outra aba do navegador** → ele aparece lido nesta também.
9. **Entra com um aviso que tinha escondido ou adiado numa versão anterior** → ele está na lista, lido.
10. **Abre uma aba sem nenhum aviso** → uma frase diz isso.
11. **Abre o sino sem nenhum aviso** → "Tudo em ordem", sem abas, e o sino sem número.

## Expected result
Nada sai da lista por ter sido lido, uma falha grave não fica esquecida, e marcar não muda nada para as outras pessoas.
