---
id: scope-ops-actions
name: Ações de escrita da tela de Operações do escopo (embed, sweep, auto-improve)
persona: root-admin
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness (`scripts/e2e-engine.sh up` + `seed`), com seed fresco.
  - Sessão root salva.
  - O teste cria o projeto próprio (ex.: `e2e-wops-<run>`) dentro de `e2e-ws`
    pela API do root e uma sessão encerrada via hook (para alimentar o
    seletor do auto-improve).
  - O harness NÃO tem embedder nem provedor de modelo (medido:
    `POST /admin/embed` e `POST /admin/auto-improve` devolvem 503
    "embedder not configured on server" / "LLM provider not configured on
    server"; o container não tem `config.toml` com provedor). A jornada afirme
    o que a tela mostra nesses estados.
---

## User goal
Executar as operações de escrita do projeto pela tela de Operações do escopo e
ver o resultado de cada uma — inclusive o erro tratado quando o engine não tem
embedder/provedor de modelo.

## Steps (each step is a UI ACTION + the expected result)
1. Abre **Operações** do projeto de teste → o cartão "Escopo resolvido" mostra `e2e-ws/<projeto>`; os cartões Lint, Gerar embeddings, Varredura de esquecimento e Melhoria automática listam.
2. (cartão Gerar embeddings) **clica em "Executar" (dry-run ligado por padrão)** → a tela mostra o erro tratado do engine: o alerta "O servidor recusou a operação." com o texto original ("embedder not configured on server") no detalhe "Mensagem original do servidor" (alerta, sem quebra).
3. (cartão Varredura de esquecimento) **clica em "Executar" (dry-run ligado por padrão)** → o relatório aparece: candidatos avaliados, evicted/expired/hard_deleted e `dry_run=true`.
4. (cartão Melhoria automática) **abre o seletor "sessão" e escolhe a sessão do teste** (rótulo `<id8> · claude-code · <data>`) → o botão "Executar" habilita; o gatilho do seletor anuncia o rótulo e o valor escolhidos no nome acessível ("sessão <valor>"); a frase de dica do seletor ("Escolha uma sessão…") aparece uma vez só — na opção do seletor (r3-F10).
5. (cartão Melhoria automática) **clica em "Executar"** → a tela mostra o erro tratado do engine: o alerta "O servidor recusou a operação." com o texto original ("LLM provider not configured on server") no detalhe "Mensagem original do servidor" (alerta, sem quebra).
6. (tela) **observa os alertas** → exatamente dois (embed e auto-improve); o sweep terminou sem erro.

## Expected result
Sweep dry-run informa os candidatos avaliados sem escrever; embed e
melhoria automática — que dependem de embedder/provedor de modelo, ausentes no
harness — mostram a recusa do engine como alerta tratado (mensagem do
catálogo + texto original no detalhe), sem estado quebrado na tela. O lint
dry-run sem LLM já tem jornada própria (`scope-ops-dry-run-lint` em
`scope.e2e.ts`).