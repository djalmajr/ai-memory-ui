---
id: backups-download
name: Backups — baixar o backup do servidor pela tela
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; a lista de checkpoints carrega do engine (os commits acumulam entre seeds; a jornada não fixa uma linha específica — o commit da página semeadas é afirmado por `backups-checkpoints`).
---

## User goal
Baixar o backup sob demanda pela tela **Backups** e conferir que o arquivo
chegou (nome e conteúdo gzip), com o aviso de que o arquivo foi salvo na tela.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Backups** na navegação (grupo Administração) → a tabela lista os checkpoints do wiki (colunas OID/Mensagem/Data) e as ações “Como restaurar” e “Baixar backup”. (O commit da página semeadas é afirmado pela jornada `backups-checkpoints`; os commits acumulam entre seeds e a grade pagina, então esta jornada não fixa uma linha específica.)
2. (download) Clica em **Baixar backup** → o botão mostra “Baixando…” durante a requisição; o navegador baixa o tarball `backup.tar.gz` (conteúdo gzip: os primeiros bytes do arquivo salvo são a assinatura gzip).
3. (resultado) Ao fim, a tela mostra “Arquivo salvo: backup.tar.gz” e a lista de checkpoints continua na tela.

## Expected result
O download termina com o arquivo `backup.tar.gz` no disco do browser (não
vazio, assinatura gzip) e a tela confirma com “Arquivo salvo: <arquivo>”.
O backup é gerado no engine descartável do harness (porta própria); nenhum
estado semeadado é alterado.