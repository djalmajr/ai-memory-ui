---
id: workspace-danger-zone
name: Workspaces — zona de risco: renomear, mover projeto, purgar e apagar
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o teste cria os próprios workspaces pela API do engine (`POST /admin/write-page` cria workspace+projeto) com nomes únicos por rodada — nunca toca no workspace semeado `e2e-ws`.
---

## User goal
Executar as ações de escrita da zona de risco e das linhas de projeto num
workspace que o próprio teste cria: renomear o workspace, mover um projeto
para outro workspace, purgar o projeto e apagar o workspace — cada uma com a
confirmação que a tela pede.

## Steps (each step is a UI ACTION + the expected result)
1. Abre o detalhe do workspace de origem (criado pela API com um projeto) → a aba “Projetos” lista o projeto do teste.
2. (renomear) Abre a aba “Zona de risco”, no cartão “Renomear workspace” digita o novo nome em “Novo nome” → **Confirmar** → o diálogo “Esta ação não pode ser desfeita.” pede **Confirmar** → a página navega para o workspace renomeado (o novo nome no cabeçalho/trilha).
3. (mover projeto) Na aba “Projetos”, na linha do projeto do teste, clica em **Mover** → o painel mostra o projeto e o seletor “Workspace destino” → escolhe o workspace de destino (criado pela API) → **Confirmar** → o diálogo irreversível pede **Confirmar** → o painel fecha e a grade do workspace de origem deixa de listar o projeto, sem recarregar a página.
4. (purgar) Abre o workspace de destino → a grade lista o projeto semeado dele e o projeto movido → na linha do projeto movido clica em **Purgar** → o diálogo “Purgar <projeto>” (“Esta ação não pode ser desfeita.”) pede **Confirmar** → o diálogo fecha e o projeto some da grade, sem recarregar a página.
5. (apagar) No workspace de destino (ainda com o projeto semeado dele), abre a “Zona de risco”, no cartão “Apagar workspace” (o cartão avisa “Esta ação não pode ser desfeita.” antes de qualquer clique) marca “Forçar (não vazio / ativo)” → **Confirmar** → o diálogo irreversível pede para **digitar o nome do workspace** (o botão “Apagar workspace” só habilita com o nome exato) → a página navega para a lista de workspaces, onde o workspace apagado já não aparece (a busca por ele mostra “Nenhum resultado para o filtro.”).

## Expected result
Renomear navega para o novo nome; mover tira o projeto da grade de origem
sem recarregar; purgar esvazia o projeto da grade de destino; apagar (com
força, workspace não vazio) exige digitar o nome exato e leva de volta à lista
sem o workspace. Os workspaces do teste são apagados ao final; o workspace
semeado `e2e-ws` e seus projetos não são tocados.