---
id: scope-page-slash
name: Menu de blocos com / no modo visual
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com a pré-condição de `POST /admin/write-page` (ver [`docs/engine.md`](../../../engine.md)).
  - Sessão root salva.
  - Um projeto próprio da rodada com a página `notes/blocos.md`, apagado no fim.
---

## User goal
No modo visual, digitar `/` no começo de um bloco abre a lista de blocos:
filtrar e escolher vira o bloco atual no escolhido, sem sobrar o `/` —
e o que foi escrito é gravado como o Markdown que o leitor e o motor já
entendem.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre o editor da página no Visual e vai ao fim** → editável, cursor
   no fim do texto.
2. **Enter e digita `/h2`** → a lista abre com "Heading 2" junto do cursor.
3. **Escolhe "Heading 2"** → o parágrafo vira um título 2 vazio.
4. **Digita "Seção" e Enter** → o título ganha o texto e um novo parágrafo
   vazio abre.
5. **Digita `/tab` e escolhe "Table"** → uma tabela de 3 por 3 entra no
   lugar do parágrafo, com o cursor na primeira célula.
6. **Clica em "Salvar"** → o motor guarda a página com `## Seção` e a
   tabela em Markdown, sem `/h2` nem `/tab`.

## Expected result
O Markdown gravado contém `## Seção` e a tabela (cabeçalho, separador e
linhas), sem os comandos digitados.

## Known limits
- A digitação real no ProseMirror fica nesta jornada; no unit, o catálogo,
  o filtro, a aplicação, o desfazer em um passo e o menu são exercitados
  no editor real (`editor-blocks.test.ts` e `editor-slash-menu.test.tsx`).
- A posição da lista ao lado do cursor é medida aqui, não no unit: o jsdom
  não calcula coordenada.
