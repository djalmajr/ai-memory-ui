---
id: scope-page-move-blocks
name: Mover blocos no modo visual
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com a pré-condição de `POST /admin/write-page` (ver [`docs/engine.md`](../../../engine.md)).
  - Sessão root salva.
  - Um projeto próprio da rodada com a página `notes/blocos-mover.md`, apagado no fim.
---

## User goal
Mudar um bloco de lugar no modo visual — pelo menu da alça e pelo teclado —
sem perder texto, e gravar o Markdown com os blocos na ordem nova.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre o editor de `notes/blocos-mover.md` no Visual** → abre no Visual, sem
   aviso.
2. **Clica no parágrafo** → o cursor vai ao parágrafo e a alça de mover
   aparece à esquerda dele.
3. **Abre o menu da alça e escolhe "Mover bloco para cima"** → o parágrafo
   passa para antes da tabela.
4. **Clica no título e aperta Mod+Shift+Seta para baixo** → o título passa
   para depois do parágrafo.
5. **Clica em "Salvar"** → o motor guarda a página.
6. **Conferir o Markdown no motor** → o parágrafo vem antes do título e o
   título antes da tabela, com o mesmo texto.

## Expected result
O Markdown gravado no motor tem a ordem `Parágrafo`, `# Título`, tabela — os
três blocos intactos, só reordenados.

## Known limits
- O arrasto pela alça (ponteiro) e a posição real da alça são provados só no
  navegador; no unit, o drop usa eventos reais do ProseMirror com
  `posAtCoords` simulado (`editor-block-handle.test.tsx`).
- A tecla Mod é Cmd no Mac e Ctrl no Linux: a jornada dispara o evento com as
  duas modificadoras para valer nos dois.
- Listas do mesmo tipo lado a lado não são produzidas: o parser as reabre
  fundidas, e a troca que criaria a vizinhança é recusada (unit
  `editor-move.test.ts`).
