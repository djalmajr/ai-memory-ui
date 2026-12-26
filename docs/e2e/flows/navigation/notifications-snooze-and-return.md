---
id: notifications-snooze-and-return
name: Adiar uma notificação e vê-la voltar
persona: root-admin
entry: "/web/help"
preconditions:
  - Engine real no ar pelo harness e sessão do root. A lista de avisos é escrita pelo teste, porque os casos pedem dias de espera ou disco cheio; a tela, o foco, o teclado e o armazenamento são os do navegador.
---

## User goal
Tirar da frente um aviso que não dá para resolver agora, sem o risco de esquecê-lo.

## Steps (each step is a UI ACTION + the expected result)
1. **Clica no sino** → o painel abre ancorado nele, com lista de rolagem própria; no celular ocupa a largura da janela. O sino fica entre o tema e o assistente.
2. **Aperta Esc, clica de novo no sino ou clica fora** → o painel fecha e o foco volta ao sino.
3. (disco quase cheio) **clica em "Lembrar mais tarde"** → só "Em 1 hora" e "Amanhã": um erro grave não some por uma semana. O botão não muda de fundo com o menu aberto. Esc fecha só o menu.
4. (outro aviso) **com o teclado, abre o menu e escolhe "Em 1 semana"** → o aviso sai da lista e do número, o foco vai para o seguinte, e o leitor de tela ouve até quando.
5. **Espera o prazo com a tela aberta** → o aviso volta sozinho à lista e ao número.
6. **Dá um clique duplo numa opção do menu** → só um aviso é adiado, e o seguinte não reage.
7. **Entra com um aviso que tinha marcado "Não avisar mais"** → ele está em "adiadas", com prazo de uma semana, ou até o dia seguinte às 9h se for um erro grave.
8. **Abre o sino sem nenhum aviso** → "Tudo em ordem", e o sino sem número.

## Expected result
Nada fica escondido para sempre, e adiar não muda nada para as outras pessoas.
