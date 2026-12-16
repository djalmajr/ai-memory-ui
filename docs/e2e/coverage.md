# Mapa de cobertura — jornadas × testes

Uma linha por rota de `src/routes/`. Colunas: jornada (`docs/e2e/flows/`,
persona), teste da CLI e2e (`e2e-cli/<arquivo>.e2e.ts`, título
`<flow-id>: <critério>` — contrato do `VALIDATION.md` item 7), camadas e
lacunas. A suíte CLI roda contra o engine real do harness
(`scripts/e2e-engine.sh up|seed|down`, porta própria — nunca a 49390);
`test:e2e:cli` lê a URL do alvo de `AIMUI_E2E_BASE_URL`
(`e2e.config.ts`), o harness de `AIMUI_E2E_PORT`.

Camadas: **CLI e2e** = `e2e-cli/` (gate, sem `agent.*`); **fixtures** =
`e2e/*.spec.ts` (Playwright, modo fixtures); **unit** = `npm test` (vitest,
`src/`).

| Rota | Jornada (persona) | Teste CLI e2e | Camadas | Lacunas / notas |
|---|---|---|---|---|
| `/` (visão geral do servidor) | `overview/user-overview-no-admin` (common-user) | `overview.e2e.ts` — “user-overview-no-admin: shortcuts and projects render with no error block” | CLI e2e; fixtures (`live.spec.ts` cobre root e usuário comum) | Visão geral admin = mesma rota com blocos extras; sem jornada própria (decisão da fatia C1). |
| `/access` | `access/own-key-lifecycle` (common-user) | `access.e2e.ts` — 3 testes (“own-key-lifecycle: secret is shown once right after creating a key”, “own-key-lifecycle: preview in the list starts with aim_”, “own-key-lifecycle: deleted key leaves the list and the other stays”) | CLI e2e | — |
| `/activity` | `admin/activity-period-filter` (root-admin) | `admin.e2e.ts` — “activity-period-filter: period selector reloads the query and the seeded empty state renders” | CLI e2e | Seed não gera atividade por cliente (`/admin/activity/by-client` vazio p/ o seed): jornada cobre o estado vazio + seletor de período. |
| `/audit` | `admin/audit-log-and-tabs` (root-admin) | `admin.e2e.ts` — “audit-log-and-tabs: contamination is clean and the audit trail search filters before rendering” | CLI e2e | Trilha mostra os 50 eventos mais recentes; o teste deriva o termo do evento mais recente listado (não fixa página histórica, que sairia da janela entre rodadas). |
| `/backups` | `admin/backups-checkpoints` (root-admin) | `admin.e2e.ts` — “backups-checkpoints: wiki commits list and the restore dialog is informational only” | CLI e2e | Commits acumulam entre seeds; o teste usa o commit `write-page` da página semeadas (o que o seed garante de forma síncrona; os commits de sessão chegam assíncronos). Download de backup não exercitado (escreve arquivo no browser). |
| `/config` | `admin/config-general-derived-tabs` (root-admin) | `admin.e2e.ts` — “config-general-derived-tabs: general tab renders identity and the derived tab switches without error” | CLI e2e | Tela somente leitura; sem ação de escrita. |
| `/graph` | `admin/graph-cross-project-edges` (root-admin) | `admin.e2e.ts` — “graph-cross-project-edges: the seeded cross-project edge lists and the filter discriminates” | CLI e2e; fixtures (`graph.spec.ts` — mapa com 18 projetos, temas claro/escuro, minimapa, popover) | Seed cria a ligação entre projetos (`notes/e2e-link.md` → `e2e-other`). |
| `/help` | `navigation/help-and-scope-breadcrumb` (common-user) | `navigation.e2e.ts` — 2 testes (“help-and-scope-breadcrumb: server screen has no breadcrumb band”, “help-and-scope-breadcrumb: scope screen shows Workspaces / ws / project / screen with copy”) | CLI e2e | — |
| `/login` | `account/forced-password-change-first-login`, `account/password-change-from-avatar-menu` (common-user) | `password.e2e.ts` — 3 testes (“password-change-from-avatar-menu: modal opens from the avatar menu”, “password-change-from-avatar-menu: change succeeds and the new password logs in”, “forced-password-change-first-login: first login forces the change and lands inside”) | CLI e2e; fixtures (`login.spec.ts`) | A jornada de troca troca a senha do usuário `pwchange`: re-seed antes de cada rodada. |
| `/my-sessions` | `account/my-sessions-filter-and-delete` (common-user) | `my-sessions.e2e.ts` — 3 testes (“my-sessions-filter-and-delete: project filter lists the seeded sessions and observations open”, “my-sessions-filter-and-delete: project filter shows only the chosen project's sessions”, “my-sessions-filter-and-delete: deleting the second shown session keeps the first”) | CLI e2e | O teste de apagar remove uma das sessões semeadas por rodada (o seed purga no próximo seed). |
| `/ops` | `admin/server-ops-checkpoints` (root-admin) | `admin.e2e.ts` — “server-ops-checkpoints: checkpoints load on demand and the not-here block renders” | CLI e2e | Backup/commit/reorg/export OKF não executados (ações de escrita no engine). |
| `/projects/$` | `navigation/legacy-project-url-cutover` (common-user) | `projects-cutover.e2e.ts` — “legacy-project-url-cutover: each legacy /projects form redirects to its new screen” | CLI e2e | Jornada sobre link direto (bookmarks antigos); cobre os três redirects da splat. |
| `/sessions` | `admin/sessions-by-agent-period` (root-admin) | `admin.e2e.ts` — “sessions-by-agent-period: period selector reloads and the seeded state renders without error” | CLI e2e | `/admin/sessions/by-agent` vazio p/ o seed (medido): jornada cobre o estado vazio + período. |
| `/users` | `admin/users-list-and-search` (root-admin) | `admin.e2e.ts` — “users-list-and-search: search isolates one account and clearing restores the list” | CLI e2e | Ações de conta (criar/reset/desabilitar) não executadas. O estado transitório “Troca de senha pendente” não é afirmado (o teste de senha do baseline o limpa entre rodadas). |
| `/workspaces/` | `admin/workspaces-index-search` (root-admin) | `admin.e2e.ts` — “workspaces-index-search: the seeded workspace lists and an unknown name reaches the empty state” | CLI e2e | — |
| `/workspaces/$workspace` | `admin/workspace-detail-projects` (root-admin) | `admin.e2e.ts` — “workspace-detail-projects: projects list and metrics tab render for the seeded workspace” | CLI e2e | Zona de risco (renomear/mover/purgar/apagar) não executada. |
| `/s/$ws/$proj/` (Wiki) | `scope/scope-wiki-page-list` (root-admin) | `scope.e2e.ts` — “scope-wiki-page-list: seeded page lists and search filters by path” | CLI e2e; fixtures (`live.spec.ts` — “escopo lista páginas e abre o leitor”) | Banner de somente leitura (tier usuário/anônimo) não coberto por jornada. |
| `/s/$ws/$proj/overview` | `scope/scope-overview-health` (root-admin) | `scope.e2e.ts` — “scope-overview-health: briefing and memory health render for the seeded project” | CLI e2e | A rota é aberta diretamente: root-admin não tem o item “Visão geral” na navegação do escopo (`src/components/shell.tsx:169-177`). Visão geral comum do escopo parcialmente coberta por `help-and-scope-breadcrumb` (breadcrumb). |
| `/s/$ws/$proj/sessions` | `scope/scope-sessions-include-open` (root-admin) | `scope.e2e.ts` — “scope-sessions-include-open: closed session lists, observations open and include-open adds the open one” | CLI e2e | O teste cria as próprias sessões via hook no engine descartável (o engine não garante quais sessões semeadas ficam abertas); o helper espera a sessão existir e o `ended_at` preencher antes de afirmar (fila assíncrona de hooks). Purga/mover de sessão não executados. |
| `/s/$ws/$proj/handoffs` | `scope/scope-handoffs-empty-filter` (root-admin) | `scope.e2e.ts` — “scope-handoffs-empty-filter: owner-filtered list is empty, expire stays enabled and all-owners reveals the session handoff” | CLI e2e | O seed cria uma sessão exclusiva do fixture (`/tmp/e2e-handoff-sess-*`, que nenhum teste apaga) e espera o handoff aberto que o motor cria ao encerrá-la (pré-condição determinística). Expirar não executado. |
| `/s/$ws/$proj/messages` | `scope/scope-messages-inbox-outbox` (root-admin) | `scope.e2e.ts` — “scope-messages-inbox-outbox: inbox is empty and the outbox tab reveals the send form” | CLI e2e | Seed sem mensagens: estados vazios; enviar/pop/cancelar não executados. |
| `/s/$ws/$proj/pending` | `scope/scope-pending-status-filter` (root-admin) | `scope.e2e.ts` — “scope-pending-status-filter: empty queue and the status filter reloads both ways” | CLI e2e | Seed sem propostas: fila vazia; aprovar/rejeitar não executados. |
| `/s/$ws/$proj/pages/$` | `scope/scope-page-reader` (root-admin) | `scope.e2e.ts` — “scope-page-reader: clicking the seeded path opens it in the reader with its content” | CLI e2e; fixtures (`live.spec.ts` — leitor) | Editar/apagar/restaurar não executados. |
| `/s/$ws/$proj/ops` | `scope/scope-ops-dry-run-lint` (root-admin) | `scope.e2e.ts` — “scope-ops-dry-run-lint: the resolved scope card shows the route scope and dry-run lint reports no findings” | CLI e2e | Embed/sweep/auto-improve não executados (escrita no engine). |
| `/users` (ordenação múltipla do DataGrid) | `tables/multi-sort-by-priority` (root-admin) | `multi-sort-by-priority.e2e.ts` — “multi-sort-by-priority: prioridade de cima para baixo inverte pela alça com o teclado e limpa” | CLI e2e; fixtures (`data-grid-sort.spec.ts` — popover, arrasto pelo ponteiro nas matrizes de 2 e 3 critérios, Shift+clique no cabeçalho, Esc no meio do arrasto); unit + pbt (`data-grid.test.tsx`, `sort.test.ts` com Tear) | O arrasto pelo ponteiro é provado só no Playwright de fixtures; na CLI a inversão é pelo teclado da alça. |

## Notas

- **Títulos**: todo teste da CLI e2e começa pelo id da jornada
  (`VALIDATION.md` item 7). Um teste por jornada; jornadas antigas com mais
  de um teste mantêm o prefixo do id.
- **Seed**: `scripts/e2e-engine/seed.py` cria usuários (root/common/pwchange/
  firstlogin), workspace `e2e-ws` com projetos `e2e-proj`/`e2e-other`,
  páginas semeadas (incluindo a ligação entre projetos para o Grafo),
  sessões via hook e espera o handoff aberto que o motor cria ao encerrar as
  sessões semeadas. Re-seed é obrigatório antes de cada rodada: as jornadas de
  senha trocam senhas e a de my-sessions apaga uma sessão semeadas.
- **Engine**: `AIMUI_E2E_PORT` troca a porta do harness (nunca 49390);
  `AIMUI_E2E_BASE_URL` aponta a suíte CLI para o alvo.