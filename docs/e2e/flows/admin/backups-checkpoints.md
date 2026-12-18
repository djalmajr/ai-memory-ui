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
1. No console, abre **Backups** na navegação (grupo Administração) → a tabela lista checkpoints (colunas OID/Mensagem/Data), incluindo o commit da página semeadas (`write-page e2e-ws/e2e-proj: notes/e2e-seed.md`) — o commit que o seed garante de forma síncrona; os commits de sessão chegam de forma assíncrona (efeito do encerramento) e não são pré-condição estável — e a nota “Checkpoints são commits git do wiki, não snapshots do banco.”.
2. (ações) **clica em “Como restaurar”** → abre o diálogo “Restore do servidor e do wiki” explicando que o restore do servidor inteiro é pela CLI (`ai-memory restore` com o tarball no servidor) e que devolver uma página a um checkpoint do wiki é no Restaurar do leitor da página.
3. (diálogo) **fecha com “Entendi”** → o diálogo fecha e a lista de checkpoints continua na tela.

## Expected result
Os commits do wiki aparecem como checkpoints (o commit da página semeadas do
seed corrente entre os mais recentes); o diálogo de restore é informativo (não
executa nada) e fecha sem alterar a lista.