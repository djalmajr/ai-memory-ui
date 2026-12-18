---
id: audit-log-and-tabs
name: Auditoria — abas e trilha de auditoria recente
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o seed gravou a página `notes/e2e-seed.md`, o que gera eventos na trilha de auditoria.
---

## User goal
Percorrer as abas da Auditoria e encontrar na trilha o evento da página
semeada, sabendo que a inspeção de contaminação está limpa para o seed.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Auditoria** na navegação (grupo Monitoramento) → a aba padrão “Contaminação” mostra o filtro de escopo e, para o seed, “Nenhuma sessão suspeita neste escopo.”.
2. (abas) **clica na aba “Trilha de auditoria recente”** → a tabela de eventos lista as operações recentes (colunas Data/OP/Workspace/Projeto/Página/Autor); a trilha mostra os 50 eventos mais recentes.
3. (trilha) **busca na trilha** → a busca filtra antes de render: um termo de um evento listado mantém a linha; um termo inexistente (`zzz-nao-existe`) mostra o vazio filtrado “Nenhum resultado para o filtro.” (o vazio nomeado “Nenhum evento na trilha.” é o de lista sem eventos, não o de filtro); limpar a busca devolve a lista. O teste deriva o termo do evento mais recente listado em vez de fixar uma página histórica (que sairia da janela de 50 após mutações de rodadas anteriores).

## Expected result
As abas alternam conteúdo; a trilha recente lista os eventos mais recentes e a
busca discrimina (termo listado mantém a linha, termo inexistente esvazia, limpar
restaura), e a aba de contaminação informa ausência de achados.