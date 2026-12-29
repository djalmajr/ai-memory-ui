---
id: scope-page-format
name: Formatação da seleção no modo visual
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com a pré-condição de `POST /admin/write-page` (ver [`docs/engine.md`](../../../engine.md)).
  - Sessão root salva.
  - Um projeto próprio da rodada com a página `notes/format.md`, apagado no fim.
---

## User goal
Selecionar um trecho no modo visual, ver a barra de formatação junto dele,
ligar negrito e link, e gravar o Markdown que o leitor mostra — sem ver a
fonte.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre o editor de `notes/format.md` no Visual** → abre no Visual, sem
   aviso.
2. **Seleciona "Os preços" só com o teclado** → a barra de formatação
   aparece junto da seleção, dentro do painel visível.
3. **Clica em "Negrito" na barra** → o botão mostra ligado e a seleção
   continua, para outro formato.
4. **Clica em "Link", digita `exemplo.com` e aperta Enter** → a barra volta
   e o link aparece ligado.
5. **Clica em "Salvar"** → o motor guarda a página com o Markdown formatado.
6. **Conferir o leitor** → o texto aparece com o link clicável.

## Expected result
O Markdown gravado no motor contém `preços` em negrito e com o link
`https://exemplo.com` (o endereço sem protocolo completado). O leitor mostra
o texto com o link clicável.

## Known limits
- A posição real da barra (acima/abaixo, centrada, dentro do painel) é do
  navegador: no unit, a conta é testada numa função pura
  (`computeSelectionBarPosition` em `editor-format.ts`).
- A seleção com o teclado usa setas com Shift; a prova de que a barra não
  aparece em bloco de código, várias células, wikilink sozinho, travado ou
  na aba Markdown é unit (`editor-selection-bar.test.tsx`).
