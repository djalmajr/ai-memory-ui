---
id: backups-checkpoints
name: Backups — checkpoints git do wiki e o aviso de restore
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o seed cria sessões via hook (commits no wiki) e grava páginas — cada seed acrescenta checkpoints (os commits antigos não são apagados).
---

## User goal
Ver os commits do wiki como checkpoints de backup e entender que o restore
não é uma rota HTTP — a tela só baixa o arquivo.

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Backups** na navegação (grupo Administração) → a tabela lista checkpoints (colunas OID/Mensagem/Data), incluindo o commit da sessão semeada do seed corrente (o prompt semeado aparece no resumo), e a nota “Checkpoints são commits git do wiki, não snapshots do banco.”.
2. (ações) **clica em “Restaurar”** → abre o diálogo “Não há rota de restore” explicando que o engine não expõe restore por HTTP e mostrando o comando `ai-memory restore`.
3. (diálogo) **fecha com “Entendi”** → o diálogo fecha e a lista de checkpoints continua na tela.

## Expected result
Os commits do wiki aparecem como checkpoints (os do seed corrente entre os
mais recentes); o diálogo de restore é informativo (não executa nada) e fecha
sem alterar a lista.