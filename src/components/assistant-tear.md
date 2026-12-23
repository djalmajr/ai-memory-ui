# Tear do assistente

Dois testes procuram defeitos de ordem e de tempo no assistente.

| Teste | O que é real | O que é simulado |
|---|---|---|
| `src/lib/assistant-thread.tear.ts` | o módulo da conversa, a leitura do stream, a conferência de sessão e a chamada que executa a proposta | a rede (`fetch`), que obedece ao cancelamento |
| `src/components/assistant.tear.tsx` | o app no Chromium: roteador, cache, `Shell`, painel, cartões, ditado, `fetch` | o engine (serviço do Tear) e o microfone |

## O que cada um afirma

| Invariante | Conversa | Painel |
|---|---|---|
| Uma proposta roda no máximo uma vez, e nunca depois de descartada ou de a conversa ser apagada. Repetir só depois de queda de rede ou erro 500. | `proposal-runs-once` | `panel-proposal-runs-once` |
| Texto, etapas, fontes e cartões são da pergunta acima deles, e nada é de outra pessoa. O que chega num turno aberto aparece. | `answer-under-its-question` | `panel-answer-under-its-question` |
| Sem pedido em curso, a pessoa pode perguntar de novo. | `can-ask-again` | `panel-can-ask-again` |

Cada evento do engine leva uma marca `t<turno>.<número>`. O teste compara a marca
que está na tela com a pergunta que aquele pedido levou; não recalcula o que a
conversa deveria conter.

## Rodar

```sh
npm run test:tear:short   # todos os Tear, 20 rodadas
npm run test:tear         # busca longa, 200 rodadas

# só a conversa (sem browser)
npx tear test src/lib/assistant-thread.tear.ts --conditions browser --runs 200
# só o painel
TEAR_NO_BUILD_CACHE=1 NODE_ENV=development VITE_FIXTURES=1 \
  npx tear test src/components/assistant.tear.tsx --runs 200 --schedule pct
```

Mantenha `--conditions browser` na conversa. Sem ele o teste também passa, mas com
o Solid de servidor, em que a escrita de um sinal não espera o fim do tick como no
app.

O relatório lista `actions/<nome>` com a parcela das rodadas que chegou a cada
ação. Ao mudar pesos ou ações, confira essa lista antes de confiar num PASS.

## Defeitos plantados

Prova de que os testes falham quando devem. Plante o defeito numa cópia
(`soho mutation-copy`), nunca na árvore. Um token só repete a falha com o defeito
plantado, e deixa de valer se `choices` mudar.

Conversa, em `src/lib/assistant-thread.ts`:

- `confirmSession` sem olhar se a conversa foi apagada
  (`checkSession(() => asked >= 0)`): `proposal-runs-once`,
  `tpbt1_VFBCVAEBAxkeFdZKI4UHAAABAAAAAAADBQAAAAAAAwYAAAAAAAkNAAAAAAAEBwAAAAAAAgYAAAAAAAEDAAAAALVa1So`
- `endTurn` sem `generation += 1`: `answer-under-its-question`,
  `tpbt1_VFBCVAEBkh-z2byubc0HAAABAAAAAAABBQAAAAAAAQMAAAAAAAAHAAAAAAADCAAAAAAAAwkAAAAAAAMQAAAAAN4Xh10`
- `checkIdentityAndSend` sem soltar `turnActive` quando a conferência falha:
  `can-ask-again`, `tpbt1_VFBCVAEBAxkeFdZKI4UDAAABAAAAAAAEBQAAAAAAAAEAAAAAs-W_TQ`

Painel:

- `assistant-proposal.tsx`, o resultado da confirmação se perde
  (`changeStatus("pending")` no lugar de `"done"`): `panel-proposal-runs-once`,
  `tpbt1_VFBCVAEDFclXroXCcr4PAAACAAAAAAACBAAAAAAAAQcAAAAAAAIGAAAAAAACBAAAAAAABgsAAAAAAAACAAAAAAADDAAAAAAABQ0AAAAAAAkNAAAAAAAEDQAAAAAABQ0AAAAAAAcLAAAAAAAIDAAAAAAABwsAAAAAQN1XbA`
- `assistant-dock.tsx`, a troca de pessoa não desmonta o painel:
  `panel-answer-under-its-question`,
  `tpbt1_VFBCVAEDgSmXdWo0caEPAAACAAAAAAADBAAAAAAAAwQAAAAAAAIEAAAAAAADBwAAAAAABQYAAAAAAAQHAAAAAAACBwAAAAAAAggAAAAAAAYLAAAAAAADCQAAAAAACAwAAAAAAAgKAAAAAAADCwAAAAAACQwAAAAAhyUolw`
- `assistant-thread.ts`, o fim de `runTurn` sem `setStreaming(false)`:
  `panel-can-ask-again`,
  `tpbt1_VFBCVAEBlVc1m0JcGE0HAAACAAAAAAACBAAAAAAAAwcAAAAAAAEGAAAAAAACBAAAAAAACgsAAAAAAAACAAAAAOjgd3w`

## O que fica fora

- Foco, rolagem, largura, modo folha e aparência: testes de unidade. O painel roda
  sem a folha de estilo, que dobrava o tempo.
- Cartões de operação (`assistant-operation.tsx`): só propostas de página.
- O microfone, a permissão e o formato do áudio do navegador; os limites de tempo
  do ditado (15 s e 75 s).
- Dois cliques no mesmo tick: uma pessoa não os produz. Os pares rápidos
  (`confirm+confirm`, `confirm+discard`, `discard+confirm`) são tarefas seguidas.
- A sessão trocar entre a resposta do `/auth/me` e a chegada do pedido seguinte ao
  engine: o app não tem como fechar essa janela sozinho.
