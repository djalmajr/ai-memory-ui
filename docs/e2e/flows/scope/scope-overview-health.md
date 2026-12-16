---
id: scope-overview-health
name: Visão geral do escopo — briefing e saúde da memória
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o projeto `e2e-proj` tem páginas, sessões e observações semeadas.
---

## User goal
Abrir a visão geral do projeto e ver o cartão de briefing e a saúde da
memória, e seguir para a Wiki pela navegação do escopo.

## Steps (each step is a UI ACTION + the expected result)
1. Abre a rota `/s/e2e-ws/e2e-proj/overview` diretamente — root-admin não tem o item “Visão geral” na navegação do escopo (o item `nav_overview` só aparece para não-admins, `src/components/shell.tsx:169-177`) → a tela renderiza o cartão de briefing do projeto: o teste afirma a presença do bloco de briefing (`data-testid="briefing"`, que exibe as contagens de páginas/sessões/observações e a atividade de 7/30 dias); o teste não fixa valores de contagem.
2. (seções) a tela mostra a seção **“Saúde da memória”** com os rótulos condicionais → o teste afirma os rótulos “Duplicadas” e “Órfãs (sem links)” visíveis, sem erro.
3. (navegação) **clica em “Wiki” na navegação do escopo** → a lista de páginas do projeto abre (“Páginas atuais deste projeto.”).

## Expected result
A visão geral do escopo (aberta pela rota, para root-admin) combina o cartão
de briefing e a saúde da memória do projeto semeado; a navegação do escopo
leva à Wiki.