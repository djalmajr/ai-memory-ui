---
id: notifications-projects-are-different
name: Dizer que projetos de mesmo nome são diferentes e voltar atrás
persona: root-admin
entry: "/web/help"
preconditions:
  - Engine real no ar pelo harness, com a rota de projetos diferentes, e dois projetos que respondem pelo mesmo nome. Num engine sem a rota, a parte do engine real é pulada.
  - A recusa, o teclado, a troca de conta e as medidas do painel usam uma lista escrita pelo teste.
---

## User goal
Encerrar, para todos, um aviso que não é um problema, sem medo de errar.

## Steps (each step is a UI ACTION + the expected result)
1. (usuário comum) **Abre o sino** → o aviso do nome repetido está lá, sem "São projetos diferentes" e sem "Projetos diferentes (N)".
2. (administrador) **Abre o sino e clica em "São projetos diferentes"** → sem diálogo, o aviso dá lugar a uma linha com os projetos, "Vale para todos" e "Desfazer", que recebe o foco. O número do sino diminui e o leitor de tela ouve o resultado. Um clique duplo grava uma vez só.
3. **Recarrega a página e abre o sino** → nem o aviso nem a linha estão lá.
4. **Clica em "Projetos diferentes (N)"** → a lista abre no próprio painel, com os dois nomes, o workspace, quem decidiu e quando.
5. **Clica em "Desfazer" no par** → o par sai da lista, e o foco vai para o seguinte ou para "Voltar às notificações".
6. **Clica em "Voltar às notificações"** → o aviso voltou, com a ação, e o número do sino também.
7. (o servidor recusa) **Aperta Enter em "São projetos diferentes"** → uma frase diz o motivo, o aviso e o foco ficam no lugar, e apertar de novo funciona.
8. **Abre o painel em 1440, 390 e 320px, nos três idiomas** → a ação nova fica abaixo das outras e nenhum texto é cortado.
9. (três projetos; outro administrador marca dois deles com o painel aberto) **Clica em "São projetos diferentes" e em "Desfazer"** → o aviso volta, e o par do outro continua com o nome dele.
10. (outra conta entra em outra aba com a lista aberta) **Clica em "Desfazer"** → nada é gravado, e o painel volta aos avisos da conta nova; a lista só é oferecida se ela administra.

## Expected result
A decisão vale para todos até alguém desfazer, e quem não administra não a vê nem a muda.
