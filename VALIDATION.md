# Validation

Contrato de entrega deste repositório: o que prova uma mudança e com qual
comando. Uma camada só é PASS com o comando dela executado e verde na árvore
entregue; comando que não exercita nada (seleção vazia, suíte pulada) é
NOT RUN. O resultado geral é o pior item: FAIL > BLOCKED > NOT RUN > PASS.

## Scope

Vale para toda mudança na SPA (`src/`), nos testes e na configuração. Não
substitui a revisão. A completa roda uma vez por entrega, no CI
(`.github/workflows/ci.yml`), com o PR pronto e já junto com a `main`: decisão
do dono (28/12/2026), que revoga a de 15/12/2026, sem CI. Só o job `ci` verde
libera o merge. Na `main`, o CI compara a árvore do Git e não repete a que já
passou.

## When to run what

1. **Durante o trabalho, só o afetado:** `npx vitest run <arquivos>` e, se a
   tela mudou, a jornada dela com `npx e2e run --target chromium <arquivo>`. O
   relatório lista o que não rodou.
2. **A completa:** o job `ci`, que roda todas as camadas abaixo menos
   `e2e-agent-replay` (item 11), que continua na máquina. Um rascunho não a
   dispara. O número de jornadas puladas em cada navegador é fixo no workflow:
   pular uma a mais reprova.
3. **Obriga a rodar tudo:** `package.json` e `package-lock.json`,
   `.tool-versions`, configurações da raiz, `messages/`, `public/`, `index.html`,
   `scripts/e2e-engine*` (inclusive o digest do engine), `e2e-cli/helpers.ts`,
   `e2e-cli/assistant-helpers.ts`, `vitest.setup.ts` e o próprio CI. Na dúvida,
   tudo. Não há etapa cara declarada: todas rodam em todo PR pronto.
4. **Sensíveis a tempo e concorrência:** a camada `tear` e as jornadas
   `assistant-*`. A busca longa com sementes novas (`npm run test:tear`) é sob
   demanda.
5. **Nenhuma suíte cobre:** a lista de "What this does not prove". Quem publica
   confere no servidor as telas que mudaram.
6. **Só no macOS:** o ditado no WebKit, porque o do Linux não grava áudio; o CI
   pula essas quatro jornadas com o motivo. Se `src/lib/dictation.ts` ou o botão
   de ditar mudar, rode-as no Mac, pela fila: `npx e2e run --target webkit
   e2e-cli/assistant.e2e.ts`.

## Preconditions

- Node fixado em 24.23.0 (`.tool-versions` e `engines` no `package.json`):
  `node --version` → `v24.23.0`.
- Dependências instaladas: `npm ci`.
- Browser Chromium pinado do `@e2e-dev/web`: `npx @e2e-dev/web install` — as
  suítes da CLI e2e (itens 5–7) rodam neste Chromium (não no Chrome do
  sistema) e o `npm ci` não baixa browsers; sem ele o gate quebra antes do
  primeiro teste (uma run também instala o browser que faltar).
- Para a CLI e2e: engine real de pé pelo harness e seed fresco —
  `npm run e2e:engine -- up` e `npm run e2e:engine -- seed` (credenciais só
  em `.tmp/e2e-engine/credentials.json`, ignorado, modo 600).
- O harness é isolado por árvore: o projeto compose (e o volume `data`)
  deriva de um hash curto do diretório raiz (`AIMUI_E2E_PROJECT` força outro
  nome), para duas worktrees não dividirem volume com `token_pepper`s
  distintos; a porta continua fixa em 49410 (`AIMUI_E2E_PORT` troca). O `up`
  reconstrói a SPA em `.tmp/e2e-dist` quando `src/`, `messages/` ou
  `index.html` são mais novos que o dist. Reset total da árvore:
  `npm run e2e:engine -- down -v` (ou `reset`) — derruba o container e
  remove o volume do projeto desta árvore; `down` sem `-v` só derruba.
- As jornadas do assistente (`assistant-*`) exigem o binário local:
  `AIMUI_E2E_ENGINE_BIN=<caminho do ai-memory> npm run e2e:engine -- up` e
  depois `seed`. O `up` sobe o engine com o assistente e o ditado ligados, um
  stub determinístico do modelo e da transcrição (`scripts/e2e-engine/stub.py`)
  e um segundo engine sem provedor, nas portas `AIMUI_E2E_PORT`, +1 e +2. Sem
  modelo e sem rede. `seed`, `down` e `reset` seguem o modo do último `up`.
  No container o assistente não é ligado: essas jornadas aparecem como puladas,
  com o motivo, e a camada e2e delas é NOT RUN. O CI usa o binário tirado da
  imagem fixada em `scripts/e2e-engine/compose.yml`, com o assistente ligado.
- Antes de compartilhar relatórios de teste (`.e2e/`, `test-results/`), rode
  `scripts/e2e-engine/sanitize-artifact.py`: redige `aim_[A-Za-z0-9_-]+` e as
  senhas do seed nos textos de `.e2e/`/`test-results/`, remove capturas de
  tela, traces e diretórios `sessions/`.

## Test layers

- unit: `npm test`
- build: `npm run build` (inclui `npm run i18n` antes do `tsc -b`)
- design: `npm run design:lint`
- e2e: `npm run test:e2e:cli` (CLI e2e no Chromium, engine real pelo harness)
- e2e-browsers: `npm run test:e2e:cli:browsers` (a mesma suíte em Chromium, Firefox e WebKit, com um seed antes de cada browser, porque as jornadas de senha e de sessões consomem o estado semeado)
- e2e-agent-replay: `npm run test:e2e:cli:agent:replay` (a variante `agent.act` de `own-key-lifecycle` repetida da gravação em `.e2e/cache` com `--strict-cache`: com as entradas completas não chama o modelo, falha com `REPLAY_STALE` se a tela mudou, e um passo sem entrada completa ainda roda o agente ao vivo; a gravação é chaveada por `app.identity`, não pela URL, então vale em qualquer porta e com ou sem `/web`)
- e2e-fixtures: `npm run test:e2e:fixtures` (CLI e2e na SPA de fixtures, `e2e-fixtures/`, sem engine; roda as duas configs — `e2e.fixtures.config.ts` (fixtures, porta 5201) e `e2e.graph.config.ts` (spec do `/graph` sem fixtures, API mockada por rota, porta 5202) — e sai com o pior código)
- tear: `npm run test:tear:short` (corridas de raça e modelos em
  `src/**/*.tear.tsx` + `src/components/data-grid.system.ts` sobre o build de
  fixtures, mais a conversa do assistente em `src/lib/assistant-thread.tear.ts`,
  que roda sem browser (`src/components/assistant-tear.md`); runtime Bun +
  `chromium-headless-shell` do `test:tear:install`).
  A busca longa (`npm run test:tear`, 200 rodadas) é sob demanda, não gate.
  Cada ação tem 60 s de prazo (`TEAR_CALL_TIMEOUT_MS`; o padrão é 10 s) e o
  gate abre dois navegadores por vez (`--jobs 2`). Com a máquina carregada, o
  padrão dava `host timed out after 10s` na main e na branch, sem defeito na
  tela; com 60 s, uma tela travada ainda falha.
  Os scripts rodam com `TEAR_NO_BUILD_CACHE=1`: o cache de build do Tear 0.4.0
  corrompeu quatro vezes sob carga (`0 steps`, `finalizing build cache`).
- coverage: medida das quatro fontes (`unit`, `e2e`, `fixtures`, `tear`) pelo
  workflow `.github/workflows/coverage.yml` (prova no workflow, não aqui: o
  workflow roda cada fonte e o job final junta os `run.json` e imprime o
  relatório no resumo da rodada). Não entra no `ci.yml` e não trava merge:
  falha com configuração inválida, com suíte vermelha ou com fonte que não
  coletou nada; porcentagem nunca falha. Fonte que falta deixa o relatório
  marcado como incompleto. Rodar à
  mão só a fonte afetada, por exemplo
  `node tools/coverage/coverage.mjs run --only unit -- <teste>`, e conferir
  o que falta com `node tools/coverage/coverage.mjs report --missing` (exit
  3 = algo não medido, o relatório diz o quê). O build medido tem
  contadores e o `npm run build` normal não tem: conferir com
  `node scripts/check-counters.mjs --expect no-counters dist` depois de
  `npm run build` e `--expect counters .tmp/coverage-dist` depois de um
  build medido (`COVERAGE_DIR=.tmp/x npx vite build --outDir .tmp/coverage-dist --emptyOutDir`).
  O `ci.yml` confere o primeiro em todo PR.
- mutation: n/a como camada de rotina — mutantes pontuais só para provar
  regressão nova, numa cópia descartável (`soho mutation-copy`), nunca na
  árvore compartilhada.
- decisionFilter (`@e2e-dev/decision`): não instalado — decisão do dono
  (card C2), tomada quando o projeto não tinha CI.

## Items

1. `npm run i18n` (required) — termina sem erro; é pré-requisito do build.
2. `npm test` (required) — suíte unitária verde.
3. `npm run build` (required) — i18n + geração de rotas + `tsc -b` + vite.
4. `npm run design:lint` (required) — `DESIGN.md` confere com os tokens.
5. `npm run test:e2e:cli` (required) — suíte determinística da CLI e2e verde
   contra o engine real do harness, após `up` + `seed` frescos.
   Mudança no assistente exige a rodada com `AIMUI_E2E_ENGINE_BIN`; jornada
   `assistant-*` pulada não conta como verde.
6. `npm run test:e2e:fixtures` (required) — suíte da CLI e2e em modo fixtures
   (`e2e-fixtures/`) verde, sem engine; roda as duas configs —
   `e2e.fixtures.config.ts` (porta 5201, `localhost`, `VITE_FIXTURES=1`) e
   `e2e.graph.config.ts` (porta 5202, sem fixtures, spec do `/graph` com a API
   mockada por rota) — e sai com o pior código.
7. `npm run test:e2e:cli:browsers` (required quando a mudança toca a interface) — a suíte da CLI verde nos três browsers, com `AIMUI_E2E_PORT` e `AIMUI_E2E_BASE_URL` apontando para o harness.
8. `! grep -rEn 'aim_[A-Za-z0-9_-]+' .e2e/cache` (required quando o cache do agente muda) — nenhum trecho de chave real no cache versionado; a prévia mascarada `aim_…XXXX` não casa.
9. Regressão nova coberta por teste nomeado pelo `id` do fluxo em
    `docs/e2e/flows/` (`<flow-id>: <critério>`), na suíte determinística
    (`test:e2e:cli`, sem `agent.*`). O `agent.*` vive só em `e2e-cli/agent/`
    e entra no gate apenas pelo replay estrito do item 11, que repete as
    entradas versionadas sem chamar o modelo; um passo sem entrada completa
    (`no-entry`, `gap`, `truncated`) ainda roda o agente ao vivo e chama o
    modelo, então passo novo exige regravar e versionar a entrada antes.
10. `npm run test:tear:short` (required quando a mudança toca `src/components/`,
    `src/screens/` ou `src/lib/assistant-*.ts`) — as corridas Tear verdes (20
    rodadas por teste) sobre o build de fixtures; a busca longa (`npm run test:tear`) é sob demanda.
11. `npm run test:e2e:cli:agent:replay` (required quando a mudança toca a
    `/access` ou o cache do agente) — o replay estrito passa repetindo as
    entradas versionadas (o relatório mostra `Cache  N replayed`, sem `missed`). Se a tela mudou de propósito, regrave com
    `npm run test:e2e:cli:agent` (modelo do dono) e versione a entrada nova
    de `.e2e/cache`, apagando a antiga.

## Evidence

Saída real de cada comando (stdout/stderr e código de saída), no relatório
da entrega. Segredos nunca entram na evidência: senhas dos testes vivem no
arquivo ignorado do seed e não são impressas.

## Results

- PASS: rodou e passou.
- FAIL: rodou e falhou.
- NOT RUN: podia rodar e não rodou.
- BLOCKED: pré-condição faltando (item nomeia qual).

## What this does not prove

As jornadas do assistente usam um modelo roteirizado: provam a tela, o engine e
os dados gravados, não a qualidade da resposta, a escolha das ferramentas nem as
citações de um modelo real. O microfone é um oscilador, então a permissão do
navegador e a transcrição de fala também ficam de fora.

Exploração com modelo (`e2e explore`) e corridas longas de mutação não são
gate: rodam sob demanda. A exploração do assistente usa o modelo de verdade
(`AIMUI_E2E_LLM_*` no `scripts/e2e-engine.sh`) e entra em cada jornada como a
sua persona (`node scripts/e2e-explore.mjs <jornada>`); cada achado confirmado
vira um teste aqui ou no engine. O engine local de
desenvolvimento e seus usuários não são tocados nem reutilizados aqui.
