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

O número no botão do assistente e a lista no painel vêm de `GET /api/v1/assistant/notices`
(`src/lib/assistant-notices.ts`). A tela não mede nem deduz nada: mostra o que o engine
mandou para a pessoa da sessão.

| O que a tela usa | Para quê |
|---|---|
| `id` e `count` | guardar o que a pessoa escondeu. O engine mantém o `id` enquanto o problema é o mesmo |
| `kind`, `count` e `params` | escrever a frase (`src/lib/notice-text.ts`). Um `kind` novo usa uma frase genérica com a contagem |
| `severity` | ordem, cor e número no botão, que conta `error` e `warning` |
| `workspace` e `project` | dizer onde é, e citar o projeto na pergunta |
| `operation.id` | escolher entre "Resolver" e "Entender". Os argumentos não são usados: quem propõe é o assistente, e o cartão é o de sempre |
| `more` | dizer quantos ficaram de fora |

Um item fora do contrato é ignorado, e os outros aparecem. **Um engine sem a rota (404),
com `[notices]` desligado ou com qualquer falha deixa a tela como era antes dos avisos**, sem
mensagem de erro.

A tela consulta ao entrar, ao voltar para a aba quando a última consulta tem 5 minutos ou
mais, e quando uma ação de um cartão termina. O engine reaproveita por 30 segundos o que
mediu; por isso, se ainda houver aviso depois da ação, a tela consulta mais uma vez, 31
segundos depois. Não há outra repetição.

"Não avisar mais" esconde o aviso até ele piorar. A tela guarda o `id` com o `count` daquele
momento:

- `count` maior que o guardado: o aviso volta a aparecer;
- `count` menor: o guardado desce para ele, então um aumento depois disso aparece;
- valor do formato antigo, só com o `id`: continua escondido e ganha o `count` na próxima
  leitura.

Isso importa nos avisos de estado, que têm o mesmo `id` quando o problema volta. Os que sempre
têm `count` 1, como disco cheio, continuam escondidos até a pessoa trazê-los de volta.

O que a pessoa escondeu fica no `localStorage` do navegador, por nome de usuário
(`ai-memory-ui.notices-hidden.<usuário>`), até os 500 ids mais novos. Outra aba já aberta relê
a lista na hora.
