// Corrida do polling do compact (candidata 1 do cartão C4): a resposta de um
// poll em voo cruzando a decisão do POST. No mount, `CompactCard` dispara um
// poll (`GET /admin/compact`, geração 0); enquanto ele está em voo, o
// operador abre o dialog e confirma (`POST /admin/compact` → `pollJobDecided`
// sobe a geração). A resposta velha do GET não pode sobrescrever o job novo:
// `pollSucceeded` descarta token de geração velha (`src/lib/admin-api.ts`).
//
// A corrida é explorada nas duas ordens: as duas respostas (POST started e
// GET velho) são oferecidas juntas e o agendador decide qual chega primeiro.
// Com `started` primeiro, o GET velho é descartado pela geração; com o GET
// velho primeiro, o `started` seguinte o sobrescreve. Nas duas ordens o
// estado final é o job novo correndo — um `pollSucceeded` sem a checagem de
// token sobrescreveria o job novo quando o GET velho chega depois.
//
// Teste de componente (padrão da skill `tear`): o card real montado no
// Chromium do tear-browser; o engine é um serviço substituto na borda de
// rede (o `fetch` é reescrito no `mount` para a URL do serviço — a receita
// tear-races para API na mesma origem).
//
// A busca NÃO confirmou corrida no código real: a checagem de token de
// geração em `pollSucceeded` (`src/lib/admin-api.ts`) descarta o GET velho
// nas duas ordens — 200 rodadas verdes sem `knownBug`. O defeito plantado
// (prova de que o teste morde, em cópia `soho mutation-copy`): remover a
// checagem de geração em `pollSucceeded` — a resposta velha do GET
// sobrescreve o job novo e `started-shows-running` falha (log:
// `.tmp/tear/mut-m5-compact-generation.log`). Token do defeito plantado
// (controle negativo; reproduz a falha só com o defeito plantado):
//   npx tear test src/screens/compact-job.tear.tsx --test compact-poll-generation-race \
//     --replay tpbt1_VFBCVAEBuZ_BvOBXct0FAAABAAAAAAAAAQAAAAAAAQIAAAAAAAACAAAAAAAAAQAAAADao06Q
import { assert, choice, env, test, type Choice, type TestAction } from "@anomaly/tear/mbt";
import { browser } from "@anomaly/tear-browser";
import { render } from "@solidjs/web";

import { refreshTier } from "~/lib/auth";
import { CompactCard } from "~/screens/compact-job";

// Jobs dos dois lados da corrida. O job novo (B) é o do POST `started`; o
// job velho (A) é o de outro operador/aba que o GET do mount ainda traz.
const JOB_B = {
  database_bytes_at_start: 1024,
  elapsed_ms: null,
  error: null,
  finished_at: null,
  job_id: "job-b",
  previous_duration_ms: null,
  reclaimable_bytes_at_start: 512,
  report: null,
  started_at: "2026-12-17T00:00:00Z",
  state: "running",
} as const;

const JOB_A = {
  database_bytes_at_start: 2048,
  elapsed_ms: 1500,
  error: null,
  finished_at: "2026-12-16T23:59:00Z",
  job_id: "job-a",
  previous_duration_ms: 1200,
  reclaimable_bytes_at_start: 256,
  report: { bytes_after: 1024, bytes_before: 2048, bytes_reclaimed: 1024 },
  started_at: "2026-12-16T23:58:00Z",
  state: "succeeded",
} as const;

const ROOT_ME = {
  capabilities: { admin: true, normal_read: true, normal_write: true, user_management: true },
  must_change_password: false,
  name: "Root Operator",
  role: "root",
  username: "root",
  via: "session",
} as const;

type ActInner = { op: "open-dialog" } | { op: "confirm" };
type EngineReply = { call: string; part: { json?: unknown; status: number } };
type Act = { ui: ActInner } | { engine: EngineReply } | TestAction;

type Snap = {
  dialog: boolean;
  jobState: "failed" | "none" | "running" | "succeeded";
  runEnabled: boolean;
};

type State = {
  advancedOnce: boolean;
  confirmed: boolean;
  dialogOpened: boolean;
  staleReplied: boolean;
  startedReplied: boolean;
};

type Call = { id: string; method: string; path: string };

const CALL = {
  auth: (calls: readonly Call[]) =>
    calls.some((c) => c.method === "GET" && c.path.startsWith("/auth/")),
  postStarted: (calls: readonly Call[]) =>
    calls.find((c) => c.method === "POST" && c.path.includes("/admin/compact")),
  status: (calls: readonly Call[]) =>
    calls.find((c) => c.method === "GET" && c.path.includes("/admin/status")),
  staleGet: (calls: readonly Call[]) =>
    calls.find((c) => c.method === "GET" && c.path.includes("/admin/compact")),
};

export const ui = browser<void, ActInner, Snap>({
  build: "vite",
  act: (page, a: ActInner) => {
    if (a.op === "open-dialog") {
      return page.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll("button"));
        const run = buttons.find((b) => (b.textContent ?? "").includes("Run"));
        run?.click();
      });
    }
    return page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const confirm = buttons.find((b) =>
        (b.textContent ?? "").includes("Take the exclusive lock"),
      );
      confirm?.click();
    });
  },
  observe: (page) =>
    page.evaluate(() => {
      const panel = document.querySelector('[data-testid="compact-job"]');
      const text = panel?.textContent ?? "";
      const runButton = Array.from(document.querySelectorAll("button")).find((b) =>
        (b.textContent ?? "").includes("Run"),
      );
      return {
        dialog: document.querySelector('[role="dialog"]') !== null,
        jobState: text.includes("Compacting")
          ? "running"
          : text.includes("Compaction finished")
            ? "succeeded"
            : text.includes("Compaction failed")
              ? "failed"
              : "none",
        runEnabled: runButton != null && !runButton.hasAttribute("disabled"),
      } satisfies Snap;
    }),
});

// O `fetch` da página vai para a mesma origem do app (receita tear-races: a
// API está embutida nas URLs relativas); o rewrite no mount leva as rotas de
// API para o serviço substituto antes de qualquer request do app.

export default test<Act, State, { ui: typeof ui }>({
  id: "compact-poll-generation-race",
  maxSteps: 16,
  hosts: { ui },
  services: ["engine"],
  // A busca só prova a corrida se os dois lados dela acontecem: exige que ao
  // menos 5% das rodadas cheguem às duas respostas (POST started + GET
  // velho) — abaixo disso o teste passaria por vaziação.
  cover: { "race-both-replies": 5 },
  state: () => ({
    advancedOnce: false,
    confirmed: false,
    dialogOpened: false,
    staleReplied: false,
    startedReplied: false,
  }),
  choices(w): Choice<Act>[] {
    // `w.snapshots.ui` tipado via cast: o `BrowserHost` não declara
    // `snapshotType` (ver o comentário no `popover.tear.tsx`).
    const { dialog, runEnabled } = w.snapshots.ui as Snap;
    const { advancedOnce, confirmed, dialogOpened, staleReplied, startedReplied } = w.state;
    const calls = w.calls;
    const out: Choice<Act>[] = [];

    // Setup: responde o `/auth/me` (tier root) para o botão de executar
    // habilitar. O GET do poll do mount fica em voo de propósito — é a
    // resposta velha da corrida.
    const authOpen = CALL.auth(calls);
    if (authOpen && !startedReplied) {
      const call = calls.find((c) => c.method === "GET" && c.path.startsWith("/auth/"));
      if (call) {
        out.push(
          choice<Act>(
            { engine: { call: call.id, part: { json: ROOT_ME, status: 200 } } },
            4,
          ),
        );
      }
    }

    if (!dialogOpened && runEnabled && !dialog) {
      out.push(choice<Act>({ ui: { op: "open-dialog" } }, 4));
    }
    if (dialogOpened && !dialog && runEnabled) {
      // Dialog fechado sem confirmar: reabrir (o tape pode ter fechado).
      // Só com o botão habilitado — clicar em botão desabilitado seria um
      // no-op que queima passos sem explorar nada.
      out.push(choice<Act>({ ui: { op: "open-dialog" } }, 2));
    }
    if (dialog && !confirmed) {
      const status = CALL.status(calls);
      if (status) {
        out.push(
          choice<Act>({ engine: { call: status.id, part: { json: {}, status: 200 } } }),
        );
      }
      out.push(choice<Act>({ ui: { op: "confirm" } }, 3));
    }
    if (confirmed) {
      const post = CALL.postStarted(calls);
      if (post && !startedReplied) {
        out.push(choice<Act>({ engine: { call: post.id, part: { json: JOB_B, status: 202 } } }, 3));
      }
      // A resposta velha do GET do mount, na geração anterior ao POST: a
      // corrida explora as duas ordens de chegada — as duas respostas são
      // oferecidas enquanto nenhuma foi dada, e a que falta continua
      // oferecida depois (com peso maior, para a ordem started→stale não
      // ficar sem caminho).
      const stale = CALL.staleGet(calls);
      if (stale && !staleReplied) {
        out.push(
          choice<Act>(
            { engine: { call: stale.id, part: { json: JOB_A, status: 200 } } },
            startedReplied ? 3 : 1,
          ),
        );
      }
    }
    // Depois das duas respostas: avança o relógio virtual até o próximo poll
    // (3 s do agendador) e mostra que a cadeia de polling continua com o job
    // novo — o GET seguinte já pertence à geração do POST.
    if (startedReplied && staleReplied && !advancedOnce) {
      out.push(choice<Act>(env.advance(3_000), 2));
    }
    const staleGetOpen = CALL.staleGet(calls);
    if (advancedOnce && staleGetOpen) {
      out.push(
        choice<Act>({ engine: { call: staleGetOpen.id, part: { json: JOB_B, status: 200 } } }, 3),
      );
    }
    return out;
  },
  act(w, a) {
    const whole = a as { engine?: EngineReply; env?: { by?: number }; ui?: ActInner };
    if (whole.ui) {
      const inner = whole.ui;
      if (inner.op === "open-dialog") w.state.dialogOpened = true;
      if (inner.op === "confirm") w.state.confirmed = true;
      w.hosts.ui.send(inner);
      return;
    }
    if (whole.engine) {
      const reply = whole.engine;
      const job = reply.part.json as { job_id?: string } | undefined;
      if (job?.job_id === "job-b" && reply.part.status === 202) w.state.startedReplied = true;
      if (job?.job_id === "job-a") w.state.staleReplied = true;
      w.services.engine.reply(reply.call, reply.part);
      return;
    }
    const change = whole.env;
    if (change && typeof change.by === "number") {
      w.state.advancedOnce = true;
      w.env.advance(change.by);
    }
  },
  check(w) {
    const { dialog, jobState } = w.snapshots.ui as Snap;
    const { confirmed, dialogOpened, startedReplied, staleReplied } = w.state;
    // Alcance: o fluxo até o POST de fato aconteceu (ação inalcançável
    // passaria vazia).
    if (startedReplied || staleReplied) {
      assert(dialogOpened && confirmed, "flow-reached-post", `opened=${dialogOpened} confirmed=${confirmed}`);
    }
    if (startedReplied && staleReplied) {
      w.collect("race-both-replies");
    }
    if (!startedReplied) return;
    // O job novo está no ar: o painel existe e mostra `running`.
    assert(
      jobState === "running",
      "started-shows-running",
      `jobState=${jobState} dialog=${dialog}`,
    );
    if (staleReplied) {
      // A corrida: a resposta do GET velho (geração anterior ao POST) não
      // pode sobrescrever o job novo — o painel continua no job B correndo.
      assert(
        jobState === "running",
        "stale-get-does-not-override",
        `jobState=${jobState} (job A succeeded sobrescreveu o job B?)`,
      );
    }
  },
});

export function mount(root: HTMLElement, ctx: { urls: Readonly<Record<string, string>> }): void {
  const engineUrl = ctx.urls.engine ?? "";
  const realFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (
      typeof input === "string" &&
      /^\/(admin|auth|management|api\/v1)(\/|\?|#|$)/.test(input)
    ) {
      return realFetch(`${engineUrl}${input}`, init);
    }
    return realFetch(input, init);
  };
  // O tier da tela vem do bootstrap do app; no teste de componente o seam é
  // a API exportada de auth (o app chama `refreshTier` ao montar a árvore).
  void refreshTier();
  render(() => <CompactCard />, root);
}