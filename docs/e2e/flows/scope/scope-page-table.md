---
id: scope-page-table
name: Tabela criada e editada no modo visual
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com a pré-condição de `POST /admin/write-page` (ver [`docs/engine.md`](../../../engine.md)).
  - Sessão root salva.
  - Um projeto próprio da rodada com a página `notes/tabela.md`, apagado no fim.
---

## User goal
Criar e editar uma tabela no modo visual, sem ver Markdown, e gravar o
Markdown de tabela que o leitor e o motor já entendem — com alinhamento,
links e `|` das células preservados.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre o editor de uma página comum no Visual e clica em "Tabela"** → uma
   tabela de 3 colunas por 3 linhas, com cabeçalho, aparece e o cursor fica
   na primeira célula.
2. **Digita "Nome", Tab, "Cidade", Tab e "Lisboa"** → os textos entram nas
   células, andando pelas células com Tab.
3. **Clica em "Salvar"** → o motor guarda a página com a tabela em Markdown.
4. **Abre o editor de uma página com tabela** → abre no Visual, sem aviso.
5. **Clica na célula "A", escreve "Novo" no fim e clica no `+` da borda
   direita** → a tabela ganha uma coluna no fim.
6. **Clica em "Salvar"** → o motor guarda a célula nova e a coluna nova.

## Expected result
O Markdown gravado contém a tabela (cabeçalho, separador e linhas), com o
texto editado e a coluna acrescentada. Páginas com tabela abrem no modo
visual editável.

## Known limits
- A prova da digitação real no ProseMirror fica nesta jornada; no unit, os
  comandos e o teclado são exercitados no editor real (`editor-table.test.ts`).
- A posição das alças é do navegador: no unit, testa-se presença e ação, não
  coordenada.
