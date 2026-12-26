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
3. (disco quase cheio) **clica em "Lembrar mais tarde"** → as opções vão de "Em 1 hora" a "Em 1 dia", sem data ao lado: um erro grave não some por mais de um dia. "Final do dia" só aparece até as 17h. O botão não muda de fundo com o menu aberto. Esc fecha só o menu.
4. (outro aviso) **com o teclado, abre o menu e escolhe "Em 1 semana"** → o aviso sai da lista e do número, o foco vai para o seguinte, e o leitor de tela ouve até quando.
5. (outro aviso) **escolhe "Escolher data…"** → um calendário abre no lugar do menu, com o foco em amanhã, o primeiro dia que se pode escolher; o último é daqui a 30 dias. Esc volta ao menu, e o sino continua aberto.
6. **Com as setas, vai até um dia do mês seguinte e aperta Enter** → o aviso sai, e o leitor de tela ouve a data, às 9h.
7. **Abre "adiadas"** → cada uma diz quando volta.
8. **Espera o prazo com a tela aberta** → o aviso volta sozinho à lista e ao número.
9. **Dá um clique duplo numa opção do menu ou num dia** → só um aviso é adiado, e o seguinte não reage.
10. **Entra com um aviso que tinha marcado "Não avisar mais"** → ele está em "adiadas", com prazo de uma semana, ou de um dia se for um erro grave.
11. **Abre o sino sem nenhum aviso** → "Tudo em ordem", e o sino sem número.

## Expected result
Nada fica escondido para sempre, e adiar não muda nada para as outras pessoas.
