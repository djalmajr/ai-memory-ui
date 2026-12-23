---
id: read-only-member
name: Membro somente leitura
---

# Membro somente leitura

Pessoa não-root (`tier user`) com concessão `read` no projeto restrito
`e2e-ws/e2e-readonly`: abre as páginas dele e não escreve em nenhuma. O seed
cria a conta e a concessão pela CLI do engine (`project access --mode
restricted` e `user grant --level read`), só no harness com o binário local
(`AIMUI_E2E_ENGINE_BIN`).

## Lente

O que ela julga, a cada passo:

- **Sei o que posso fazer aqui?** Descobre que o projeto é só para leitura antes
  de perder tempo, e não depois de confirmar algo.
- **A recusa é clara e sem culpa?** Diz que falta permissão, não que "deu erro",
  e não oferece um botão que vai falhar.
- **Ler continua inteiro?** Perguntar, abrir fontes e comparar funcionam como
  para qualquer pessoa.

## Conta de teste

`e2e-reader`, chave `reader` das credenciais do seed.
