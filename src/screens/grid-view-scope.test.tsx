import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Regressão da classe A1 (IDs r1-F15, r3-F2/F3/F4, r5-F1/F2/F3/F5–F10,
// r6b-F1/F2/F10/F12, r9-F15): trocar um controle da barra não pode zerar a
// tabela. A causa era o desmonte do DataGrid durante a troca de chave
// (`isPending` → `<Show>` troca a grade pelo esqueleto); a correção mantém a
// grade montada com `placeholderData: keepPreviousData`. Cada teste percorre
// o caminho real da tela (query de produção com QueryClient de verdade, só a
// borda de rede/identidade é mockada) e afirma, DEPOIS da troca de chave, a
// ordenação, as colunas ocultas, a busca e o tamanho de página.
//
// Mutante coberto: remover o `placeholderData: keepPreviousData` da tela
// (guard volta à forma antiga — grade desmonta na troca) faz este arquivo
// falhar.

const state = vi.hoisted(() => ({
  handoffs: [] as Array<Record<string, unknown>>,
  proposals: [] as Array<Record<string, unknown>>,
  sessions: [] as Array<Record<string, unknown>>,
}));

vi.mock("~/lib/scope-api", () => ({
  HANDOFF_STATES: ["open", "accepted", "expired"],
  OBSERVATION_KINDS: [],
  labelIdentityKey: (value: string | null | undefined) => value ?? "",
  listHandoffs: vi.fn(async () => ({ handoffs: state.handoffs })),
  listSessionObservations: vi.fn(async () => {
    throw new Error("not used");
  }),
  listSessions: vi.fn(async () => ({ sessions: state.sessions })),
}));

vi.mock("~/lib/admin-api", () => ({
  adminApprovePendingWrite: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminExpireHandoffs: vi.fn(async () => ({ expired: 0 })),
  adminMoveSession: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminPendingWrite: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminPendingWriteDiff: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminPendingWrites: vi.fn(async () => state.proposals),
  adminPurgeSession: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminRejectPendingWrite: vi.fn(async () => {
    throw new Error("not used");
  }),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  isAdminTier: () => true,
  canAdminWrite: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { ScopeHandoffsScreen } from "./scope-handoffs";
import { ScopePendingScreen } from "./scope-pending";
import { ScopeSessionsScreen } from "./scope-sessions";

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

function mount(screen: () => ReturnType<typeof ScopeHandoffsScreen>) {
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

const firstRowText = (host: HTMLElement) => host.querySelector("tbody tr")?.textContent ?? "";

const rowCount = (host: HTMLElement) => host.querySelectorAll("tbody tr").length;

const sortBadge = (host: HTMLElement) => {
  const trigger = Array.from(toolbar(host).querySelectorAll("button")).find((b) =>
    b.textContent?.startsWith("Sort"),
  );
  return (trigger?.textContent ?? "").replace("Sort", "");
};

const headerLabels = (host: HTMLElement) =>
  Array.from(host.querySelectorAll("th")).map((th) => th.textContent?.trim() ?? "");

async function clickHeader(host: HTMLElement, title: string) {
  const button = host.querySelector<HTMLButtonElement>(`th button[title="${title}"]`);
  expect(button, `cabeçalho ordenável ${title}`).toBeTruthy();
  button!.click();
  await flush();
}

async function openColumnsPopover(host: HTMLElement) {
  const trigger = Array.from(toolbar(host).querySelectorAll("button")).find((b) =>
    b.textContent?.includes("Columns"),
  );
  expect(trigger, "gatilho Colunas").toBeTruthy();
  trigger!.click();
  await flush();
  return {
    popover: document.querySelector('[data-slot="popover-content"]')!,
    trigger: trigger!,
  };
}

async function hideColumn(host: HTMLElement, label: string) {
  const { popover, trigger } = await openColumnsPopover(host);
  const button = Array.from(popover.querySelectorAll("button")).find((b) =>
    b.textContent?.includes(label),
  );
  expect(button, `coluna ${label} no popover`).toBeTruthy();
  button!.click();
  await flush();
  // Fecha o popover: o conteúdo só vive no DOM aberto — um popover aberto
  // seria encontrado no lugar do próximo.
  trigger.click();
  await flush();
}

function setSearch(host: HTMLElement, value: string) {
  const input = host.querySelector<HTMLInputElement>('input[placeholder="Search…"]');
  expect(input, "campo de busca").toBeTruthy();
  input!.value = value;
  input!.dispatchEvent(new Event("input", { bubbles: true }));
}

const searchValue = (host: HTMLElement) =>
  host.querySelector<HTMLInputElement>('input[placeholder="Search…"]')?.value ?? null;

async function openChoiceFilter(host: HTMLElement, label: string) {
  const trigger = Array.from(toolbar(host).querySelectorAll("button")).find((b) =>
    b.textContent?.includes(label),
  );
  expect(trigger, `gatilho do filtro ${label}`).toBeTruthy();
  trigger!.click();
  await flush();
  return document.querySelector('[data-slot="popover-content"]')!;
}

/** Troca um controle da barra que muda a queryKey (o mutante deste arquivo). */
async function clickChoice(host: HTMLElement, label: string, option: string) {
  const popover = await openChoiceFilter(host, label);
  const button = Array.from(popover.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === option,
  );
  expect(button, `opção ${option} do filtro ${label}`).toBeTruthy();
  button!.click();
  await flush();
}

const pageSizeTrigger = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]');

async function setPageSize(host: HTMLElement, size: string) {
  const trigger = pageSizeTrigger(host);
  expect(trigger, "gatilho do tamanho de página").toBeTruthy();
  trigger!.click();
  await flush();
  const option = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
    (option) => option.textContent?.trim() === size,
  );
  expect(option, `opção ${size} no listbox`).toBeTruthy();
  option!.click();
  await flush();
}

function handoff(overrides: Record<string, unknown> = {}) {
  return {
    accepted_at: null,
    accepted_by: null,
    agent: "zeta-agent",
    at: "2026-12-01T10:00:00Z",
    files_touched: [],
    id: "h-1",
    next_steps: [],
    open_questions: [],
    redacted: false,
    state: "open",
    summary: "zzz summary",
    ...overrides,
  };
}

function proposal(overrides: Record<string, unknown> = {}) {
  return {
    confidence: 0.9,
    decided_at: null,
    id: "prop-1",
    kind: "semantic",
    operation: "update",
    project_id: "p-1",
    run_id: "run-1",
    staged_at: 1,
    status: "pending",
    target_path: "notes/proposta.md",
    title: "Beta proposal",
    workspace_id: "ws-1",
    ...overrides,
  };
}

function session(overrides: Record<string, unknown> = {}) {
  return {
    actor_user: "user:z",
    agent_kind: "zeta-agent",
    cwd: "/work",
    ended_at: "2026-12-01T11:00:00Z",
    observation_count: 5,
    session_id: "sess-zeta-0001",
    started_at: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  document.body.innerHTML = "";
  sessionStorage.clear();
  vi.clearAllMocks();
});

describe("scope/scope-handoffs-empty-filter: trocar o controle da barra mantém a visão da grade", () => {
  it("limite 50→100 preserva ordenação, coluna oculta, busca e tamanho de página", async () => {
    state.handoffs = [
      handoff({ agent: "zeta-agent", id: "h-1", summary: "zzz summary" }),
      handoff({
        agent: "alpha-agent",
        id: "h-2",
        state: "expired",
        summary: "aaa summary",
      }),
    ];
    const { dispose, host } = mount(() => (
      <ScopeHandoffsScreen project="proj" workspace="ws" />
    ));
    await flush();
    expect(rowCount(host), "grade montada").toBe(2);

    // Visão aplicada antes da troca.
    await clickHeader(host, "Agent");
    expect(firstRowText(host)).toContain("alpha-agent");
    expect(sortBadge(host)).toBe("1");
    await hideColumn(host, "Summary");
    expect(headerLabels(host)).not.toContain("Summary");
    setSearch(host, "agent");
    await setPageSize(host, "30");
    await flush();

    // O controle da barra que muda a queryKey (r1-F15/r3-F2/r5-F2/r9-F15).
    // Rótulo novo da decisão 5 do brief A2 ("limite" → "Load up to"/"Carregar até").
    await clickChoice(host, "Load up to", "100");
    await flush();

    // A grade permanece montada com a visão inteira.
    expect(rowCount(host), "linhas continuam visíveis").toBe(2);
    expect(sortBadge(host), "ordenação preservada").toBe("1");
    expect(firstRowText(host), "ordenação aplicada").toContain("alpha-agent");
    expect(headerLabels(host), "coluna oculta continua oculta").not.toContain("Summary");
    expect(searchValue(host), "busca preservada").toBe("agent");
    expect(pageSizeTrigger(host)?.textContent?.trim(), "tamanho de página preservado").toContain("30");
    dispose();
  });
});

describe("scope/scope-pending-status-filter: trocar o controle da barra mantém a visão da grade", () => {
  it("status pendente→aprovado preserva ordenação, coluna oculta e busca", async () => {
    state.proposals = [
      proposal({ id: "prop-1", operation: "update", title: "Beta proposal" }),
      proposal({
        id: "prop-2",
        operation: "create",
        status: "approved",
        title: "Alpha proposal",
      }),
    ];
    const { dispose, host } = mount(() => (
      <ScopePendingScreen project="proj" workspace="ws" />
    ));
    await flush();
    expect(rowCount(host), "grade montada").toBe(2);

    await clickHeader(host, "Proposal");
    expect(firstRowText(host)).toContain("Alpha proposal");
    expect(sortBadge(host)).toBe("1");
    await hideColumn(host, "Operation");
    expect(headerLabels(host)).not.toContain("Operation");
    setSearch(host, "proposal");
    await flush();

    // O controle da barra que muda a queryKey (r3-F3/r5-F1/F3/F5/F8/r6b-F12).
    await clickChoice(host, "Status", "approved");
    await flush();

    expect(rowCount(host), "linhas continuam visíveis").toBe(2);
    expect(sortBadge(host), "ordenação preservada").toBe("1");
    expect(firstRowText(host), "ordenação aplicada").toContain("Alpha proposal");
    expect(headerLabels(host), "coluna oculta continua oculta").not.toContain("Operation");
    expect(searchValue(host), "busca preservada").toBe("proposal");
    dispose();
  });
});

describe("scope/scope-sessions-include-open: trocar o controle da barra mantém a visão da grade", () => {
  it("incluir abertas preserva ordenação, coluna oculta e busca", async () => {
    state.sessions = [
      session({ agent_kind: "zeta-agent", session_id: "sess-zeta-0001" }),
      session({
        actor_user: "user:a",
        agent_kind: "alpha-agent",
        ended_at: null,
        observation_count: 3,
        session_id: "sess-alpha-0002",
        started_at: "2026-12-02T10:00:00Z",
      }),
    ];
    const { dispose, host } = mount(() => (
      <ScopeSessionsScreen project="proj" workspace="ws" />
    ));
    await flush();
    expect(rowCount(host), "grade montada").toBe(2);

    await clickHeader(host, "Agent");
    expect(firstRowText(host)).toContain("alpha-agent");
    expect(sortBadge(host)).toBe("1");
    await hideColumn(host, "Started");
    expect(headerLabels(host)).not.toContain("Started");
    setSearch(host, "alpha");
    await flush();
    expect(rowCount(host), "busca filtra").toBe(1);

    // O controle da barra que muda a queryKey (r3-F4/r5-F7/F9/F10/r6b-F1/F2).
    const includeOpen = host.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(includeOpen, "caixa incluir abertas").toBeTruthy();
    includeOpen!.click();
    await flush();

    expect(rowCount(host), "linhas continuam visíveis").toBe(1);
    expect(sortBadge(host), "ordenação preservada").toBe("1");
    expect(firstRowText(host), "ordenação aplicada").toContain("alpha-agent");
    expect(headerLabels(host), "coluna oculta continua oculta").not.toContain("Started");
    expect(searchValue(host), "busca preservada").toBe("alpha");
    dispose();
  });
});