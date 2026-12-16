---
id: server-ops-checkpoints
name: Operações do servidor — checkpoints sob demanda e o que não está aqui
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva; o seed gravou páginas, gerando commits no wiki.
---

## User goal
Usar as operações globais do wiki — pedir os checkpoints e ler o que a tela
deixa claro que NÃO faz (lint/embed são por projeto; restore vive no leitor).

## Steps (each step is a UI ACTION + the expected result)
1. No console, abre **Operações** na navegação (grupo Administração) → os cartões Backup, Checkpoints, Commit, Reorg e Exportar OKF aparecem, e o bloco “O que NÃO está aqui” lembra que lint/embed/forget-sweep são por projeto.
2. (cartão Checkpoints) **clica em “Executar”** → a lista de checkpoints carrega com os commits do wiki (OID + mensagem), sem erro.
3. (cartão Checkpoints) **observa as linhas** → o commit da página semeadas (`write-page e2e-ws/e2e-proj: notes/e2e-seed.md`) está presente — o commit que o seed garante de forma síncrona; os commits de sessão chegam de forma assíncrona e não são pré-condição estável.

## Expected result
Pedir os checkpoints devolve os commits do wiki com OID e mensagem, incluindo
o commit da página semeadas do seed corrente; a tela deixa explícito que as
operações por projeto e o restore vivem em outras telas. Nenhuma operação
destrutiva é disparada.