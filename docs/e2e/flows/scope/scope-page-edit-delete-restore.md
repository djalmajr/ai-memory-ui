---
id: scope-page-edit-delete-restore
name: Editar, apagar e restaurar uma página do escopo
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva.
  - O teste cria o projeto próprio (ex.: `e2e-wpage-<run>`) dentro de `e2e-ws`
    pela API do root (`POST /admin/write-page`) com a página
    `notes/wpage-<run>.md` ("# Titulo v1" / "Conteudo v1."). Nunca usa
    `e2e-proj`/`e2e-other` (o estado semeado pertence às jornadas de leitura).
  - O cleanup (`finally`) apaga o projeto com `POST /admin/purge-project`; os
    commits de wiki do projeto ficam no histórico git (o purge não reescreve
    história — limitação do engine).
---

## User goal
Editar uma página do wiki do escopo, apagá-la e trazê-la de volta pelo 404 do
leitor (restaurando do checkpoint git), vendo a lista e o leitor refletirem
cada estado sem recarregar a página.

## Steps (each step is a UI ACTION + the expected result)
1. No projeto de teste, abre a **Wiki** → a lista mostra `notes/wpage-<run>.md`.
2. (lista) **clica no caminho da página** → o leitor abre com "Titulo v1" e "Conteudo v1.".
3. (leitor) **clica em Editar** (lápis) → o editor abre em `?mode=edit`.
4. (editor) **troca para a aba Markdown (código-fonte) e substitui o corpo** por "# Titulo v2 / Conteudo v2 editado." → o código reflete o novo texto.
5. (editor) **clica em Salvar** → a tela volta ao leitor com "Conteudo v2 editado." e sem "Conteudo v1.".
6. (leitor) **clica em Editar > Ações (…) > "Apagar página"** → o diálogo de confirmação abre com "Apagar" desabilitado; **digita o caminho da página** no campo "Digite <caminho> para confirmar" → "Apagar" habilita; **confirma com "Apagar"**.
7. (lista) **a tela navega de volta à Wiki** → a página saiu da lista e o estado vazio "Este projeto ainda não tem páginas." aparece (a escrita invalidou a consulta da lista — sem esperar o `staleTime` de 15 s).
8. **abre a URL da página apagada** (`/s/<ws>/<proj>/pages/<caminho>`) → o leitor mostra o estado de erro ("Não foi possível carregar") e, como o wiki tem histórico do caminho, a oferta **"Restaurar página do histórico"**.
9. (erro do leitor) **clica em "Restaurar página do histórico"** → o mesmo RestoreDialog do leitor lista os checkpoints do wiki; a linha do write-page original (resumo `write-page e2e-ws/<projeto>: <caminho>`, a mais antiga) mostra o botão Restaurar.
10. (diálogo) **clica em Restaurar na linha e confirma** → o diálogo fecha, o leitor recarrega e mostra "Conteudo v1." (o conteúdo de antes); a página volta à lista ao navegar para a Wiki (a escrita invalidou a consulta).

## Expected result
A edição grava a v2; o apagar remove a página da lista na hora (invalidação
pelo `QueryClient`); a URL da página apagada abre o leitor em erro com a
oferta de restauração quando o engine tem histórico do caminho (sem histórico,
o estado de erro fica como está); restaurar devolve a página à lista e ao
leitor com o conteúdo de antes — tudo sem recarregar a página.