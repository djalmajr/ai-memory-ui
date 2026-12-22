import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";

if (!HTMLElement.prototype.showPopover) {
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
  HTMLElement.prototype.hidePopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
}
Object.defineProperty(HTMLElement.prototype, "checkVisibility", {
  configurable: true,
  value: () => true,
});
import { afterEach, describe, expect, it, vi } from "vitest";

// or35 (F6 rodada 4): a ordem do OR de retenção em `scope-sessions.tsx`.
//
// A correção da rodada 3 (cartão de propostas, `scope-pending.tsx`) inverteu a
// condição do `Show` da grade para ler a retenção ANTES do projection:
// `(heldForScope() !== undefined || list$.data !== undefined)`. Ler
// `list$.data` — o nó do projection de `~/lib/query` — numa condição de `Show`
// montada na troca de chave prendia o commit do filho keyed numa transição do
// Solid 2 que nunca soltava. A mesma inversão foi aplicada preventivamente nas
// quatro telas abaixo; este arquivo discrimina a de `scope-sessions` (o painel
// de observações é o filho keyed montado pela seleção da linha).
//
// Camada de consulta REAL (`~/lib/query` + QueryClient com os defaults de
// produção de `src/index.tsx`), como em `fixr3-pending-card.test.tsx`: os mocks
// de `useQuery` dos outros testes são síncronos e não exercitavam o caminho.
// A sequência é a fronteira da classe: carga inicial (retenção definida para a
// chave), troca de chave da consulta ("incluir abertas" — o `queryKey` muda, e
// o teste confere que a chave nova foi consultada), e o toque na linha DENTRO
// da transição: a resposta da chave nova fica segura até depois do toque, e a
// linha que se toca é a retida.
//
// Com a ordem atual o painel monta; com a ordem antiga (`list$.data` primeiro)
// o `<aside role="dialog">` nunca entra no DOM.

const h = vi.hoisted(() => ({
  sessions: [] as Array<Record<string, unknown>>,
  calls: [] as string[],
  gate: undefined as Promise<void> | undefined,
}));

vi.mock("~/lib/scope-api", () => ({
  OBSERVATION_KINDS: ["user-prompt", "pre-tool-use", "post-tool-use"],
  labelIdentityKey: (value: string | null | undefined) => value ?? "",
  listSessionObservations: vi.fn(async () => ({
    elided_other_scope: 0,
    observations: [],
    total: 0,
  })),
  listSessions: vi.fn(async (_ws: string, _proj: string, options: { include_open?: boolean }) => {
    h.calls.push(`list:${options.include_open ? "open" : "closed"}`);
    if (options.include_open && h.gate) await h.gate;
    return { sessions: h.sessions };
  }),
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

vi.mock("~/lib/api", () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(message: string, status = 500) {
      super(message);
      this.status = status;
    }
  },
}));

vi.mock("~/lib/auth", () => ({
  canAdminWrite: () => true,
  isAdminTier: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { ScopeSessionsScreen } from "./scope-sessions";

// jsdom não tem ResizeObserver/IntersectionObserver, que a ScrollArea/grade e
// o @dnd-kit/dom usam (mesmo conjunto de `fixr3-pending-card.test.tsx`).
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

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function flush(times = 10): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}
async function until(predicate: () => boolean, label: string, timeoutMs = 3000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`until: prazo estourado — ${label}`);
    await tick();
  }
}

function makeClient(): QueryClient {
  // Os defaults de produção (`src/index.tsx`).
  return new QueryClient({
    defaultOptions: { queries: { gcTime: 5 * 60 * 1000, retry: 1, staleTime: 15 * 1000 } },
  });
}

async function mountScreen(client: QueryClient = makeClient()) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        <ScopeSessionsScreen project="projA" workspace="wsA" />
      </QueryClientProvider>
    ),
    host,
  );
  return { dispose, host };
}

function session(id: string): Record<string, unknown> {
  return {
    agent_kind: "claude-code",
    actor_user: null,
    cwd: "/tmp/x",
    ended_at: null,
    observation_count: 1,
    session_id: id,
    started_at: "2026-12-17T09:00:00Z",
  };
}

function rowById(id: string, host: HTMLElement): HTMLElement {
  const row = Array.from(host.querySelectorAll<HTMLElement>("tbody tr")).find((element) =>
    element.textContent?.includes(id.slice(0, 8)),
  );
  expect(row, `linha ${id}`).toBeTruthy();
  return row!;
}

function includeOpenCheckbox(host: HTMLElement): HTMLButtonElement {
  const input = host.querySelector<HTMLButtonElement>('[role="checkbox"]');
  expect(input, "checkbox incluir abertas").toBeTruthy();
  return input!;
}

afterEach(() => {
  document.body.innerHTML = "";
  h.sessions = [];
  h.calls = [];
  h.gate = undefined;
  vi.clearAllMocks();
});

describe("or35: o painel de observações monta depois da troca de chave com a retenção definida", () => {
  it("incluir abertas (chave nova) e tocar a linha — o painel monta", async () => {
    h.sessions = [session("sess-aaaaaaa1")];
    const { dispose, host } = await mountScreen();
    // Carga inicial: a retenção guarda a linha com a chave do escopo.
    await until(() => host.querySelectorAll("tbody tr").length === 1, "1ª linha");
    expect(h.calls).toContain("list:closed");

    // Troca de chave da consulta: o `queryKey` ganha `include_open`. A resposta
    // da chave nova fica segura até depois do toque, para o toque cair dentro
    // da transição.
    let release!: () => void;
    h.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    includeOpenCheckbox(host).click();
    await until(() => h.calls.includes("list:open"), "consulta da chave nova");
    // A grade segue montada pela retenção enquanto a chave nova carrega.
    // (a linha vazia da grade também é um `tr`: procura a própria sessão)
    rowById("sess-aaaaaaa1", host);

    // O toque dentro da transição: o `<Show when={selected()} keyed>` do painel
    // precisa commitar — sem a retenção primeiro, ele fica num hold.
    rowById("sess-aaaaaaa1", host).click();
    release();
    await flush();
    // A chave nova chegou e a linha continua na grade.
    rowById("sess-aaaaaaa1", host);

    const drawer = document.querySelector("[role='dialog']");
    expect(drawer, "painel de observações (o filho keyed)").not.toBeNull();
    expect(drawer!.textContent).toContain("sess-aaaaaaa1");
    dispose();
    await flush();
  });
});