---
id: server-ops-actions
name: Operações do servidor — backup, commit, reorg dry-run e export OKF
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; as quatro operações globais do wiki (Backup, Commit, Reorg, Exportar OKF) escrevem no volume do engine descartável do harness (porta própria), o que é permitido só ali.
---

## User goal
Disparar as ações de escrita da tela **Operações** — gerar o backup do
servidor, pedir um commit do wiki, rodar o reorg em dry-run e exportar a
wiki de um projeto como bundle OKF — e ver o resultado de cada uma na tela.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Operações** na navegação (grupo Administração) → os cartões Backup, Checkpoints, Commit, Reorg, a Compactação e o cartão “Exportar OKF” aparecem, com o bloco “O que NÃO está aqui”.
2. (backup) No cartão **Backup**, clica em **Executar** → o navegador baixa o tarball (`backup.tar.gz`) e o cartão mostra “Arquivo salvo: backup.tar.gz”.
3. (commit) No cartão **Commit**, o botão **Executar** começa desabilitado (mensagem obrigatória); digita uma mensagem única na linha “mensagem do commit” → o botão habilita → **Executar** → o cartão mostra o resultado do commit ( OID quando cria commit; a razão quando não há o que commitar — a wiki do engine está sempre limpa após o seed, então o resultado determinístico é “nothing to commit”).
4. (reorg) No cartão **Reorg**, a caixa “Dry-run (não escreve)” começa marcada → **Executar** → o cartão mostra o resumo legível da prévia (“Dry-run: nenhuma escrita no engine.” + a contagem de sessões do plano) e o JSON do relatório no detalhe “Detalhes técnicos”, sem escrever no engine.
5. (export OKF) No cartão **Exportar OKF**, abre o seletor **Projeto** e escolhe o projeto semeado (`e2e-ws / e2e-proj`) → **Executar** → o navegador baixa o bundle (`okf-bundle.tar.gz`) e o cartão mostra o nome do arquivo.

## Expected result
Cada operação devolve um sinal observável na tela: o backup e o export
baixam arquivos com nome mostrado no cartão; o commit mostra o resultado
criado/razão; o reorg em dry-run mostra o resumo legível (JSON no detalhe) sem
escrever. Nenhuma opção de escrita real (reorg não dry-run) é disparada.