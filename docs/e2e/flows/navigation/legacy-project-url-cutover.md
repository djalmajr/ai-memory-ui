---
id: legacy-project-url-cutover
name: URLs antigas /projects caem para as telas novas
persona: common-user
entry: "/web/projects"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão de usuária comum salva; o workspace `e2e-ws` e o projeto `e2e-proj` existem.
  - Esta jornada é sobre o link direto: a entrada e os passos usam as URLs antigas de bookmark.
---

## User goal
Abrir um bookmark antigo `/projects/…` e cair na tela equivalente nova, sem
not-found e sem URL morta.

## Steps (each step is a UI ACTION + the expected result)
1. (link direto) **abre `/web/projects`** → o redirect leva à lista de **Workspaces** (a equivalência nova de `/projects` sem segmentos).
2. (link direto) **abre `/web/projects/e2e-ws`** → o redirect leva ao **detalhe do workspace** `e2e-ws`.
3. (link direto) **abre `/web/projects/e2e-ws/e2e-proj`** → o redirect leva à **Wiki do escopo** (`/s/e2e-ws/e2e-proj`), com a faixa de breadcrumb do escopo.

## Expected result
Cada forma antiga de `/projects/…` redireciona para a tela nova equivalente
(lista, detalhe do workspace, wiki do escopo); nenhuma cai no not-found.