---
id: scope-page-save-over-read-version
name: Salvar só por cima da versão que o editor abriu
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com a pré-condição de `POST /admin/write-page` (ver [`docs/engine.md`](../../../engine.md)).
  - Sessão root salva.
  - Um projeto próprio da rodada com a página `notes/prazo.md`, apagado no fim.
---

## User goal
Editar uma página sem apagar o que outra pessoa, outra aba ou um salvamento anterior gravou.

## Steps (each step is a UI ACTION + the expected result)
1. **Abre a mesma página no editor em duas abas e escreve um texto em cada uma.**
2. (primeira aba) **clica em "Salvar"** → a tela passa para a página, com o texto.
3. (segunda aba) **clica em "Salvar"** → nada é salvo; o editor diz "Esta página mudou desde que você a abriu. Seu texto continua aqui." e mantém o texto.
4. (segunda aba) **clica em "Abrir a página atual em outra aba"** → a versão da primeira aba abre em outra aba, e o texto da segunda continua no editor.
5. **Clica em "Salvar" e vai a outra tela antes da resposta; depois usa o Voltar do navegador, escreve e salva** → o mesmo aviso; o que foi salvo ao sair continua no servidor.
6. **Cria uma página com o caminho de uma que já existe** → "Já existe uma página neste caminho. Nada foi salvo"; com outro caminho, a página é criada.

## Expected result
Uma gravação só acontece por cima da versão que o editor leu ou gravou. Nos outros casos nada
muda no servidor e o texto fica na tela.

## Known limits
- Não há botão para sobrescrever: a pessoa abre a versão atual em outra aba e junta os textos.
- No Voltar do passo 5, o editor pode abrir com o texto de antes do salvamento.
- Se a gravação é feita e a resposta se perde, o próximo "Salvar" também diz que a página mudou.
