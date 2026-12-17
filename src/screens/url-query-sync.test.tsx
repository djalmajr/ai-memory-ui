import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";

// Regressões do grupo 1 do brief A2 — busca na URL (`?q=`):
//
// - `scope-wiki-page-list` (r7-F1…F8): a tela lê o `?q=` (prop `query` — a
//   rota valida e passa o parâmetro), a digitação espelha via
//   `onQueryChange` (a rota escreve com `replace`, sem entrada no histórico)
//   e o "Reset"/Limpar notifica a busca vazia — a rota remove o parâmetro.
//   O mutante deste grupo é o `onQueryChange` do DataGrid deixar de anunciar
//   a digitação/Limpar: os dois `it` de espelhamento falham.
// - `scope-sessions-include-open` (r3-F9): a busca alcança a coluna Agente
//   (antes só a coluna id declarava `search`).
//
// A borda de roteamento (validateSearch + navigate com replace) é a glue das
// rotas; o `validateSearch` da Wiki é testado direto no módulo da rota.

const state = vi.hoisted(() => ({
  pages: [] as Array<Record<string, unknown>>,
  sessions: [] as Array<Record<string, unknown>>,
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
  adminMoveSession: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminPendingWrites: vi.fn(async () => []),
  adminPurgeSession: vi.fn(async () => {
    throw new Error("not used");
  }),
}));

vi.mock("~/lib/auth", () => ({
  isAdminTier: () => false,
  canAdminWrite: () => true,
  tier: () => "admin",
}));

vi.mock("~/lib/scope-api", () => ({
  HANDOFF_STATES: ["open", "accepted", "expired"],
  OBSERVATION_KINDS: [],
  labelIdentityKey: (value: string | null | undefined) => value ?? "",
  listSessionObservations: vi.fn(async () => {
    throw new Error("not used");
  }),
  listSessions: vi.fn(async () => ({ sessions: state.sessions })),
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

// A célula da Wiki usa `Link` e o módulo da rota usa `createFileRoute` —
// mock mínimo para o jsdom (o roteador real vive no app/e2e). O mock do
// `createFileRoute` devolve o objeto com `options`, por onde o teste lê o
// `validateSearch` declarado na rota.
vi.mock("@tanstack/solid-router", async (importOriginal) => {
  // A-F1: o módulo da rota importa `~/lib/search-params`, que usa
  // `stringifySearchWith` do roteador real — o mock preserva os
  // exports reais e sobrescreve só o que o jsdom não precisa.
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,

  Link: (props: { children?: unknown; class?: string }) => (
    <a class={props.class}>{props.children as never}</a>
  ),
  createFileRoute:
    (path: string) => (options: Record<string, unknown>) => ({
      options: { ...options, id: path },
    }),
  };
});

import { Route as WikiRoute } from "~/routes/s.$workspace.$project.index";
import { ScopeSessionsScreen } from "./scope-sessions";
import { ScopeWikiScreen } from "./scope-wiki";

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

const toolbar = (host: HTMLElement) => host.querySelector('[role="toolbar"]')!;

const rowCount = (host: HTMLElement) => host.querySelectorAll("tbody tr").length;

const firstRowText = (host: HTMLElement) => host.querySelector("tbody tr")?.textContent ?? "";

function setSearch(host: HTMLElement, value: string) {
  const input = host.querySelector<HTMLInputElement>('input[placeholder="Search…"]');
  expect(input, "campo de busca").toBeTruthy();
  input!.value = value;
  input!.dispatchEvent(new Event("input", { bubbles: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("scope-wiki-page-list: o ?q= de ida e volta e o Limpar removem o parâmetro", () => {
  it("a busca vem da URL, digitar espelha e o Reset limpa (a rota remove o ?q=)", async () => {
    state.pages = [
      {
        kind: "note",
        path: "notes/smart-city.md",
        tier: "core",
        title: "Smart City",
        updated_at: "2026-05-20T14:30:00Z",
      },
      {
        kind: "rule",
        path: "other.md",
        tier: "core",
        title: "Other",
        updated_at: "2026-05-21T14:30:00Z",
      },
    ];
    const changes: string[] = [];
    const { dispose, host } = mount(() => (
      <ScopeWikiScreen onQueryChange={(q) => changes.push(q)} project="p" query="smart" workspace="w" />
    ));
    await flush();

    const input = host.querySelector<HTMLInputElement>("input")!;
    expect(input.value, "a busca pré-preenche com o ?q=").toBe("smart");
    expect(rowCount(host), "a busca filtra as páginas").toBe(1);

    setSearch(host, "zzz");
    await flush();
    expect(changes, "digitar espelha na URL (a rota escreve com replace)").toContain("zzz");

    // O "Reset" (Limpar) notifica a busca vazia — a rota remove o parâmetro
    // (r7-F1: antes o `?q=` sobrevivia ao Limpar e reaplicava no reload).
    const reset = Array.from(toolbar(host).querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Reset"),
    );
    expect(reset, "botão Reset visível com busca ativa").toBeTruthy();
    reset!.click();
    await flush();
    expect(changes, "Reset limpa a busca (a rota remove o ?q=)").toContain("");
    expect(input.value, "campo vazio após o Reset").toBe("");
    dispose();
  });

  it("a rota da Wiki declara q no validateSearch (decisão 1 do brief)", () => {
    const options = WikiRoute.options as {
      validateSearch?: (search: Record<string, unknown>) => unknown;
    };
    expect(options.validateSearch, "validateSearch declarado na rota").toBeTypeOf("function");
    expect(options.validateSearch!({ q: "semeada" })).toEqual({ q: "semeada" });
    expect(options.validateSearch!({ q: "" })).toEqual({});
    expect(options.validateSearch!({})).toEqual({});
  });
});

describe("scope-sessions-include-open: a busca alcança a coluna Agente (r3-F9)", () => {
  it("buscar por parte do nome do agente filtra as linhas", async () => {
    state.sessions = [
      {
        agent_kind: "claude-code",
        actor_user: null,
        cwd: null,
        ended_at: "2026-12-17T10:00:00Z",
        observation_count: 1,
        session_id: "aaaaaaaa-0000-0000-0000-000000000000",
        started_at: "2026-12-17T09:00:00Z",
      },
      {
        agent_kind: "codex",
        actor_user: null,
        cwd: null,
        ended_at: null,
        observation_count: 0,
        session_id: "bbbbbbbb-1111-1111-1111-111111111111",
        started_at: "2026-12-17T09:30:00Z",
      },
    ];
    const changes: string[] = [];
    const { dispose, host } = mount(() => (
      <ScopeSessionsScreen
        onQueryChange={(q) => changes.push(q)}
        project="p"
        query=""
        workspace="w"
      />
    ));
    await flush();
    expect(rowCount(host), "as duas sessões listam").toBe(2);

    setSearch(host, "claude");
    await flush();
    expect(rowCount(host), "a busca alcança a coluna Agente").toBe(1);
    expect(firstRowText(host)).toContain("claude-code");
    expect(changes, "a digitação espelha na URL").toContain("claude");
    dispose();
  });
});