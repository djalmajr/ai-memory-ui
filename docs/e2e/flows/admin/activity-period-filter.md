---
id: activity-period-filter
name: Atividade — janela por período e estado vazio do seed
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; nenhum cliente com leituras/escritas registradas no período (o seed não gera atividade por cliente — a jornada cobre o estado vazio).
---

## User goal
Abrir a Atividade do servidor, entender a janela escolhida no seletor de
período e ver o estado da tabela para o seed (vazio), sem erro.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Atividade** na navegação (grupo Monitoramento) → a tela mostra o subtítulo “leituras e escritas por cliente”, as colunas Cliente/Leituras/Escritas/Total e o seletor **Período** com a janela atual.
2. (tabela) **observa o corpo da tabela** → com o seed, “Nenhum cliente com leituras ou escritas neste período.” aparece no lugar de linhas; nenhum bloco de erro.
3. (seletor) **troca o Período para “30 dias”** → o rótulo do filtro mostra a nova janela e a tabela recarrega sem erro (continua vazia para o seed).

## Expected result
A tela renderiza colunas e seletor de período; o seed produz o estado vazio nomeado (não um erro), e trocar a janela recarrega a consulta sem bloco de erro.