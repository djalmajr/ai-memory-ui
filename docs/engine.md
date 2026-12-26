# O que a tela exige do engine

A tela e o engine são publicados na mesma imagem e supõem a mesma versão. Um engine mais
antigo não é detectado.

## Gravar uma página só por cima da versão lida

O editor de página (`src/screens/scope-page.tsx`) grava com `POST /admin/write-page` e manda
sempre uma destas pré-condições:

| Campo | Quando | O engine grava só se |
|---|---|---|
| `expected_page_id` | a página já existe | o `id` da versão atual ainda é o que o editor leu, ou o `page_id` do último salvamento |
| `create_only: true` | a página é nova | não há página no caminho |

Com qualquer um dos dois, o engine responde `409` (`code: precondition_failed`) quando a
página mudou, e `404` quando o workspace ou o projeto não existe, sem criá-lo.

**Um engine sem esses campos os ignora e grava sem conferir**: apaga a versão mais nova e
cria de novo o projeto que mudou de nome. Por isso, não publique esta tela com um engine
anterior a eles. `expected_page_id: null` também conta como ausente: a tela não grava quando
não tem o `id` da página.

## Avisos do assistente

O número no sino do cabeçalho e a lista no painel dele vêm de `GET /api/v1/assistant/notices`
(`src/lib/assistant-notices.ts` e `src/components/notifications-bell.tsx`). A tela não mede nem
deduz nada: mostra o que o engine mandou para a pessoa da sessão. O painel do assistente não
lista avisos.

| O que a tela usa | Para quê |
|---|---|
| `id`, `count` e `severity` | guardar o que a pessoa leu. O engine mantém o `id` enquanto o problema é o mesmo |
| `kind`, `count` e `params` | escrever a frase (`src/lib/notice-text.ts`). Um `kind` novo usa uma frase genérica com a contagem |
| `severity` | ordem, cor, aba e número no sino, que conta `error` e `warning` não lidos |
| `workspace` e `project` | dizer onde é, e citar o projeto na pergunta |
| `operation.id` | escolher entre "Resolver" (há uma operação que resolve) e "Ver detalhes" (`null`). Os argumentos não são usados: quem propõe é o assistente, e o cartão é o de sempre |
| `more` | dizer, no fim da lista, quantos ficaram de fora. O número no sino e os das abas contam só os que vieram, porque dos outros a tela não sabe a gravidade |

"Resolver" e "Ver detalhes" fecham o painel do sino, abrem o assistente e enviam uma pergunta
pronta, e o aviso fica lido. Só perguntam: nada roda sem a confirmação no cartão. Sem o assistente disponível, os
dois não aparecem, e o resto do sino funciona.

Um item fora do contrato é ignorado, e os outros aparecem. **Num engine sem a rota (404), o sino
não aparece.** Com `[notices]` desligado a resposta é uma lista vazia, e o painel diz que está
tudo em ordem. Com outra falha, o sino fica sem número e o painel oferece tentar de novo.

A tela consulta ao entrar, ao voltar para a aba quando a última consulta tem 5 minutos ou
mais, e quando uma ação de um cartão termina. O engine reaproveita por 30 segundos o que
mediu; por isso, se ainda houver aviso depois da ação, a tela consulta mais uma vez, 31
segundos depois. Não há outra repetição.

### Lido e não lido

"Marcar como lido" vale para aquela ocorrência do problema, e o aviso continua na lista. A tela
guarda o `id` com o `count`, a `severity` e `from`, a hora em que a pessoa marcou, em
milissegundos no relógio do navegador. "Marcar todos como lidos" faz o mesmo com os não lidos da
aba aberta, e "Marcar como não lido" apaga o guardado.

O aviso volta a não lido quando o problema muda. A cada leitura, a tela compara:

- `count` maior, ou `severity` mais grave: o aviso fica não lido;
- `count` menor: o guardado não desce. Vale a maior contagem que a pessoa já leu, para uma que
  oscila não voltar a não lida sozinha;
- `severity` mais leve: a guardada desce, então piorar depois disso aparece;
- o `id` não veio numa leitura completa: o problema acabou, e o `id` é marcado com a hora
  (`ended`). Continua lido nas listas pedidas até essa hora, que outra aba pode ter, e fica não
  lido se vier numa leitura posterior. É o que conta nos avisos de estado, como disco cheio,
  que têm sempre o mesmo `id`. O marcado sai do guardado depois de 1 dia.

Um `error` que continua volta a não lido 24 horas depois de `from`, mesmo com a tela aberta e sem
outra consulta. Se o computador dormiu e o temporizador atrasou, a tela confere a hora quando a
pessoa volta à aba ou à janela, ou abre o sino. Um `from` no futuro quer dizer que o relógio foi
acertado para trás: num `error`, nessa mesma conferência, a marca é descartada. As outras
gravidades não têm prazo.

Valores de versões anteriores, de quando se escondia ou adiava, viram lidos na mesma chave. A
primeira leitura completa o que falta: `from` é a hora dela, e o `count` e a `severity` que
faltarem são os dela. O que estava adiado até uma hora que já passou (`until`) é não lido.

Uma leitura é completa com `more` igual a 0, nenhum `source_unavailable` e nenhum item fora do
contrato. A que falhou, a de um engine sem a rota e a de outra pessoa não mudam o guardado. O
que mudou depois do pedido, nesta aba ou em outra, também fica como está: é mais novo que a
resposta. A cada leitura, a tela confirma em `GET /auth/me` que a sessão ainda é da mesma
pessoa, porque outra conta pode ter entrado em outra aba. Se não for, ou se não der para
confirmar, a lista não aparece e nada é gravado, mas a tela fica como está: quem troca a conta é
uma ação da pessoa, como enviar uma pergunta. Um engine com `[notices]`
desligado responde uma lista vazia e completa, então, ao ligar de novo, o que estava lido
fica não lido.

O que a pessoa leu fica no `localStorage` do navegador, por nome de usuário
(`ai-memory-ui.notices-hidden.<usuário>`, com o prefixo antes do usuário quando há
`AI_MEMORY_BASE_PATH`), até os 500 ids mais novos. Outra aba já aberta relê
a lista na hora. Se o navegador não deixar gravar, a marca vale até recarregar a página.
