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
Não perder conteúdo (tabela, imagem, lista de tarefas) ao editar uma página
no modo visual: quem edita na aba Markdown vê o aviso, e quem edita no visual
uma página com `[[links]]` mantém os links.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre o editor de uma página com tabela** → abre na aba Markdown, com o
   aviso de que o modo visual não mantém o conteúdo, e o painel visual só
   para leitura.
2. **Muda uma célula na aba Markdown e clica em "Salvar"** → o motor guarda
   a tabela, com a célula nova.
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
- Tabela, imagem e tarefas no TipTap continuam sem suporte: a página abre na
  aba Markdown e o visual mostra a versão incompleta, só para leitura.
