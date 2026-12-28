---
id: assistant-confirm-page-proposals
name: Decidir sobre as mudanças de página que o assistente propõe
persona: common-user
entry: "/web/"
preconditions:
  - Engine real no ar pelo harness com o binário local (`AIMUI_E2E_ENGINE_BIN=<ai-memory> scripts/e2e-engine.sh up` + `seed`), com o assistente e o ditado ligados.
  - Na suíte, o modelo é o stub do harness e responde pelo texto da pergunta. Com um modelo real, o texto varia; os estados e os dados abaixo não.
  - Projeto próprio da rodada, aberto (qualquer conta escreve), com `decisions/prazo-de-entrega.md` ("O prazo é de 5 dias.").
  - O teste relê cada página no engine com a conta root, antes e depois.
files: ["src/components/assistant-dock.tsx", "src/components/assistant-panel.tsx", "src/lib/assistant-thread.ts", "src/components/assistant-proposal.tsx"]
surfaces:
  - screen:/
---

## User goal
Pedir mudanças na memória em linguagem comum e decidir, uma a uma, o que
realmente entra.

## Steps (each step is a UI ACTION + the expected result)
1. No projeto, **pede "Anote que o fornecedor novo é a Papelmar."** → acima do campo de pergunta surge o cartão "Criar página" com o caminho, o motivo e "Prévia"; a página ainda não existe.
2. (cartão) **abre "Prévia" e clica em "Confirmar"** → o cartão sai, e a conversa guarda "Criar página · <caminho> · feito"; a página existe no engine, aparece na lista ao lado e o caminho dessa linha leva até ela.
3. Com a página do prazo aberta, **pede "Acrescente que feriado soma um dia ao prazo."** e **confirma** → a página ao lado mostra a frase nova sem recarregar e mantém "O prazo é de 5 dias.".
4. **Pede "Apague a decisão do prazo de entrega."** → o cartão "Apagar página" pede o caminho digitado; "Apagar" só habilita com o caminho exato, e Enter com o texto incompleto não apaga.
5. (cartão) **digita o caminho completo e clica em "Apagar"** → "feito"; a página sai da lista e do engine.
6. Noutro pedido, **clica em "Cancelar"** → o cartão sai, e a conversa guarda "cancelada"; a página fica idêntica e a resposta seguinte sabe disso.
7. **Pede um acréscimo e, antes de confirmar, outra pessoa muda a página** → ao confirmar, o cartão diz "a página mudou desde a proposta"; o texto da outra pessoa fica intacto.
8. (cartão) **clica em "Pedir de novo ao assistente" e confirma o cartão novo** → a página fica com o texto da outra pessoa e o acréscimo.

## Expected result
Nada é gravado antes de "Confirmar" nem depois de "Cancelar"; confirmar grava
exatamente o que o cartão mostrou; e ninguém sobrescreve a mudança de outra
pessoa sem saber.
