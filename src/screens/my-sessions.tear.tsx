// Corrida do purge duplo da tela My sessions (candidata 3 do cartão C4):
// `confirmPurge` em `src/screens/my-sessions.tsx` guarda o duplo envio só
// pelo signal `purgePending` — e no Solid 2 escrita de signal só é visível
// depois do flush (AGENTS.md). Dois cliques no confirm no MESMO tick passam
// pela guarda e disparam DOIS `POST purge { confirm: true }` da mesma
// sessão; depois, os dois refetches (sessões + projetos) precisam devolver a
// lista PÓS-escrita (a sessão purgada some).
//
// O brief pede `concurrency: 2` nesta candidata; o tear-browser não aceita
// `concurrency` (rodadas concorrentes são só de hosts locais — a própria
// referência tear-races: "Browser hosts do not take concurrency"). O
// equivalente no browser é o duplo clique no mesmo tick: as duas ações
// rodam antes de qualquer flush, que é exatamente onde a guarda falha.
//
// A montagem é o bootstrap real do app em miniatura: `QueryClientProvider` +
// `RouterProvider` com a árvore de rotas gerada, guard de auth do `__root`
// (`ensureTier` → `GET /auth/me`) e a tela em `/my-sessions`. O engine é um
// serviço substituto na borda de rede (o `fetch` é reescrito no mount para a
// URL do serviço — receita tear-races para API na mesma origem).
//
// Defeito plantado (prova de que o teste morde, em cópia `soho
// mutation-copy`): em `src/screens/my-sessions.tsx`, mover os dois
// `void …refetch()` para antes do `await purgeMySession(… confirm)` — os
// refetches cruzam a escrita e a invariante `list-reflects-purge` falha (a
// sessão purgada continua na grade).
//
// Corrida confirmada no código real por este teste, corrigida em
// `src/screens/my-sessions.tsx`: a guarda do duplo envio agora é a trava
// compartilhada `exclusive` (`src/lib/exclusive.ts`), ligada antes do
// primeiro `await` — `confirmPurge` recusa a segunda chamada enquanto a
// primeira está em voo, e a escrita escalonada do Solid 2 não deixa o sinal
// `purgePending` passar batido. Dois cliques no confirm do purge no MESMO
// tick disparam UM `POST purge { confirm: true }` da mesma sessão; cliques
// em tasks separadas continuavam protegidos (o flush acontece entre eles).
// Contraexemplo encolhido (projects → sessions → `open-purge` → dry_run →
// `double-confirm`, pending=2) e token fixado — reprodução determinística;
// com a correção, o replay passa (o build de teste usa
// `NODE_ENV=development VITE_FIXTURES=1`):
//   NODE_ENV=development VITE_FIXTURES=1 npx tear test src/screens/my-sessions.tear.tsx \
//     --test my-sessions-double-purge-race \
//     --replay tpbt1_VFBCVAEB9PxgUrenZrEFAAABAAAAAAAAAQAAAAAAAAEAAAAAAAABAAAAAAAAAgAAAABI95Ie
import { assert, choice, test, type Choice, type TestAction } from "@anomaly/tear/mbt";
import { browser } from "@anomaly/tear-browser";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { RouterProvider, createRouter } from "@tanstack/solid-router";
import { render } from "@solidjs/web";

import { ensureTier, setFixtureAuthMe } from "~/lib/auth";

import "~/index.css";

import { routeTree } from "~/routeTree.gen";

const PROJECT = {
  last_activity: "2026-12-16T00:00:00Z",
  last_updated: "2026-12-16T00:00:00Z",
  observation_count: 10,
  open_session_count: 0,
  page_count: 3,
  project_id: "p-1",
  project_name: "api",
  session_count: 2,
  workspace_id: "w-1",
  workspace_name: "apex",
};

const SESSION_1 = {
  agent_kind: "pi",
  actor_user: "alice",
  consolidation: null,
  cwd: "/tmp/one",
  ended_at: null,
  observation_count: 3,
  session_id: "sess-1",
  started_at: "2026-12-16T01:00:00Z",
  usage: null,
};
const SESSION_2 = {
  agent_kind: "claude",
  actor_user: "alice",
  consolidation: null,
  cwd: "/tmp/two",
  ended_at: null,
  observation_count: 5,
  session_id: "sess-2",
  started_at: "2026-12-16T02:00:00Z",
  usage: null,
};

// Auth síncrono de fixtures (o build de testes roda com `NODE_ENV=development`
// + `VITE_FIXTURES=1`): `fetchAuthMe` devolve o root de fixtures sem rede — o
// guard de rota resolve na mesma cadeia de tarefas do boot, sem fetch em voo
// cruzando a observação do settle (`settle-did-work`). O engine continua
// serviço substituto para as rotas de management.
const FIXTURE_ROOT = {
  capabilities: {
    admin: true,
    normal_read: true,
    normal_write: true,
    user_management: true,
  },
  must_change_password: false,
  name: "Root Operator",
  role: "root",
  username: "root",
  via: "session",
} as const;

const DRY_RUN_REPORT = {
  auto_improve_runs_deleted: 0,
  collateral_handoffs_denulled: 0,
  collateral_observations_deleted: 0,
  dry_run: true,
  files_deleted: 0,
  files_failed: 0,
  handoffs_deleted: 1,
  observations_deleted: 3,
  pages_deleted: 2,
  removed_paths: [],
};

const CONFIRM_REPORT = { ...DRY_RUN_REPORT, dry_run: false };

type ActInner = { op: "open-purge" } | { op: "confirm" } | { op: "double-confirm" };
type EngineReply = { call: string; part: { json?: unknown; status: number } };
type Act = { ui: ActInner } | { engine: EngineReply } | TestAction;

type Snap = {
  dialog: boolean;
  grid: boolean;
  rowCwds: string[];
};

type State = {
  confirmSent: boolean;
  dryRunReplied: boolean;
  projectsReplies: number;
  purgeClicked: boolean;
  purgeConfirmReplies: number;
  sessionsReplies: number;
};

const isProjectsGet = (c: { method: string; path: string }) =>
  c.method === "GET" && c.path.includes("/projects");
const isSessionsGet = (c: { method: string; path: string }) =>
  c.method === "GET" && c.path.includes("/sessions");
const isPurgePost = (c: { method: string; path: string }) =>
  c.method === "POST" && c.path.includes("/purge");

export const ui = browser<void, ActInner, Snap>({
  build: "vite",
  spa: true,
  url: "/my-sessions",
  act: (page, a: ActInner) => {
    if (a.op === "open-purge") {
      return page.evaluate(() => {
        const row = Array.from(document.querySelectorAll("button")).find(
          (b) => b.getAttribute("aria-label") === "Delete session",
        );
        row?.click();
      });
    }
    const double = a.op === "double-confirm";
    return page.evaluate((isDouble) => {
      const dialog = document.querySelector('[role="dialog"]');
      const buttons = Array.from(dialog?.querySelectorAll("button") ?? []).filter(
        (b) => (b.textContent ?? "").trim() === "Delete session",
      );
      buttons[0]?.click();
      if (isDouble) buttons[0]?.click();
    }, double);
  },
  observe: (page) =>
    page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      // A coluna `cwd` (2ª célula — agent, cwd, …) identifica a sessão pela
      // linha.
      const rowCwds = Array.from(document.querySelectorAll("tbody tr"))
        .map((tr) => tr.querySelectorAll("td")[1]?.textContent?.trim() ?? "")
        .filter((text) => text.length > 0);
      return {
        dialog: dialog !== null,
        grid: document.querySelector("table") !== null,
        rowCwds,
      } satisfies Snap;
    }),
});

export default test<Act, State, { ui: typeof ui }>({
  id: "my-sessions-double-purge-race",
  maxSteps: 16,
  hosts: { ui },
  services: ["engine"],
  state: () => ({
    confirmSent: false,
    dryRunReplied: false,
    projectsReplies: 0,
    purgeClicked: false,
    purgeConfirmReplies: 0,
    sessionsReplies: 0,
  }),
  choices(w): Choice<Act>[] {
    // `w.snapshots.ui` tipado via cast: o `BrowserHost` não declara
    // `snapshotType` (ver o comentário no `popover.tear.tsx`).
    const { dialog, grid } = w.snapshots.ui as Snap;
    const {
      confirmSent,
      dryRunReplied,
      projectsReplies,
      purgeClicked,
      purgeConfirmReplies,
      sessionsReplies,
    } = w.state;
    const calls = w.calls;
    const out: Choice<Act>[] = [];

    const projectsCall = calls.find(isProjectsGet);
    if (projectsCall && projectsReplies === 0) {
      out.push(
        choice<Act>(
          { engine: { call: projectsCall.id, part: { json: { projects: [PROJECT] }, status: 200 } } },
          4,
        ),
      );
    }
    const sessionsCall = calls.find(isSessionsGet);
    if (sessionsCall && projectsReplies > 0 && sessionsReplies === 0) {
      out.push(
        choice<Act>(
          {
            engine: {
              call: sessionsCall.id,
              part: { json: { page_size: 50, sessions: [SESSION_1, SESSION_2] }, status: 200 },
            },
          },
          4,
        ),
      );
    }
    if (projectsReplies > 0 && sessionsReplies > 0 && grid && !purgeClicked) {
      out.push(choice<Act>({ ui: { op: "open-purge" } }, 3));
    }
    // O `dry_run` do purge: sem ele o dialog de confirmação não abre.
    const dryRun = calls.find(isPurgePost);
    if (dryRun && purgeClicked && !dryRunReplied) {
      out.push(
        choice<Act>({ engine: { call: dryRun.id, part: { json: DRY_RUN_REPORT, status: 200 } } }, 3),
      );
    }
    if (dialog && dryRunReplied) {
      // Os dois caminhos de confirmação: duplo-clique no mesmo tick (a
      // corrida confirmada) e clique simples (o fluxo normal, que leva a
      // invariante dos refetches). O peso maior do simples dá à busca mais
      // rodadas pela invariante — a corrida mascarada encerra a rodada cedo.
      out.push(
        choice<Act>({ ui: { op: "double-confirm" } }, 2),
        choice<Act>({ ui: { op: "confirm" } }, 4),
      );
    }
    // Responde os POSTs de purge em voo (um ou dois — a corrida decide).
    // Só depois do dry_run respondido: antes, o único POST em voo é o
    // próprio dry_run, que tem a resposta certa acima.
    if (dryRunReplied) {
      for (const call of calls.filter(isPurgePost)) {
        out.push(
          choice<Act>({ engine: { call: call.id, part: { json: CONFIRM_REPORT, status: 200 } } }, 2),
        );
      }
    }
    // Os refetches respondem o que o serviço sabe no momento da resposta:
    // antes dos purges resolvidos, a lista pré-escrita; depois, a
    // pós-escrita (sessão 1 purgada). Com o código real os refetches só
    // abrem depois do confirm; com o defeito plantado abrem em voo e
    // recebem a lista pré-escrita — a sessão continua na grade.
    const sessionsRefetch = calls.find(isSessionsGet);
    if (sessionsRefetch && confirmSent && sessionsReplies >= 1) {
      out.push(
        choice<Act>(
          {
            engine: {
              call: sessionsRefetch.id,
              part: {
                json: {
                  page_size: 50,
                  sessions: purgeConfirmReplies > 0 ? [SESSION_2] : [SESSION_1, SESSION_2],
                },
                status: 200,
              },
            },
          },
          3,
        ),
      );
    }
    const projectsRefetch = calls.find(isProjectsGet);
    if (projectsRefetch && confirmSent && projectsReplies >= 1) {
      out.push(
        choice<Act>(
          {
            engine: {
              call: projectsRefetch.id,
              part: {
                json: {
                  projects: [
                    { ...PROJECT, session_count: purgeConfirmReplies > 0 ? 1 : 2 },
                  ],
                },
                status: 200,
              },
            },
          },
          2,
        ),
      );
    }
    return out;
  },
  act(w, a) {
    const whole = a as { engine?: EngineReply; ui?: ActInner };
    if (whole.ui) {
      const inner = whole.ui;
      if (inner.op === "open-purge") w.state.purgeClicked = true;
      if (inner.op === "confirm" || inner.op === "double-confirm") w.state.confirmSent = true;
      w.hosts.ui.send(inner);
      return;
    }
    if (whole.engine) {
      const reply = whole.engine;
      const json = reply.part.json as
        | { dry_run?: boolean; projects?: unknown[]; sessions?: unknown[]; username?: string }
        | undefined;
      if (reply.part.status === 200 && Array.isArray(json?.projects)) w.state.projectsReplies += 1;
      if (reply.part.status === 200 && Array.isArray(json?.sessions)) w.state.sessionsReplies += 1;
      if (reply.part.status === 200 && json?.dry_run === true) w.state.dryRunReplied = true;
      if (reply.part.status === 200 && json?.dry_run === false) w.state.purgeConfirmReplies += 1;
      w.services.engine.reply(reply.call, reply.part);
    }
  },
  check(w) {
    const { dialog, grid, rowCwds } = w.snapshots.ui as Snap;
    const {
      confirmSent,
      dryRunReplied,
      projectsReplies,
      purgeClicked,
      purgeConfirmReplies,
      sessionsReplies,
    } = w.state;
    const calls = w.calls;
    // Alcance: o fluxo até o confirm do purge de fato aconteceu (ação
    // inalcançável passaria vazia).
    if (purgeClicked) {
      assert(
        projectsReplies > 0 && sessionsReplies > 0 && grid,
        "flow-reached-grid",
        `projects=${projectsReplies} sessions=${sessionsReplies} grid=${grid}`,
      );
    }
    if (!confirmSent) return;

    // A corrida, no instante imediato aos cliques (o dialog só fecha depois
    // do purge resolver): os POSTs de purge em voo além do dry_run já
    // respondido. Com a guarda `purgePending` valendo para cliques no mesmo
    // tick, um; vencida pela escrita escalonada do Solid 2, dois.
    if (dialog && dryRunReplied) {
      const pending = calls.filter(isPurgePost);
      // Corrida confirmada por este teste (token no cabeçalho), corrigida:
      // guarda síncrona em `confirmPurge` — um `POST purge {confirm:true}`
      // por diálogo, mesmo com dois cliques no mesmo tick.
      assert(pending.length <= 1, "double-purge-same-tick", `pending=${pending.length}`);
      return;
    }

    // Depois das respostas e dos refetches: a grade reflete a escrita — a
    // sessão purgada saiu.
    if (purgeConfirmReplies > 0 && sessionsReplies >= 2) {
      assert(
        !rowCwds.includes("/tmp/one"),
        "list-reflects-purge",
        `cwds=${JSON.stringify(rowCwds)}`,
      );
    }
  },
});

export function mount(root: HTMLElement, ctx: { urls: Readonly<Record<string, string>> }): void {
  const engineUrl = ctx.urls.engine ?? "";
  const realFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === "string" && /^\/(admin|auth|management|api\/v1)(\/|\?|#|$)/.test(input)) {
      return realFetch(`${engineUrl}${input}`, init);
    }
    return realFetch(input, init);
  };
  // Auth síncrono de fixtures: o guard de rota resolve sem rede na cadeia de
  // tarefas do boot (root de fixtures → telas de management).
  setFixtureAuthMe(FIXTURE_ROOT);
  void ensureTier();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: 5 * 60_000, retry: 0, staleTime: 15_000 } },
  });
  const router = createRouter({ routeTree });
  render(
    () => (
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    ),
    root,
  );
}