---
id: graph-cross-project-edges
name: Grafo — aresta entre projetos e filtro de ligações
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o seed cria uma ligação entre projetos (`e2e-proj/notes/e2e-link.md` → `e2e-other/notes/e2e-link-target.md`).
---

## User goal
Ver o mapa de projetos com a ligação semeada, listar a aresta e filtrar a
lista para provar que o filtro discrimina.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Grafo** na navegação (grupo Monitoramento) → o mapa de projetos renderiza com o par de projetos ligados (aba padrão “Mapa de projetos”).
2. (abas) **clica na aba “Ligações”** → a tabela lista a aresta semeada: origem `e2e-ws/e2e-proj/notes/e2e-link.md`, destino `e2e-ws/e2e-other/notes/e2e-link-target.md`.
3. (filtro) **digita um texto inexistente em “Filtrar ligações…”** → “Nenhuma ligação corresponde ao filtro.” no lugar da linha.

## Expected result
A aresta entre projetos aparece no mapa e na lista de ligações; o filtro
reduz a lista a vazio com a mensagem nomeada quando nada corresponde.