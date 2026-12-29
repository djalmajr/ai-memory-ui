---
id: scope-page-tasks
name: Lista de tarefas no modo visual
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com a pré-condição de `POST /admin/write-page` (ver [`docs/engine.md`](../../../engine.md)).
  - Sessão root salva.
  - Um projeto próprio da rodada com a página `notes/tarefas.md`, apagado no fim.
---

## User goal
No modo visual, digitar `/tarefa` cria uma tarefa sem colchetes; a
pessoa escreve duas, marca a primeira e salva, e o motor guarda
`- [x] comprar` e `- [ ] pagar` — a leitura mostra as duas caixas.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre o editor da página no Visual e clica no parágrafo** → editável,
   cursor no fim do texto (sem Control+End, que não anda no Firefox do Mac).
2. **Enter e digita `/tarefa`** → a lista abre com "Lista de tarefas".
3. **Escolhe "Lista de tarefas"** → uma tarefa desmarcada entra no lugar
   do parágrafo.
4. **Digita "comprar" e Enter** → a tarefa ganha o texto e outra tarefa
   desmarcada abre.
5. **Digita "pagar"** → a segunda tarefa ganha o texto.
6. **Clica na primeira caixa** → ela marca, sem sair do modo visual.
7. **Clica em "Salvar"** → o motor guarda a página com `- [x] comprar`
   e `- [ ] pagar`, nessa ordem, e o leitor mostra as duas caixas, a
   primeira marcada.

## Expected result
O Markdown gravado contém `- [x] comprar` antes de `- [ ] pagar`, e a
leitura da página mostra duas caixas de marcar, a primeira marcada.

## Known limits
- A digitação real no ProseMirror e o clique na caixa ficam nesta
  jornada; no unit, a criação pelos quatro caminhos, o marcar e
  desmarcar, o desfazer em um passo e o visual travado são exercitados
  no editor real (`editor-tasks.test.ts`, `editor-blocks.test.ts`,
  `editor-slash-menu.test.tsx` e `markdown-editor.test.tsx`).
- A aparência da caixa (token do tema) não é medida aqui.
