---
id: scope-page-leave-unsaved
name: Sair do editor sem salvar pergunta antes
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com a pré-condição de `POST /admin/write-page` (ver [`docs/engine.md`](../../../engine.md)).
  - Sessão root salva.
  - Um projeto próprio da rodada com a página `notes/prazo.md`, apagado no fim.
---

## User goal
Não perder o texto que escreveu na página sem confirmar que quer descartá-lo.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre a página no editor e escreve um texto novo.**
2. **Clica em "Cancelar"** → a tela pergunta "Sair sem salvar?" e avisa que o texto ainda não foi salvo e será perdido.
3. **Clica em "Continuar editando"** → o editor continua com o texto e o endereço `?mode=edit`.
4. **Clica em "Cancelar" de novo e em "Sair sem salvar"** → o leitor mostra o texto salvo antes, e o texto novo não foi salvo.
5. **Repete a edição e aperta o Voltar do navegador** → a mesma pergunta aparece; continuar mantém o texto, e confirmar leva ao leitor.
6. **Aperta o Voltar de novo** → não volta ao editor: o histórico não cresceu com a saída confirmada.

## Expected result
Nenhum texto digitado se perde sem a pessoa confirmar. Quem abre a página e sai
sem digitar não é incomodado, e fechar ou recarregar a aba com texto não salvo
usa o aviso do próprio navegador.

## Known limits
- A pergunta só vale para texto que difere do que foi lido ou da última gravação
  aceita; digitar e desfazer até voltar ao original não pergunta.
- Durante uma gravação em curso a saída espera por ela (jornada
  `scope-page-save-over-read-version`); depois de uma recusa, sair de novo
  também pergunta.
