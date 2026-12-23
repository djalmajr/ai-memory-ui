---
id: admin-overview-tabs
name: Visão geral do administrador, uma aba por bloco
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva.
---

## User goal
Ver a saúde do servidor e chegar aos projetos com propostas esperando revisão, sem misturar os números com as tabelas.

## Steps (each step is a UI ACTION + the expected result)
1. Abre o console → a aba “Resumo” mostra backup, páginas, observações, provedores e disco.
2. (abas) **clica em “Requer atenção”** → aparece só a tabela de projetos com propostas pendentes; o número na aba é a quantidade de projetos. Sem propostas, “Nenhuma proposta pendente.”.
3. (tabela) **clica em “Revisar”** e depois **volta** → a mesma aba continua aberta (`?tab=attention`).
4. (abas) **clica em “Atividade por cliente”** → aparecem as leituras e escritas dos últimos 7 dias.

## Expected result
Cada bloco aparece sozinho na sua aba, e o endereço guarda a aba aberta.
