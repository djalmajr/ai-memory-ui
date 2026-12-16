---
id: config-general-derived-tabs
name: Configuração — abas Geral e Índices derivados (somente leitura)
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva.
---

## User goal
Consultar a configuração efetiva do engine (identidade, armazenamento,
provedores) e os índices derivados, sabendo que a tela é somente leitura.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Configuração** na navegação (grupo Administração) → a aba “Geral” mostra Identidade (bind, DB, data dir), Armazenamento, Provedores e a nota “Somente leitura — o engine não expõe configuração efetiva e nunca serve os próprios segredos.”.
2. (abas) **clica na aba “Índices derivados”** → a tabela de triples derivadas aparece; para o seed sem embeddings, “Nenhum triple armazenado.” no lugar de linhas.
3. (abas) **volta para “Geral”** → os blocos de identidade/armazenamento voltam a aparecer.

## Expected result
As duas abas alternam o conteúdo sem erro; a tela não oferece edição (a
configuração muda no compose/env do servidor).