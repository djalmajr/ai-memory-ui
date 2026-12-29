---
id: scope-page-visual-limited
name: Página que o modo visual não mantém abre na aba Markdown
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com a pré-condição de `POST /admin/write-page` (ver [`docs/engine.md`](../../../engine.md)).
  - Sessão root salva.
  - Um projeto próprio da rodada com a página `notes/limitada.md`, apagado no fim.
---

## User goal
Não perder conteúdo (imagem, comentário) ao editar uma
página no modo visual: quem edita na aba Markdown vê o aviso, e quem edita no
visual uma página com `[[links]]` mantém os links. A tabela e a lista de
tarefas, ao contrário, cabem no modo visual: ver
[`scope-page-table`](scope-page-table.md) e
[`scope-page-tasks`](scope-page-tasks.md).

## Steps (each step is a UI ACTION + the expected result)
1. **Abre o editor de uma página com imagem** → abre na aba
   Markdown, com o aviso de que o modo visual não mantém o conteúdo, e o
   painel visual só para leitura.
2. **Acrescenta um parágrafo na aba Markdown e clica em "Salvar"** → o motor
   guarda a imagem e o parágrafo novo.
3. **Abre o editor de uma página com `[[notes/outra.md]]`** → abre no Visual,
   sem aviso.
4. **Clica em "Título" no visual e salva** → o motor guarda o texto com
   `[[notes/outra.md]]`, sem escapar os colchetes.

## Expected result
Nenhum caminho pelo modo visual grava a versão reduzida da página. Páginas
comuns, com `[[links]]` inclusive, continuam no modo visual e mantêm os
links ao salvar.

## Known limits
- A prova da digitação real no ProseMirror fica nesta jornada; no unit, o
  painel visual é exercido pelos botões da barra.
- Imagem e HTML no TipTap continuam sem suporte: a página abre na
  aba Markdown e o visual mostra a versão incompleta, só para leitura.
