import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";

// Regressões do grupo 3 do brief A2 — estados vazios com filtro:
//
// - vazio com busca/filtro ativo não afirma ausência de dados (r4-F3, r6b-F4,
//   r10-F1/F2, r12-F12, J3-F1, J5-F3, J11-F3, J11-F14): wiki, /my-sessions,
//   /backups mostram o `emptyFiltered` (título `table_no_results`).
// - "neste período" só aparece quando o Período não é "Tudo" (J1-F3, J1-F5).
// - a aba Enviadas vazia tem texto próprio (r1-F4, J11-F5).
//
// O mutante deste grupo é o `emptyFiltered` deixar de ser passado (a grade
// volta ao vazio de verdade com busca ativa): o primeiro `it` de cada tela
// falha porque o texto passa a afirmar a ausência dos dados.

const state = vi.hoisted(() => ({
  checkpoints: [] as Array<Record<string, unknown>>,
  messages: [] as Array<Record<string, unknown>>,
  mySessions: [] as Array<Record<string, unknown>>,
  pages: [] as Array<Record<string, unknown>>,
  projects: [] as Array<Record<string, unknown>>,
  sessionsByAgent: [] as Array<Record<string, unknown>>,
}));

vi.mock("~/lib/api", () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(message: string, status = 500) {
      super(message);
      this.status = status;
    }
  },
  listPages: vi.fn(async () => state.pages),
}));

vi.mock("~/lib/admin-api", () => ({
  adminCancelMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminBackup: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminCheckpoints: vi.fn(async () => state.checkpoints),
  adminMessages: vi.fn(async () => state.messages),
  adminPendingWrites: vi.fn(async () => []),
  adminPopMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminProjects: vi.fn(async () => state.projects),
  adminSendMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminSessionsByAgent: vi.fn(async () => state.sessionsByAgent),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  isAdminTier: () => true,
  canAdminWrite: () => true,
  tier: () => "root",
}));

vi.mock("~/lib/management-api", () => ({
  isManagementRouteMissing: () => false,
  myProjects: vi.fn(async () => [
    {
      open_session_count: 0,
      observation_count: 0,
      project_id: "p-1",
      project_name: "proj-1",
      session_count: 0,
      workspace_id: "w-1",
      workspace_name: "ws-1",
    },
  ]),
  mySessionObservations: vi.fn(async () => {
    throw new Error("not used");
  }),
  mySessions: vi.fn(async () => ({ sessions: state.mySessions })),
  purgeMySession: vi.fn(async () => {
    throw new Error("not used");
  }),
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

// A célula da Wiki usa `Link`.
vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: unknown; class?: string }) => (
    <a class={props.class}>{props.children as never}</a>
  ),
}));

import { BackupsScreen } from "./backups";
import { MySessionsScreen } from "./my-sessions";
import { ScopeMessagesScreen } from "./scope-messages";
import { ScopeWikiScreen } from "./scope-wiki";
import { SessionsByAgentScreen } from "./sessions-by-agent";

// jsdom não tem ResizeObserver, que a ScrollArea usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

// jsdom não tem IntersectionObserver, que o rastreador de posição do
// @dnd-kit/dom usa durante o arrasto.
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
} as unknown as typeof IntersectionObserver;

// jsdom não implementa elementFromPoint; o Scroller do @dnd-kit/dom o usa.
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () {
  return null;
};

// jsdom (29) não implementa a API de captura de ponteiro; a alça de
// ordenação chama setPointerCapture no pointerdown.
Element.prototype.setPointerCapture ??= function () {};
Element.prototype.releasePointerCapture ??= function () {};
Element.prototype.hasPointerCapture ??= function () {
  return false;
};

// jsdom não tem Web Animations; o @dnd-kit/dom usa getAnimations/animate.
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
async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

function mount(screen: () => ReturnType<typeof ScopeWikiScreen>) {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: 0, retry: false, staleTime: 0 } },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        {screen()}
      </QueryClientProvider>
    ),
    host,
  );
  return { dispose, host };
}

const FILTERED_EMPTY = "No results for the filter.";

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("scope-wiki-page-list: busca sem resultado não afirma que o projeto não tem páginas", () => {
  it("com páginas carregadas e busca sem casamento mostra o vazio filtrado", async () => {
    state.pages = [
      {
        kind: "note",
        path: "notes/smart-city.md",
        tier: "core",
        title: "Smart City",
        updated_at: "2026-05-20T14:30:00Z",
      },
    ];
    const { dispose, host } = mount(() => (
      <ScopeWikiScreen onQueryChange={() => {}} project="p" query="zzz" workspace="w" />
    ));
    await flush();
    expect(host.textContent, "vazio filtrado (r4-F3/J5-F3/J11-F3)").toContain(FILTERED_EMPTY);
    expect(
      host.textContent,
      "não afirma que o projeto não tem páginas",
    ).not.toContain("This project has no pages yet.");
    dispose();
  });
});

describe("account/my-sessions-filter-and-delete: busca sem resultado mostra o vazio filtrado", () => {
  it("com sessões carregadas e busca sem casamento não afirma 'No sessions in this scope.'", async () => {
    state.mySessions = [
      {
        agent_kind: "claude-code",
        actor_user: null,
        cwd: "/tmp/x",
        ended_at: "2026-12-17T10:00:00Z",
        observation_count: 1,
        session_id: "s-1",
        started_at: "2026-12-17T09:00:00Z",
      },
    ];
    const { dispose, host } = mount(() => <MySessionsScreen onQueryChange={() => {}} query="zzz" />);
    await flush();
    expect(host.textContent, "a grade montou com a busca ativa").toContain(FILTERED_EMPTY);
    expect(host.textContent, "não afirma inexistência (r10-F2)").not.toContain(
      "No sessions in this scope.",
    );
    dispose();
  });
});

describe("admin/backups-checkpoints: busca sem resultado não afirma que o wiki não tem commits", () => {
  it("com commits listados e busca sem casamento mostra o vazio filtrado", async () => {
    state.checkpoints = [
      { oid: "a".repeat(40), short_oid: "aaaaaaa", summary: "seed page", time: 1_700_000_000 },
      { oid: "b".repeat(40), short_oid: "bbbbbbb", summary: "write page", time: 1_700_000_100 },
    ];
    const { dispose, host } = mount(() => <BackupsScreen onQueryChange={() => {}} query="zzz" />);
    await flush();
    expect(host.textContent, "vazio filtrado (J3-F1/J6-F6/J9-F2)").toContain(FILTERED_EMPTY);
    expect(host.textContent, "não afirma ausência de commits").not.toContain(
      "The wiki has no commits yet.",
    );
    dispose();
  });
});

describe("admin/sessions-by-agent-period: com Período Tudo o vazio não fala em período", () => {
  it("period=0 (Tudo) mostra o vazio sem 'neste período' (J1-F5/J11-F14)", async () => {
    state.projects = [{ project_name: "proj-1", workspace_name: "ws-1" }];
    state.sessionsByAgent = [];
    const { dispose, host } = mount(() => (
      <SessionsByAgentScreen onPeriodChange={() => {}} onQueryChange={() => {}} period="0" query="" />
    ));
    await flush();
    expect(host.textContent, "vazio de Tudo sem menção a período").toContain(
      "No agents have sessions.",
    );
    expect(host.textContent, "não fala em período").not.toContain("in this period");
    dispose();
  });

  it("com o período padrão o vazio continua falando em período", async () => {
    state.projects = [{ project_name: "proj-1", workspace_name: "ws-1" }];
    state.sessionsByAgent = [];
    const { dispose, host } = mount(() => (
      <SessionsByAgentScreen onPeriodChange={() => {}} onQueryChange={() => {}} query="" />
    ));
    await flush();
    expect(host.textContent, "vazio com período ativo").toContain(
      "No agents have sessions in this period.",
    );
    dispose();
  });
});

describe("scope/scope-messages-inbox-outbox: a aba Enviadas vazia tem texto próprio", () => {
  it("Enviadas vazia mostra 'No sent messages.'; a entrada mantém o texto de pendentes", async () => {
    state.messages = [];
    const outbox = mount(() => (
      <ScopeMessagesScreen
        onQueryChange={() => {}}
        onTabChange={() => {}}
        project="p"
        tab="outbox"
        workspace="w"
      />
    ));
    await flush();
    expect(outbox.host.textContent, "texto da Enviadas (r1-F4/J11-F5)").toContain(
      "No sent messages.",
    );
    expect(outbox.host.textContent, "não usa o texto da entrada").not.toContain(
      "No pending messages.",
    );
    outbox.dispose();

    const inbox = mount(() => (
      <ScopeMessagesScreen
        onQueryChange={() => {}}
        onTabChange={() => {}}
        project="p"
        workspace="w"
      />
    ));
    await flush();
    expect(inbox.host.textContent, "entrada mantém o texto de pendentes").toContain(
      "No pending messages.",
    );
    expect(inbox.host.textContent).not.toContain("No sent messages.");
    inbox.dispose();
  });
});