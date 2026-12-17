---
id: scope-sessions-purge-move
name: Mover e purgar sessões do escopo
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva.
  - O teste cria os projetos próprios (ex.: `e2e-wsess-<run>` e
    `e2e-wsess-dest-<run>`) dentro de `e2e-ws` pela API do root e duas sessões
    encerradas via hook (chave da usuária comum — a lista do escopo mostra as
    sessões do projeto independentemente da dona). As sessões usam o prefixo
    `/tmp/e2e-wscope-sess-*`: fora do filtro de purga do seed e dos testes de
    my-sessions, e nunca em `e2e-proj`/`e2e-other`.
---

## User goal
Gerenciar as sessões registradas no projeto: mover uma para outro projeto e
purgar a outra, pelas ações do painel de observações da tela de Sessões.

## Steps (each step is a UI ACTION + the expected result)
1. Abre **Sessões** do projeto de origem → as duas sessões listam (coluna Sessão trunca o id em 8 chars).
2. (lista) **clica na linha da sessão a mover** → o painel de observações abre (diálogo modal — Esc fecha e devolve o foco à linha) com as ações de root: "Purgar sessão" e "Mover sessão".
3. (painel) **preenche "Projeto destino" com o projeto de destino e clica em "Pré-visualizar"** → o painel mostra o resumo legível da prévia (`<origem> → <destino>: N observações, N handoffs, N versões de página`); o JSON do relatório fica no detalhe "Detalhes técnicos" (r3-F8).
4. (painel) **clica em "Mover"** → o diálogo "Mover sessão" ("Move esta sessão para e2e-ws/<destino>.") abre.
5. (diálogo) **confirma com "Mover"** → o diálogo fecha quando o engine responde; a linha da sessão movida sai da lista na hora (a lista recarrega sem recarregar a página), e a outra continua.
6. Abre **Sessões** do projeto de destino → a sessão movida está na lista.
7. (lista de origem) **clica na linha da sessão a purgar > "Purgar sessão"** → o diálogo "Apagar esta sessão e as observações" abre.
8. (diálogo) **confirma com "Purgar sessão"** → o painel fecha e a linha purgada sai da lista na hora; o estado vazio "Nenhuma sessão neste escopo." aparece.

## Expected result
Mover transfere a sessão ao projeto de destino (sai da lista de origem na hora,
entra na de destino) e purgar apaga a sessão e as observações (linha sai na
hora, painel fecha) — cada um com confirmação. O reflexo imediato na lista é o
que a correção do defeito 1 instalou (`SessionOps` recarrega a lista após
purgar/mover confirmado, como `my-sessions.tsx` já faz).

Observação: o diálogo de confirmação do apagar de página pede o caminho
digitado (o `ConfirmNameDialog` só habilita com o caminho exato) — a observação
antiga (defeito 3: o diálogo citava "Digite o caminho para confirmar." sem
campo de digitação) foi corrigida (fatia do card "apagar página pede o caminho
digitado").