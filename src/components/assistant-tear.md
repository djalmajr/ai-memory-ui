# Tear do assistente

Três testes procuram defeitos de ordem e de tempo no assistente.

| Teste | O que é real | O que é simulado |
|---|---|---|
| `src/lib/assistant-thread.tear.ts` | o módulo da conversa, a leitura do stream, a conferência de sessão e a chamada que executa a proposta | a rede (`fetch`), que obedece ao cancelamento |
| `src/components/assistant.tear.tsx` | o app no Chromium: roteador, cache, `Shell`, painel, cartões, ditado, `fetch` | o engine (serviço do Tear) e o microfone |
| `src/lib/assistant-feedback.tear.ts` | os votos, a conversa e a conferência de sessão | a rede; o servidor dela guarda o que recebe, também quando a resposta se perde |

## Os votos

Em qualquer ordem de respostas, com troca, comentário, Limpar e outra pessoa:

- `one-request-at-a-time`: uma resposta não tem dois pedidos em curso.
- `mark-is-the-last-click`: a marca é a do último clique, até uma falha a devolver.
- `mark-is-what-the-server-has`: sem nada em curso nem dúvida, a marca é a do servidor.
- `doubt-is-shown`: a tela admite a dúvida enquanto ela existe, e só então.
- `doubt-asks-again`: na dúvida, o clique em qualquer um dos dois botões envia de novo.
- `bad-erases-no-comment`: com um comentário guardado no servidor, nenhum "ruim" o apaga.
- `text-is-not-lost`: o texto só sai do campo quando o servidor o guarda; o editado depois do envio fica.
- `comment-is-not-erased`: com "Comentário enviado" na tela, o servidor tem o comentário.
- `late-reply-marks-nothing` e `vote-of-this-conversation`: nada do que chega depois marca
  outra conversa.

```sh
npx tear test src/lib/assistant-feedback.tear.ts --conditions browser --runs 200
```

## O que cada um afirma

| Invariante | Conversa | Painel |
|---|---|---|
| Uma proposta roda no máximo uma vez, e nunca depois de descartada ou de a conversa ser apagada. Repetir só depois de queda de rede ou erro 500. | `proposal-runs-once` | `panel-proposal-runs-once` |
| Uma proposta recebida aparece no fim da resposta, seja qual for o fim: pronta, sem texto, com erro, parada ou com a rede caída. | não: só o painel mostra | `panel-proposal-shows` |
| Texto, etapas, fontes e cartões são da pergunta acima deles e de um só turno, e nada é de outra pessoa. O que chega num turno aberto aparece; o que chega depois de parar ou apagar, não (só na conversa). A resposta refeita sai quando a nova tem texto. | `answer-under-its-question` | `panel-answer-under-its-question` |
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
Confira também `redone-with-sources`, `late-piece`, `arrived-while-closed` e
`cleared-with-confirmation-pending`, que não são exigidos: em `cover`, zero quer
dizer "ao menos uma vez" e reprova uma semente que não passe por ali.

## Defeitos plantados

Prova de que os testes falham quando devem. Plante o defeito numa cópia
(`soho mutation-copy`), nunca na árvore. Um token só repete a falha com o defeito
plantado, e deixa de valer se `choices` mudar.

Conversa, em `src/lib/assistant-thread.ts`:

- `confirmSession` sem olhar se a conversa foi apagada
  (`checkSession(() => asked >= 0)`): `proposal-runs-once`,
  `tpbt1_VFBCVAEB1vbgYTnIFL8IAAABAAAAAAADBQAAAAAAAwYAAAAAAAwTAAAAAAADFgAAAAAABAcAAAAAAAIGAAAAAAABAwAAAAAg7nfK`
- `endTurn` sem `generation += 1`: `answer-under-its-question`,
  `tpbt1_VFBCVAEBsxiADk5zZUMEAAABAAAAAAADBQAAAAAAAwYAAAAAAAMTAAAAAGMqDos`
- `runTurn` com `isCurrent` sempre verdadeiro: `answer-under-its-question`, com o
  mesmo token do anterior
- `dropReplaced` sem tirar a resposta antiga: `answer-under-its-question`,
  `tpbt1_VFBCVAEBsxiADk5zZUMIAAABAAAAAAADBQAAAAAAAwYAAAAAABATAAAAAAACBAAAAAAAAwUAAAAAAAMGAAAAAAAKEwAAAABAJD9d`
- o evento `answer` soma as fontes da resposta antiga às da nova:
  `answer-under-its-question`,
  `tpbt1_VFBCVAEB2oQN9tTHx08NAAABAAAAAAADBQAAAAAAAwYAAAAAAAwTAAAAAAAKFgAAAAAADhQAAAAAAAMHAAAAAAABCAAAAAAAAgYAAAAAAAQHAAAAAAAEBgAAAAAABAcAAAAAAA4UAAAAAMNYjm0`
- `checkIdentityAndSend` sem soltar `turnActive` quando a conferência falha:
  `can-ask-again`, `tpbt1_VFBCVAEBrRWyGHg5Xm4DAAABAAAAAAAEBQAAAAAAAAEAAAAA-ZDOQQ`

Painel:

- `assistant-proposal.tsx`, o resultado da confirmação se perde
  (`changeStatus("pending")` no lugar de `"done"`): `panel-proposal-runs-once`,
  `tpbt1_VFBCVAEBia8BMWzNiYwcAAACAAAAAAAABAAAAAAAAgQAAAAAAAMHAAAAAAABBgAAAAAAAgQAAAAAAAMLAAAAAAAKCwAAAAAAAAIAAAAAAAMHAAAAAAAECAAAAAAABAYAAAAAAAkNAAAAAAADCAAAAAAABQkAAAAAAAUHAAAAAAAJDgAAAAAAAwwAAAAAAAUNAAAAAAAJDQAAAAAABQ0AAAAAAAcLAAAAAAAIDAAAAAAAAgsAAAAAAAkNAAAAAAAJCwAAAAAAEBIAAAAAAAgMAAAAAMtCZk8`
- `assistant-dock.tsx`, a troca de pessoa não desmonta o painel:
  `panel-answer-under-its-question`,
  `tpbt1_VFBCVAEBFclXroXCcr4IAAACAAAAAAACBAAAAAAAAwcAAAAAAAUGAAAAAAAEBwAAAAAABgcAAAAAAAMFAAAAAAAGCAAAAACQIN9a`
- `assistant-thread.ts`, o fim de `runTurn` sem `setStreaming(false)`:
  `panel-can-ask-again`,
  `tpbt1_VFBCVAEBuZ_BvOBXct0EAAACAAAAAAACBAAAAAAAAwcAAAAAAAUGAAAAAJ8Ns-4`

## O que ainda não é perfeito

- No macOS, os quadros do Chromium seguem o relógio real, não o do Tear. Um evento
  que sai num quadro pode cair dentro do `observe` e reprovar com
  `settle-did-work:ui`. Foi o caso do `scroll` do documento: sem a folha de estilo a
  página crescia e rolava. O `mount` agora impede essa rolagem. Se a falha voltar,
  repita o token: se ele passar, procure outro evento de quadro (`wakeOutside`, em
  `@ui-sdk/core`), não um defeito do app. Não ignore a falha no gate.
- O painel não entrega evento depois do cancelamento: o Tear encerra a requisição
  junto. Só a conversa cobre o evento atrasado.
- Repetir um token do painel dá os mesmos passos e o mesmo veredito, mas a resposta
  ao avanço dos timers já divergiu uma vez em 29 repetições.
- `proposal-ran` é exigido em 5% das rodadas do painel e aparece em 10% a 35%. Com 20
  rodadas e outra semente, pode faltar por acaso; o gate usa a semente padrão.

## O que fica fora

- Foco, rolagem, largura, modo folha e aparência: testes de unidade. O painel roda
  sem a folha de estilo, que dobrava o tempo, e com a rolagem da página travada.
- Cartões de operação (`assistant-operation.tsx`): só propostas de página.
- O microfone, a permissão e o formato do áudio do navegador; os limites de tempo
  do ditado (15 s e 75 s).
- Dois cliques no mesmo tick: uma pessoa não os produz. Os pares rápidos
  (`confirm+confirm`, `confirm+discard`, `discard+confirm`) são tarefas seguidas.
- A sessão trocar entre a resposta do `/auth/me` e a chegada do pedido seguinte ao
  engine: o app não tem como fechar essa janela sozinho.
