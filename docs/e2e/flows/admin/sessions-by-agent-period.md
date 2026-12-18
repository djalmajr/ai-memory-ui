---
id: sessions-by-agent-period
name: Sessões por agente — contagem de todos os donos e troca de período
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva. O seed cria sessões `claude-code` com a chave da usuária comum (outro dono que não o root).
---

## User goal
Abrir as Sessões por agente, entender que não há total de todo o servidor e
trocar a janela de período sem erro.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Sessões por agente** na navegação (grupo Monitoramento) → a tela mostra o subtítulo “Contagem de sessões por agente. Não há total de todo o servidor.” e o seletor **Período**.
2. (tabela) **observa o corpo** → a linha `claude-code` conta as sessões da usuária comum (a visão de admin soma todos os donos); nenhum bloco de erro.
3. (seletor) **troca o Período para “30 dias”** → a consulta recarrega com a nova janela; a linha `claude-code` continua, sem o vazio e sem erro.

## Expected result
A tela agrega sessões por agente somando os projetos e contando as sessões de
todos os donos, sem inventar um total server-wide; trocar a janela recarrega
sem erro.