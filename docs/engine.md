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

### Projetos diferentes

Quando os projetos de um `shared_project_name` são mesmo diferentes, quem administra encerra o
aviso para todos (`src/lib/distinct-projects.ts` e `src/components/distinct-projects.tsx`). A
decisão fica no servidor, não no navegador.

| Rota | Para quê |
|---|---|
| `GET /api/v1/projects?workspace=` | achar o `workspace_id`, que o aviso não traz, pelo `project_id` |
| `POST /api/v1/assistant/notices/distinct-projects` | "São projetos diferentes", com os `params.project_ids` do aviso |
| `DELETE`, na mesma rota | "Desfazer", na linha que fica no lugar do aviso ou na lista |
| `GET`, na mesma rota | a lista e o número "Projetos diferentes (N)", a cada abertura do painel, depois de cada mudança e quando outra conta entra com ele aberto; e o que já estava decidido, logo antes de marcar e de "Desfazer" na linha |

A ação só aparece para quem a tela trata como administrador e quando o aviso traz de 2 a 10
`project_ids`. **Um engine sem a rota não manda os ids, e nada muda no sino**: a lista responde
`404` uma vez e não é pedida de novo até a pessoa entrar outra vez.

Antes de gravar, a tela confirma em `GET /auth/me` que a sessão ainda é da mesma pessoa. Se outra
conta entrou em outra aba, nada é gravado e a tela passa a ser a dela. Entre essa conferência e a
gravação resta uma janela: uma conta que entra nela assina a decisão.

| Resposta | O que a tela diz |
|---|---|
| `401`, ou `GET /auth/me` sem ninguém | a sessão acabou |
| `403` | só um administrador pode |
| `404` | um dos projetos não existe mais, ou a pessoa não tem mais acesso |
| `409` | o servidor já guarda o máximo de decisões |
| `503` | as decisões não podem ser lidas nem gravadas agora |
| nenhuma em 30 segundos, somando todos os pedidos do clique, conexão perdida ou corpo ilegível | pode ou não ter sido gravado, e tentar de novo não tem risco |
| outra | não foi possível gravar |

Em todas o aviso continua na lista. Gravado, ele sai da lista e do número na hora, e a tela lê os
avisos de novo. Se vier outra vez, há um terceiro projeto com o nome, ou alguém desfez: o aviso
toma o lugar da linha.

"Desfazer" na linha só tira os pares que aquele clique criou, um pedido por par quando havia
outros. São os que faltavam na lista lida logo antes do `POST`. Depois de uma resposta perdida, a
tela guarda quais eram, até a página recarregar, e só conta os que estão com o nome de quem está na
sessão. Num servidor sem usuários, todos são a mesma pessoa.

| Quando | O que a linha oferece |
|---|---|
| há pares próprios | "Desfazer" |
| outra pessoa já tinha marcado todos, antes do clique ou depois dele | diz isso, e "Projetos diferentes (N)" |
| a lista não pôde ser lida, ou `changed` não bate com os pares que faltavam | "Projetos diferentes (N)", sem "Desfazer", porque não dá para saber de quem é cada par |

A lista é lida de novo antes do `DELETE`: o par que outra pessoa desfez e marcou outra vez é dela, e
fica. Resta a janela entre essa leitura e o `DELETE`. Na lista, "Desfazer" tira o par de quem quer
que seja: o nome está à vista.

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

## Avaliação de uma resposta

`POST /api/v1/assistant/turns/{turn_id}/feedback`, com `rating` (`good` ou `bad`) e, no ruim, `comment`
(`src/lib/assistant-feedback.ts`). O `turn_id` vem no `done` do turno; sem ele não há botões.

| Resposta | O que a tela faz |
|---|---|
| `200` | a marca vale, e uma dúvida anterior acaba |
| `404` com `code: "turn_gone"` | tira os botões daquela resposta e diz que não dá mais para avaliar |
| `429` com `code: "day_full"` | volta à marca de antes e diz que o limite de hoje acabou |
| `401` | a sessão acabou, e a conversa sai da tela |
| `403` ou `404` | confere em `GET /auth/me` quem é a pessoa da sessão |
| `5xx`, resposta perdida ou fora do contrato | volta à última marca confirmada e diz que não foi possível confirmar. O servidor pode ter guardado: clicar em qualquer um dos dois botões envia de novo, e só um `200` tira a dúvida. Um `bad` sem `comment` apaga o comentário anterior, então o último enviado sem confirmação vai junto em todo `bad` até lá |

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
