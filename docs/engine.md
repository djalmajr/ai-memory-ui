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
| `id`, `count` e `severity` | guardar o que a pessoa adiou. O engine mantém o `id` enquanto o problema é o mesmo |
| `kind`, `count` e `params` | escrever a frase (`src/lib/notice-text.ts`). Um `kind` novo usa uma frase genérica com a contagem |
| `severity` | ordem, cor, prazos que a pessoa pode escolher e número no sino, que conta `error` e `warning` |
| `workspace` e `project` | dizer onde é, e citar o projeto na pergunta |
| `operation.id` | escolher entre "Resolver" (há uma operação que resolve) e "Ver detalhes" (`null`). Os argumentos não são usados: quem propõe é o assistente, e o cartão é o de sempre |
| `more` | dizer, no fim da lista, quantos ficaram de fora. O número no sino conta só os que vieram, porque dos outros a tela não sabe a gravidade |

"Resolver" e "Ver detalhes" fecham o painel do sino, abrem o assistente e enviam uma pergunta
pronta. Só perguntam: nada roda sem a confirmação no cartão. Sem o assistente disponível, os
dois não aparecem, e o resto do sino funciona.

Um item fora do contrato é ignorado, e os outros aparecem. **Num engine sem a rota (404), o sino
não aparece.** Com `[notices]` desligado a resposta é uma lista vazia, e o painel diz que está
tudo em ordem. Com outra falha, o sino fica sem número e o painel oferece tentar de novo.

A tela consulta ao entrar, ao voltar para a aba quando a última consulta tem 5 minutos ou
mais, e quando uma ação de um cartão termina. O engine reaproveita por 30 segundos o que
mediu; por isso, se ainda houver aviso depois da ação, a tela consulta mais uma vez, 31
segundos depois. Não há outra repetição.

### Adiar

"Lembrar mais tarde" adia aquela ocorrência do problema por 1, 2 ou 4 horas, até o final do dia,
por 1 dia (24 horas), por 1 semana (7 dias) ou até um dia escolhido, de amanhã até 30 dias à
frente. O final do dia é às 18h, e só é oferecido até as 17h; no dia escolhido o aviso volta às
9h. As duas horas são as do navegador da pessoa. Um aviso `error` só aceita até 1 dia. O prazo é
conferido de novo no clique: o que deixou de valer com o menu ou o calendário aberto não adia
nada. A tela guarda o `id` com o `count`, a `severity`, `from`, a hora em que a pessoa adiou, e
`until`, a hora em que o aviso volta, as duas em milissegundos no relógio do navegador. No prazo
ele volta sozinho, mesmo com a tela aberta e sem outra consulta. Abrir o sino confere os prazos
de novo. "Mostrar agora" o traz antes.

Também volta antes do prazo quando o problema muda. A cada leitura, a tela compara:

- `count` maior, ou `severity` mais grave: o aviso volta a aparecer;
- `count` menor, ou `severity` mais leve: o guardado desce, então piorar depois disso aparece. O
  prazo não muda;
- o `id` não veio numa leitura completa: o problema acabou, e o `id` é marcado com a hora
  (`ended`). Continua adiado nas listas pedidas até essa hora, que outra aba pode ter, e
  aparece se vier numa leitura posterior. É o que conta nos avisos de estado, como disco cheio,
  que têm sempre o mesmo `id`. O marcado sai do guardado depois de 1 dia, ou no prazo.

Um `from` no futuro quer dizer que o relógio foi acertado para trás: o adiamento é descartado e o
aviso aparece, em vez de durar mais do que a pessoa escolheu. O prazo também nunca passa do maior
que a gravidade guardada aceita, contado de `from`: 1 dia para `error`, e para as outras as 9h do
30º dia. Um `from` ou um `until` que não é uma hora é descartado, e também um `until` que passa em
mais de 1 dia das 9h do 30º dia a contar de agora.

Valores de versões anteriores continuam válidos, e a primeira leitura completa o que falta, com
`from` na hora dela:

- sem `from`: vale até o `until` que tinha, limitado ao maior prazo da gravidade;
- "amanhã" e "1 semana", de quando eram esses os prazos: valem até o `until` que tinham, com o
  mesmo limite;
- sem `until`, de quando existia "Não avisar mais": 1 semana, ou 1 dia se for `error`. O
  `count` e a `severity` que faltarem são os dessa leitura.

Uma aba ainda aberta na versão anterior não conhece prazos de mais de 8 dias: se ela gravar a
lista, o aviso adiado para um dia mais longe volta antes, nunca depois.

Nada fica escondido para sempre.

Uma leitura é completa com `more` igual a 0, nenhum `source_unavailable` e nenhum item fora do
contrato. A que falhou, a de um engine sem a rota e a de outra pessoa não mudam o guardado. O
que mudou depois do pedido, nesta aba ou em outra, também fica como está: é mais novo que a
resposta. A cada leitura, a tela confirma em `GET /auth/me` que a sessão ainda é da mesma
pessoa, porque outra conta pode ter entrado em outra aba. Se não for, ou se não der para
confirmar, a lista não aparece e nada é gravado, mas a tela fica como está: quem troca a conta é
uma ação da pessoa, como enviar uma pergunta. Um engine com `[notices]`
desligado responde uma lista vazia e completa, então, ao ligar de novo, o que estava adiado
volta a aparecer.

O que a pessoa adiou fica no `localStorage` do navegador, por nome de usuário
(`ai-memory-ui.notices-hidden.<usuário>`, com o prefixo antes do usuário quando há
`AI_MEMORY_BASE_PATH`), até os 500 ids mais novos. Outra aba já aberta relê
a lista na hora. Se o navegador não deixar gravar, o adiamento vale até recarregar a página.

## Casos do assistente

As telas `/assistant-cases` e `/assistant-cases/$id` mostram as perguntas que o assistente não
respondeu bem (`src/lib/assistant-cases.ts`, `src/lib/assistant-case-text.ts`,
`src/screens/assistant-cases.tsx` e `src/screens/assistant-case.tsx`). Quem vê o quê é decisão do
engine.

| Rota | Para quê |
|---|---|
| `GET /api/v1/assistant/cases?limit=1` | saber se o item aparece no menu. Uma vez por entrada, para todas as telas; se não der para saber, de novo na primeira tela aberta depois de 1 minuto |
| `GET /api/v1/assistant/cases?limit=50&cursor=` | a lista, na ordem do engine |
| `GET /api/v1/assistant/cases/{id}` | um caso. Lido de novo quando a pessoa volta à aba |
| `POST /api/v1/assistant/cases/{id}/analyzed` | apagar o texto, só depois da confirmação |

| Resposta | O que a tela faz |
|---|---|
| `503` com `code: "disabled"`, `404` na lista, ou HTML no lugar de JSON (engine sem a rota, com a tela na raiz) | sem item no menu; o endereço direto diz que o servidor não guarda casos |
| `503` com `code: "unavailable"` | o item continua, e a tela diz que o arquivo não abriu |
| `404` num caso | "Caso não encontrado": não existe, venceu ou é de outra pessoa |
| `400` na lista, com cursor no endereço | oferece ir para a primeira página |
| `401`, `403` ou `503` ao apagar | a confirmação continua aberta, diz o que houve e aceita outra tentativa |
| `401`, `403`, ou `404` num caso | confere em `GET /auth/me` quem é a pessoa da sessão. Se mudou, o que as consultas guardavam é apagado |

`next_cursor` é opaco, mas não pode ter `~`: os cursores das páginas já passadas vão no endereço
(`?after=`), separados por ele, para voltar do caso à mesma página. `today` só vem para o
administrador; `discarded` aparece quando é maior que zero.

Um `reason`, um `end` de passo, uma ferramenta ou um `error` que a tela não conhece aparece com o
nome que o engine mandou, e um campo novo é ignorado. Se um campo que a tela usa vier com outro
tipo, a tela mostra uma falha em vez de uma parte do caso.

Todo texto do caso é mostrado como texto. O `Markdown` da plataforma não serve aqui: ele escapa HTML
e `javascript:`, mas carrega imagem remota e mantém links `https:`. O nome de uma página lida vira link
só quando `GET …/pages` do projeto dela a lista para a pessoa.

Nada do caso vai para o armazenamento do navegador. O texto sai da memória quando a pessoa deixa a
tela do caso, e o resto, quando sai da conta.
