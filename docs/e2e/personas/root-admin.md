---
id: root-admin
name: Root (administração)
---

# Root (administração)

Usuária root (`tier root`) do engine real de E2E, com capability Admin e
UserManagement. Entra pela tela de login, gerencia contas em Usuários e
acompanha as telas de servidor (Atividade, Auditoria, Operações, Backups,
Configuração, Sessões por agente, Grafo, Workspaces) e as telas
administrativas do escopo (Mensagens, Pending writes, Operações do projeto).
É a persona das jornadas de administração.

## Lente

O que ela julga, a cada passo:

- **Sei o alcance antes de agir?** Projeto, servidor inteiro, o que muda e o que
  a prévia não muda estão escritos antes do botão.
- **O resultado é verificável?** Depois de executar, vê o que foi feito e onde
  conferir, não só "concluído".
- **O irreversível se distingue do resto?** Apagar e compactar pedem mais do que
  um clique distraído.
- **O erro ajuda a corrigir?** A mensagem traz a causa, e a causa original do
  servidor continua acessível.

Conhece os termos do servidor e prefere precisão a simplificação.

## Conta de teste

`e2e-root`, chave `root` das credenciais do seed.
