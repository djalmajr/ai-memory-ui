---
id: sessions-by-agent-period
name: Sessões por agente — contagem por projeto e estado vazio do seed
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva. O agregado server-wide depende do engine; para o seed a tabela pode estar vazia no período.
---

## User goal
Abrir as Sessões por agente, entender que não há total de todo o servidor e
trocar a janela de período sem erro.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Sessões por agente** na navegação (grupo Monitoramento) → a tela mostra o subtítulo “Contagem de sessões por agente. Não há total de todo o servidor.” e o seletor **Período**.
2. (tabela) **observa o corpo** → linhas por agente/projeto quando há dados, ou “Nenhum agente com sessões neste período.” para o seed; nenhum bloco de erro.
3. (seletor) **troca o Período para “30 dias”** → a consulta recarrega com a nova janela, sem erro.

## Expected result
A tela agrega sessões por agente somando os projetos, sem inventar um total
server-wide; trocar a janela recarrega sem erro (vazio no seed é aceitável).