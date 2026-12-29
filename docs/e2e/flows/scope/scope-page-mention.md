---
id: scope-page-mention
name: Menção a página com @ no modo visual
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com a pré-condição de `POST /admin/write-page` (ver [`docs/engine.md`](../../../engine.md)).
  - Sessão root salva.
  - Um projeto próprio da rodada com as páginas `notes/origem.md` e `notes/precos.md`, apagado no fim.
---

## User goal
No modo visual, digitar `@` busca páginas e escolher uma grava um
`[[link]]` com o título dela — o mesmo link que o leitor da tela e o
motor já entendem.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre o editor da página de origem** → abre no Visual, editável.
2. **Clica no fim do texto e digita ` @pre`** → a lista de páginas abre
   com "Preços do mês".
3. **Escolhe a opção** → o link entra no texto, com um espaço depois.
4. **Clica em "Salvar"** → o motor guarda a página com
   `[[notes/precos.md|Preços do mês]]`.
5. **Olha o leitor** → o link "Preços do mês" aparece clicável.

## Expected result
O Markdown gravado contém `[[notes/precos.md|Preços do mês]]`, e o
leitor mostra o link para a página escolhida.

## Known limits
- A digitação real no ProseMirror fica nesta jornada; no unit, o nó, o
  adaptador e o menu são exercitados no editor real (`editor-mention.test.ts`
  e `editor-mention-menu.test.tsx`).
- A posição da lista ao lado do cursor é do navegador: no unit, testa-se
  abertura, escolha e cancelamento, não coordenada.
