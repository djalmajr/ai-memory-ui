import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// F4 (rodada 2): o efeito de retenção lê a chave no `compute`, não no
// `apply`. O Solid 2 dev avisa a cada chegada de dado quando o `apply` lê um
// valor reativo direto: `[STRICT_READ_UNTRACKED] Reactive value read directly
// in an effect callback will not update` (a revisão contou 11 ocorrências no
// fluxo do `fixr1-held-scope` antes da correção).
//
// O teste monta cada uma das 5 telas com o dado do projeto A, troca para o
// projeto B (a chave da retenção muda; o `compute` rastreado recalcula) e
// deixa o dado de B chegar — o `apply` roda em cada chegada. Sem o `key` no
// `compute` (mutante: leitura da chave de volta no `apply`), o warning
// dispararia e este teste falha.

type QueryAnswer = { data?: unknown; pending?: boolean };

const h = vi.hoisted(() => ({
  responder: null as null | ((queryKey: readonly unknown[]) => QueryAnswer),
}));

// O mock reproduz o contrato v5 do wrapper `~/lib/query` (`data` é
// `undefined` até o sucesso) e faz a chave ser um memo sobre a fábrica: props
// reativas recalculam a chave e o mock responde a chave nova — a mesma
// reatividade que o solid-query real dá à troca de queryKey (mesmo mecanismo
// do `fixr1-held-scope`).
vi.mock("~/lib/query", async () => {
  const { createMemo } = await import("solid-js");
  return {
    useQuery: (factory: () => Record<string, unknown>) => {
      const cfg = createMemo(factory);
      const refetch = vi.fn(async () => undefined);
      const read = () => {
        const c = cfg();
        if (c.enabled === false) return { data: undefined, isError: false, isPending: false };
        const answer = h.responder?.(c.queryKey as readonly unknown[]);
        if (!answer || answer.pending) {
          return { data: undefined, isError: false, isPending: true };
        }
        return { data: answer.data, isError: false, isPending: false };
      };
      return {
        get data() {
          return read().data;
        },
        get isError() {
          return read().isError;
        },
        get isPending() {
          return read().isPending;
        },
        get isFetching() {
          return false;
        },
        refetch,
      };
    },
    useInvalidate: () => vi.fn(),
  };
});

vi.mock("~/lib/auth", () => ({
  authMe: () => ({ username: "ana" }),
  canAdminWrite: () => true,
  canMutate: () => true,
  isAdminTier: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { MySessionsScreen } from "./my-sessions";
import { ScopeHandoffsScreen } from "./scope-handoffs";
import { ScopeMessagesScreen } from "./scope-messages";
import { ScopePendingScreen } from "./scope-pending";
import { ScopeSessionsScreen } from "./scope-sessions";

// jsdom não tem ResizeObserver, que a ScrollArea/grade usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
} as unknown as typeof IntersectionObserver;
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () {
  return null;
};
Element.prototype.setPointerCapture ??= function () {};
Element.prototype.releasePointerCapture ??= function () {};
Element.prototype.hasPointerCapture ??= function () {
  return false;
};
Element.prototype.getAnimations ??= function () {
  return [];
};
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= function () {
  return [];
};
Element.prototype.animate ??= function () {
  return { finished: Promise.resolve(), cancel() {} } as unknown as Animation;
};

const tick = () => new Promise((r) => setTimeout(r, 0));
async function flush(times = 6): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

async function mount(make: () => JSX.Element): Promise<void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(make, host);
  await flush();
}

const HANDOFF_A = {
  accepted_at: null,
  accepted_by: null,
  agent: "claude-code",
  at: "2026-12-01T07:00:00Z",
  files_touched: [],
  id: "h-handoff-projA",
  owner: "user:root",
  redacted: false,
  state: "open",
  summary: "resumo handoff projeto A",
};

const PROPOSAL_A = {
  confidence: 0.9,
  decided_at: null,
  id: "prop-projA",
  kind: "semantic",
  operation: "update",
  project_id: "pA",
  run_id: "runA",
  staged_at: 1,
  status: "pending",
  target_path: "notes/projA.md",
  title: "Proposta do projeto A",
  workspace_id: "wsA",
};

const SESSION_A = {
  actor_user: "user:root",
  agent_kind: "claude-code",
  started_at: "2026-12-01T07:00:00Z",
  ended_at: null,
  observation_count: 1,
  session_id: "sessaaaaaaa00000000000000000000000000000000000000000000000000",
};

const MESSAGE_A = {
  body: "corpo A",
  created_at: "2026-12-01T07:00:00Z",
  from_agent: "claude-code",
  from_owner_user: null,
  from_project_id: "projA",
  from_workspace_id: "wsA",
  id: "msg-projA",
  state: "pending",
  subject: "Assunto do projeto A",
};

const MY_SESSION_A = {
  session_id: "sessaaaaaaa00000000000000000000000000000000000000000000000000",
  agent_kind: "claude-code",
  cwd: "/tmp/projA-cwd-marker",
  ended_at: null,
  observation_count: 1,
  actor_user: "user:root",
  started_at: "2026-12-01T07:00:00Z",
};

const MY_SESSION_B = {
  ...MY_SESSION_A,
  cwd: "/tmp/projB-cwd-marker",
  session_id: "sessbbbbbbb00000000000000000000000000000000000000000000000000",
};

const PROJECT_A = {
  open_session_count: 0,
  observation_count: 1,
  page_count: 1,
  project_id: "pidA",
  project_name: "projA",
  session_count: 1,
  workspace_id: "widA",
  workspace_name: "wsA",
};

const PROJECT_B = {
  open_session_count: 0,
  observation_count: 0,
  page_count: 0,
  project_id: "pidB",
  project_name: "projB",
  session_count: 0,
  workspace_id: "widA",
  workspace_name: "wsA",
};

/**
 * Monta a tela, roda o fluxo e afirma que nenhum warning
 * `STRICT_READ_UNTRACKED` disparou (o `apply` do efeito de retenção não lê
 * valor reativo direto). O controle: com a chave lida no `apply` (mutante),
 * as chegadas de dado disparam o warning e o teste falha.
 */
async function expectNoStrictRead(make: () => JSX.Element, flow: () => Promise<void>): Promise<void> {
  const warn = vi.spyOn(console, "warn");
  try {
    await mount(make);
    await flow();
  } finally {
    const strict = warn.mock.calls.filter(([message]) =>
      String(message).includes("STRICT_READ_UNTRACKED"),
    );
    expect(strict, "nenhum STRICT_READ_UNTRACKED no fluxo de retenção").toEqual([]);
    warn.mockRestore();
  }
}

afterEach(() => {
  document.body.innerHTML = "";
  h.responder = null;
  vi.clearAllMocks();
});

describe("F4 (rodada 2): o efeito de retenção não lê a chave no apply", () => {
  it("scope-handoffs: dado do projeto A e troca para B sem warning", async () => {
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "api" && k[1] === "handoffs") {
        return k[3] === "projB" ? { data: { handoffs: [] } } : { data: { handoffs: [HANDOFF_A] } };
      }
      return { data: [] };
    };
    const [project, setProject] = createSignal("projA");
    await expectNoStrictRead(
      () => <ScopeHandoffsScreen onQueryChange={() => {}} project={project()} workspace="wsA" />,
      async () => {
        setProject("projB");
        await flush();
      },
    );
  });

  it("scope-pending: dado do projeto A e troca para B sem warning", async () => {
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "admin" && k[1] === "pending-writes") {
        return k[3] === "projB" ? { data: [] } : { data: [PROPOSAL_A] };
      }
      return { data: [] };
    };
    const [project, setProject] = createSignal("projA");
    await expectNoStrictRead(
      () => <ScopePendingScreen onQueryChange={() => {}} project={project()} workspace="wsA" />,
      async () => {
        setProject("projB");
        await flush();
      },
    );
  });

  it("scope-sessions: dado do projeto A e troca para B sem warning", async () => {
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "api" && k[1] === "sessions") {
        return k[3] === "projB" ? { data: { sessions: [], total: 0 } } : { data: { sessions: [SESSION_A], total: 1 } };
      }
      return { data: [] };
    };
    const [project, setProject] = createSignal("projA");
    await expectNoStrictRead(
      () => <ScopeSessionsScreen onQueryChange={() => {}} project={project()} workspace="wsA" />,
      async () => {
        setProject("projB");
        await flush();
      },
    );
  });

  it("scope-messages: dado do projeto A e troca para B sem warning", async () => {
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "admin" && k[1] === "messages") {
        return k[3] === "projB" ? { data: [] } : { data: [MESSAGE_A] };
      }
      return { data: [] };
    };
    const [project, setProject] = createSignal("projA");
    await expectNoStrictRead(
      () => (
        <ScopeMessagesScreen
          onQueryChange={() => {}}
          onTabChange={() => {}}
          project={project()}
          workspace="wsA"
        />
      ),
      async () => {
        setProject("projB");
        await flush();
      },
    );
  });

  it("my-sessions: sessões do projeto A e troca no seletor para B sem warning", async () => {
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "management" && k[1] === "projects") return { data: [PROJECT_A, PROJECT_B] };
      if (k[0] === "management" && k[1] === "sessions") {
        return k[2]?.includes("pidB")
          ? { data: { sessions: [MY_SESSION_B], page_size: 50 } }
          : { data: { sessions: [MY_SESSION_A], page_size: 50 } };
      }
      return { data: [] };
    };
    await expectNoStrictRead(() => <MySessionsScreen onQueryChange={() => {}} />, async () => {
      // O seletor de projeto escolhe o projeto B: a chave da retenção muda e
      // o dado de B chega — o `apply` roda de novo.
      document.getElementById("my-sessions-project")?.click();
      await tick();
      const option = document.getElementById("my-sessions-project-option-1");
      expect(option, "a opção do projeto B existe no seletor").not.toBeNull();
      option?.click();
      await flush();
    });
  });
});