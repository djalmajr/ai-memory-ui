---
id: assistant-mention-projects-and-pages
name: Mencionar projetos e páginas na pergunta
persona: common-user
entry: "/web/s/e2e-ws/e2e-proj"
preconditions:
  - Engine com o assistente ligado e `"mentions": true` em `GET /api/v1/assistant/status`. Sem esse campo, nem o botão nem o menu aparecem.
  - Pelo menos dois projetos visíveis para a pessoa, com páginas.
  - Na suíte (`e2e-fixtures/assistant-dock.e2e.ts`), projetos e páginas são os de exemplo e a resposta é simulada; o corpo do pedido é conferido.
---

## User goal
Dizer de quais projetos e páginas a pergunta trata, sem sair da tela atual nem
escrever o caminho deles.

## Steps (each step is a UI ACTION + the expected result)
1. (campo do assistente) **digita "@"** → abre um menu acima do campo, com projetos e páginas recentes em dois grupos.
2. **Digita parte do nome** → a lista passa a ser a da busca; sem resultado ou com falha, uma linha diz isso.
3. **Escolhe com as setas e Enter ou Tab** → "@nome" entra no texto, o menu fecha e nada é enviado.
4. **Clica no botão "@"** ao lado do microfone → o caractere entra no cursor e o menu abre; tocar numa opção também escolhe.
5. **Digita "@" e aperta Esc** → só o menu fecha; o painel, a folha do celular e um ditado em curso continuam.
6. **Escreve um e-mail (`ana@exemplo`)** → nenhum menu abre.
7. **Apaga parte de um "@nome" já escolhido** → ele deixa de ser menção.
8. **Tenta a 11ª menção** → um aviso diz o limite, e o texto digitado fica.
9. **Envia** → na pergunta enviada, cada menção é um link para o projeto ou a página.
10. **Edita ou refaz a pergunta, e troca de versão** → as menções de cada versão continuam nela.

## Expected result
A pergunta leva ao engine só o que está escrito como menção no texto. O projeto
da tela continua sendo o "aqui" da conversa.
