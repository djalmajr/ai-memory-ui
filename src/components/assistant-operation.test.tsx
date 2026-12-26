import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/solid-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,
    Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
  };
});

// jsdom não faz layout; o ScrollArea do painel precisa do observer para medir.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

import { AssistantOperation } from "~/components/assistant-operation";
import { AssistantPanel } from "~/components/assistant-panel";
import { CATALOG } from "~/lib/assistant-operations.testkit";
import { applyServerIdentity, type AuthMe } from "~/lib/auth";
import { clearAssistant, type OperationThreadProposal } from "~/lib/assistant-thread";

const encoder = new TextEncoder();
const ROOT: AuthMe = {
  username: "root",
  name: "Root",
  role: "root",
  must_change_password: false,
  via: "session",
  capabilities: { normal_read: true, normal_write: true, admin: true, user_management: true },
};
const USER: AuthMe = {
  ...ROOT,
  username: "ana",
  role: "user",
  capabilities: { normal_read: true, normal_write: false, admin: false, user_management: false },
};
const scope = { workspace: "default", project: "scratch" };

const h = vi.hoisted(() => ({
  authMe: null as AuthMe | null,
  turnController: undefined as ReadableStreamDefaultController<Uint8Array> | undefined,
  adminCalls: [] as Array<{ url: string; init?: RequestInit }>,
  adminReply: { body: {} as unknown, status: 200 },
}));

async function defaultFetch(input: unknown, init?: RequestInit) {
  const url = String(input);
  if (url.endsWith("/assistant/status")) {
    return new Response(JSON.stringify({ available: true, reason: "ok" }), {
      headers: { "Content-Type": "application/json" },
      status: 200,
    });
  }
  if (url.endsWith("/assistant/operations")) {
    const operations = h.authMe?.capabilities.admin ? CATALOG.operations : [];
    return new Response(JSON.stringify({ operations }), { status: 200 });
  }
  if (url.endsWith("/auth/me")) {
    return new Response(JSON.stringify(h.authMe), {
      headers: { "Content-Type": "application/json" },
      status: 200,
    });
  }
  if (url.endsWith("/assistant/turn")) {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        h.turnController = controller;
        init?.signal?.addEventListener("abort", () =>
          controller.error(init.signal?.reason ?? new DOMException("aborted", "AbortError")),
        );
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream" }, status: 200 });
  }
  if (url.includes("/admin/")) {
    h.adminCalls.push({ url, init });
    return new Response(JSON.stringify(h.adminReply.body), {
      headers: { "Content-Type": "application/json" },
      status: h.adminReply.status,
    });
  }
  return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
}
const fetchMock = vi.fn(defaultFetch);
vi.stubGlobal("fetch", fetchMock);

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle(times = 20): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await tick();
    flush();
  }
}
function push(payload: string): void {
  h.turnController?.enqueue(encoder.encode(`${payload}\n\n`));
}
function typeInto(textarea: HTMLTextAreaElement, value: string): void {
  textarea.value = value;
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}
function buttonByText(root: ParentNode, label: string): HTMLButtonElement | undefined {
  return (
    Array.from(root.querySelectorAll("button")).find(
    (element) => element.textContent?.trim() === label,
  ) ??
    root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ??
    undefined
  );
}
function buttonsByText(root: ParentNode, label: string): HTMLButtonElement[] {
  return Array.from(root.querySelectorAll("button")).filter(
    (element) => element.textContent?.trim() === label,
  );
}

async function settleFake(times = 20): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await vi.advanceTimersByTimeAsync(0);
    flush();
  }
}

/** O cartão onde ele está agora: acima do campo ou, respondido, na conversa. */
const now = (card: Element): HTMLElement =>
  document.querySelector<HTMLElement>(`[data-proposal-id="${card.getAttribute("data-proposal-id")}"]`)!;

const disposers: Array<() => void> = [];
let lastClient: QueryClient | undefined;
function mountPanel() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  lastClient = client;
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        <AssistantPanel open onClose={() => undefined} scope={scope} />
      </QueryClientProvider>
    ),
    host,
  );
  disposers.push(dispose);
  return { host, client, dispose };
}

/** Semeia uma consulta por tela e diz quais ficaram obsoletas depois da ação. */
const SCREEN_KEYS = [
  ["admin", "pending-writes", "default", "scratch", "pending", 200],
  ["admin", "checkpoints", 100],
  ["pages", "default", "scratch"],
  ["briefing", "default", "scratch"],
  ["api", "sessions", "default", "scratch"],
  ["graph"],
  ["page", "default", "scratch", "notes/a.md"],
  ["page", "other", "scratch", "notes/a.md"],
  ["assistant", "status"],
];
function seedScreens(): () => string[] {
  const client = lastClient!;
  for (const key of SCREEN_KEYS) {
    if (key[0] !== "assistant") client.setQueryData(key, { seeded: true });
  }
  return () =>
    SCREEN_KEYS.filter((key) => client.getQueryState(key)?.isInvalidated).map((key) => key.join("/"));
}
const SCREENS_BUT_PAGES = SCREEN_KEYS.slice(0, 6).map((key) => key.join("/"));
async function mountProposal(
  payload: Record<string, unknown> & { id: string },
  settleFn: () => Promise<void> = settle,
): Promise<HTMLElement> {
  const mounted = mountPanel();
  await settleFn();
  const textarea = mounted.host.querySelector("textarea")!;
  typeInto(textarea, "run an operation");
  flush();
  textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await settleFn();
  push(`event: proposal\ndata: ${JSON.stringify(payload)}\n\n`);
  // O cartão aparece no fim da resposta.
  push("event: done");
  await settleFn();
  const card = mounted.host.querySelector<HTMLElement>(`[data-proposal-id="${payload.id}"]`);
  if (!card) throw new Error(`proposal card not mounted: ${payload.id}`);
  return card;
}

beforeEach(() => {
  clearAssistant();
  h.authMe = ROOT;
  h.turnController = undefined;
  h.adminCalls = [];
  h.adminReply = { body: {}, status: 200 };
  applyServerIdentity(ROOT);
  flush();
  fetchMock.mockReset();
  fetchMock.mockImplementation(defaultFetch);
});

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
  clearAssistant();
  flush();
  document.body.innerHTML = "";
  fetchMock.mockClear();
});

const operationCases = [
  {
    name: "commit",
    payload: {
      id: "case-commit",
      action: "operation",
      operation: "commit",
      summary: "commit summary",
      target: {},
      body: { message: "update pages" },
      preview: false,
    },
    url: "/admin/commit",
    body: { message: "update pages" },
    response: { committed: true, oid: "abc123" },
  },
  {
    name: "reorg",
    payload: {
      id: "case-reorg",
      action: "operation",
      operation: "reorg",
      summary: "reorg summary",
      target: {},
      body: { dry_run: false },
      preview: true,
    },
    url: "/admin/reorg",
    body: { dry_run: false },
    response: { dry_run: false, summary: { sessions_moved: 2 } },
  },
  {
    name: "lint",
    payload: {
      id: "case-lint",
      action: "operation",
      operation: "lint",
      summary: "lint summary",
      target: scope,
      body: { ...scope, dry_run: false, no_llm: false },
      preview: true,
    },
    url: "/admin/lint",
    body: { ...scope, dry_run: false, no_llm: false },
    response: { findings: [] },
  },
  {
    name: "embed",
    payload: {
      id: "case-embed",
      action: "operation",
      operation: "embed",
      summary: "embed summary",
      target: scope,
      body: { ...scope, reembed: false, dry_run: false, all_projects: false },
      preview: true,
    },
    url: "/admin/embed",
    body: { ...scope, reembed: false, dry_run: false, all_projects: false },
    response: {
      embedded: 1,
      skipped: 2,
      failed: 0,
      would_embed: 3,
      provider: "p",
      model: "m",
      dim: 4,
    },
  },
  {
    name: "forget_sweep",
    payload: {
      id: "case-sweep",
      action: "operation",
      operation: "forget_sweep",
      summary: "sweep summary",
      target: scope,
      body: { ...scope, dry_run: false },
      preview: true,
    },
    url: "/admin/forget-sweep",
    body: { ...scope, dry_run: false },
    response: {
      dry_run: false,
      candidates_evaluated: 4,
      evicted: [],
      expired: [],
      hard_deleted: 1,
    },
  },
  {
    name: "compact",
    payload: {
      id: "case-compact",
      action: "operation",
      operation: "compact",
      summary: "compact summary",
      target: {},
      body: { confirm: true, background: true },
      preview: false,
    },
    url: "/admin/compact",
    body: { confirm: true, background: true },
    response: { bytes_before: 100, bytes_after: 80, bytes_reclaimed: 20 },
  },
  {
    name: "approve_pending",
    payload: {
      id: "case-approve",
      action: "operation",
      operation: "approve_pending",
      summary: "approve summary",
      target: { ...scope, path: "notes/x.md" },
      body: { ...scope, id: "pending/1" },
      preview: false,
    },
    url: "/admin/pending-writes/pending%2F1/approve?workspace=default&project=scratch",
    response: { status: "approved", page_id: "page-1" },
  },
  {
    name: "reject_pending",
    payload: {
      id: "case-reject",
      action: "operation",
      operation: "reject_pending",
      summary: "reject summary",
      target: { ...scope, path: "notes/x.md" },
      body: { ...scope, id: "pending/1", reason: "not safe" },
      preview: false,
    },
    url: "/admin/pending-writes/pending%2F1/reject?workspace=default&project=scratch",
    body: { reason: "not safe" },
    response: { status: "rejected" },
  },
];

describe("assistant operation cards in the mounted panel", () => {
  for (const item of operationCases) {
    it(`${item.name}: Execute runs directly and sends one exact request`, async () => {
      h.adminReply = { body: item.response, status: 200 };
      const card = await mountProposal(item.payload);
      expect(card.textContent).toContain(item.payload.summary);
      buttonByText(card, "Execute")!.click();
      await settle();
      expect(document.querySelector('div[role="dialog"]')).toBeNull();
      expect(h.adminCalls).toHaveLength(1);
      const { url, init } = h.adminCalls[0]!;
      expect(url).toBe(item.url);
      expect(init?.method).toBe("POST");
      if (item.body === undefined) expect(init?.body).toBeUndefined();
      else expect(JSON.parse(String(init?.body))).toEqual(item.body);
      expect(now(card).getAttribute("data-status")).toBe("done");
      expect(now(card).querySelector("[data-operation-result]")).not.toBeNull();
      expect(document.activeElement, "the card left with the focus").toBe(document.querySelector("textarea"));
    });
  }

  it("[M4] the preview of a sweep is a choice: it sends dry_run=true, and Execute sends dry_run=false", async () => {
    const item = operationCases.find((candidate) => candidate.name === "forget_sweep")!;
    h.adminReply = { body: item.response, status: 200 };
    const card = await mountProposal(item.payload);
    const execute = () => buttonByText(card, "Execute")!;
    expect(execute().disabled).toBe(false);
    buttonByText(card, "Preview")!.click();
    await settle();
    expect(h.adminCalls).toHaveLength(1);
    expect(JSON.parse(String(h.adminCalls[0]!.init?.body))).toEqual({ ...scope, dry_run: true });
    expect(execute().disabled).toBe(false);
    expect(execute().getAttribute("data-variant")).toBe("destructive");
    execute().click();
    await settle();
    expect(h.adminCalls).toHaveLength(2);
    expect(h.adminCalls[1]!.url).toBe(item.url);
    expect(JSON.parse(String(h.adminCalls[1]!.init?.body))).toEqual({ ...scope, dry_run: false });
    expect(document.querySelector('div[role="dialog"]')).toBeNull();
    expect(now(card).querySelector("[data-operation-result]")).not.toBeNull();
  });

  // Mudar o papel limpa a conversa, então a guarda do estado de falha é a
  // segunda proteção: o cartão é montado direto nesse estado.
  it.each([
    ["commit", ROOT, ["Try again"]],
    ["commit", USER, []],
    ["forget_sweep", ROOT, ["Preview", "Execute"]],
    ["forget_sweep", USER, []],
  ] as const)("%s: a failed card offers its actions only to the admin tier", async (name, me, expected) => {
    h.authMe = me;
    applyServerIdentity(me);
    const item = operationCases.find((candidate) => candidate.name === name)!;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const proposal = {
      ...item.payload,
      error: { status: 500, code: "boom", message: "boom", retryable: true },
      result: null,
      status: "failed",
    } as unknown as OperationThreadProposal;
    const client = new QueryClient();
    const dispose = render(
      () => (
        <QueryClientProvider client={client}>
          <AssistantOperation proposal={proposal} />
        </QueryClientProvider>
      ),
      host,
    );
    await settle();
    const shown = ["Preview", "Execute", "Try again"].filter(
      (label) => buttonByText(host, label) !== undefined,
    );
    expect(shown).toEqual(expected);
    expect(buttonByText(host, "Close"), "it may have run").toBeDefined();
    dispose();
  });

  it("has no empty line when the engine sends no reason", async () => {
    const line = '[data-slot="item-description"]';
    const card = await mountProposal(operationCases[0]!.payload);
    expect(card.querySelector(line)?.textContent).toBe("commit summary");
    const silent = await mountProposal({ ...operationCases[0]!.payload, id: "case-silent", summary: "" });
    expect(silent.querySelector(line)).toBeNull();
  });

  it("hides both actions and sends nothing without the admin tier", async () => {
    h.authMe = USER;
    applyServerIdentity(USER);
    flush();
    const item = operationCases.find((candidate) => candidate.name === "forget_sweep")!;
    const card = await mountProposal(item.payload);
    expect(buttonByText(card, "Preview")).toBeUndefined();
    expect(buttonByText(card, "Execute")).toBeUndefined();
    expect(card.textContent).toContain("Only administrators can run server operations");
    expect(h.adminCalls).toHaveLength(0);
  });

  it("[M3] ignoring takes the focus to the question field, and double execution sends one request", async () => {
    const item = operationCases[0]!;
    h.adminReply = { body: item.response, status: 200 };
    const discarded = await mountProposal({ ...item.payload, id: "discard-operation" });
    const discard = buttonByText(discarded, "Cancel")!;
    discard.focus();
    discard.click();
    await settle();
    expect(now(discarded).getAttribute("data-status")).toBe("dismissed");
    expect(document.activeElement).toBe(document.querySelector("textarea"));
    expect(h.adminCalls).toHaveLength(0);

    const card = await mountProposal({ ...item.payload, id: "double-operation" });
    const resolvers: Array<(value: Response) => void> = [];
    fetchMock.mockImplementationOnce((input: unknown, init?: RequestInit) => {
      h.adminCalls.push({ url: String(input), init });
      return new Promise<Response>((resolve) => resolvers.push(resolve));
    });
    const execute = buttonByText(card, "Execute")!;
    execute.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    execute.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(h.adminCalls).toHaveLength(1);
    for (const resolve of resolvers) resolve(new Response(JSON.stringify(item.response), { status: 200 }));
    await settle();
  });

  it("renders summary, target, reason, and result as text rather than HTML", async () => {
    const payload = {
      id: "xss-operation",
      action: "operation",
      operation: "reject_pending",
      summary: '<img src=x onerror="globalThis.summaryPwned=true">',
      target: { ...scope, path: '<img src=x onerror="globalThis.targetPwned=true">.md' },
      body: { ...scope, id: "pending/x", reason: '<img src=x onerror="globalThis.reasonPwned=true">' },
      preview: false,
    };
    h.adminReply = { body: { status: "rejected" }, status: 200 };
    const card = await mountProposal(payload);
    expect(card.querySelector("img")).toBeNull();
    expect(card.textContent).toContain(payload.summary);
    expect(card.textContent).toContain(payload.target.path);
    buttonByText(card, "Execute")!.click();
    await settle();
    expect(now(card).querySelector("img")).toBeNull();
    // O cartão concluído vira uma linha: o alvo continua nela, o resumo não.
    expect(now(card).getAttribute("data-status")).toBe("done");
    expect(now(card).textContent).toContain(payload.target.path);
  });

  it("[3] actions follow the library order and the finished card keeps its result beside one line", async () => {
    const item = operationCases.find((candidate) => candidate.name === "commit")!;
    const card = await mountProposal({ ...item.payload, id: "shrink-operation" });
    expect(card.querySelector('[data-slot="item-media"] svg')).not.toBeNull();
    const actions = [...card.querySelectorAll<HTMLElement>('[data-slot="item-actions"] button')];
    expect(actions.map((action) => [action.textContent, action.dataset.variant])).toEqual([
      ["Cancel", "outline"],
      ["Execute", "default"],
    ]);
    const header = [...card.querySelectorAll<HTMLElement>('[data-slot="action-header"] button')];
    expect(header.map((action) => action.getAttribute("aria-label"))).toEqual(["Collapse"]);
    h.adminReply = { body: item.response, status: 200 };
    actions[1]!.click();
    await settle();
    expect(card.isConnected).toBe(false);
    expect(now(card).getAttribute("data-status")).toBe("done");
    expect(now(card).closest('[role="log"]')).not.toBeNull();
    expect(now(card).querySelector('[data-slot="item"]')).toBeNull();
    expect(now(card).querySelectorAll('[data-slot="trace-line"]')).toHaveLength(1);
    expect(now(card).querySelector('[role="status"]')!.textContent).toBe("done");
    expect(now(card).querySelector("[data-operation-result]")).not.toBeNull();
  });

  it("renders a malicious lint finding message as text", async () => {
    const item = operationCases.find((candidate) => candidate.name === "lint")!;
    h.adminReply = {
      body: {
        findings: [
          {
            severity: "error",
            kind: "xss",
            message: '<img src=x onerror="globalThis.resultPwned=true">',
            pages: [],
            detail: null,
          },
        ],
      },
      status: 200,
    };
    const card = await mountProposal(item.payload);
    buttonByText(card, "Execute")!.click();
    await settle();
    expect(now(card).querySelector("img")).toBeNull();
    expect(now(card).textContent).toContain('<img src=x onerror="globalThis.resultPwned=true">');
    expect(now(card).querySelector("[data-operation-result] p")!.textContent).toBe("1 finding");
  });

  it("offers direct retry after a network failure", async () => {
    const item = operationCases[0]!;
    const card = await mountProposal(item.payload);
    fetchMock.mockImplementation((input, init) =>
      String(input).includes("/admin/")
        ? Promise.reject(new TypeError("Failed to fetch"))
        : defaultFetch(input, init),
    );
    buttonByText(card, "Execute")!.click();
    await settle();
    expect(card.getAttribute("data-status")).toBe("failed");
    expect(buttonByText(card, "Try again")).toBeDefined();
    fetchMock.mockImplementation(defaultFetch);
    buttonByText(card, "Try again")!.click();
    await settle();
    expect(h.adminCalls).toHaveLength(1);
    expect(document.querySelector('div[role="dialog"]')).toBeNull();
  });

  it("refreshes every screen after a pending-write decision", async () => {
    const item = operationCases.find((candidate) => candidate.name === "approve_pending")!;
    h.adminReply = { body: item.response, status: 200 };
    const card = await mountProposal(item.payload);
    const stale = seedScreens();
    buttonByText(card, "Execute")!.click();
    await settle();
    // A página aprovada é outra (`target.path`): o corpo de `notes/a.md` fica.
    expect(stale()).toEqual(SCREENS_BUT_PAGES);
  });

  it("offers retry only for network or 500 failures", async () => {
    const item = operationCases[0]!;
    h.adminReply = { body: { error: "boom" }, status: 500 };
    const card = await mountProposal(item.payload);
    buttonByText(card, "Execute")!.click();
    await settle();
    expect(card.getAttribute("data-status")).toBe("failed");
    expect(buttonByText(card, "Try again")).toBeDefined();

    h.adminReply = { body: { error: "bad request" }, status: 400 };
    buttonByText(card, "Try again")!.click();
    await settle();
    expect(card.getAttribute("data-status")).toBe("failed");
    expect(buttonByText(card, "Try again")).toBeUndefined();
    expect(buttonByText(card, "Execute")).toBeUndefined();
  });

  it("stale Execute cannot run after completion", async () => {
    const item = operationCases[0]!;
    h.adminReply = { body: item.response, status: 200 };
    const card = await mountProposal(item.payload);
    const cardExecute = buttonByText(card, "Execute")!;
    cardExecute.click();
    await settle();
    expect(now(card).getAttribute("data-status")).toBe("done");
    card.appendChild(cardExecute);
    cardExecute.disabled = false;
    cardExecute.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect(h.adminCalls).toHaveLength(1);
    expect(document.querySelector('div[role="dialog"]')).toBeNull();
  });

  it("[F1] a lint refreshes only the page lists of its project and its own report", async () => {
    const item = operationCases.find((candidate) => candidate.name === "lint")!;
    h.adminReply = { body: item.response, status: 200 };
    const card = await mountProposal(item.payload);
    const stale = seedScreens();
    lastClient!.setQueryData(["pages", "other", "scratch"], []);
    lastClient!.setQueryData(["page", "default", "scratch", "_lint/report.md"], {});
    buttonByText(card, "Execute")!.click();
    await settle();
    expect(now(card).getAttribute("data-status")).toBe("done");
    expect(stale()).toEqual(["pages/default/scratch", "briefing/default/scratch"]);
    expect(lastClient!.getQueryState(["pages", "other", "scratch"])?.isInvalidated).toBe(false);
    expect(
      lastClient!.getQueryState(["page", "default", "scratch", "_lint/report.md"])?.isInvalidated,
    ).toBe(true);
  });

  it("refreshes every screen and the project's pages after a sweep", async () => {
    const item = operationCases.find((candidate) => candidate.name === "forget_sweep")!;
    h.adminReply = { body: item.response, status: 200 };
    const card = await mountProposal(item.payload);
    const stale = seedScreens();
    buttonByText(card, "Preview")!.click();
    await settle();
    expect(stale(), "a prévia não muda nada").toEqual([]);
    buttonByText(card, "Execute")!.click();
    await settle();
    expect(stale()).toEqual([...SCREENS_BUT_PAGES, "page/default/scratch/notes/a.md"]);
    expect(now(card).querySelectorAll("[data-operation-result]")).toHaveLength(1);
  });

  it("refreshes every screen after a commit, without touching page bodies", async () => {
    const item = operationCases[0]!;
    h.adminReply = { body: item.response, status: 200 };
    const card = await mountProposal(item.payload);
    const stale = seedScreens();
    buttonByText(card, "Execute")!.click();
    await settle();
    expect(stale()).toEqual(SCREENS_BUT_PAGES);
  });

  it("a failed preview runs nothing and leaves sweep Execute as it was", async () => {
    const item = operationCases.find((candidate) => candidate.name === "forget_sweep")!;
    h.adminReply = { body: item.response, status: 200 };
    const card = await mountProposal(item.payload);
    buttonByText(card, "Preview")!.click();
    await settle();
    expect(buttonByText(card, "Execute")!.disabled).toBe(false);
    h.adminReply = { body: { error: "boom" }, status: 500 };
    buttonByText(card, "Preview")!.click();
    await settle();
    expect(buttonByText(card, "Execute")!.disabled).toBe(false);
    expect(card.getAttribute("data-status")).toBe("pending");
    expect(h.adminCalls).toHaveLength(2);
  });

  it("a sweep refused for sure can be tried again at once; an uncertain one, only after a preview", async () => {
    const item = operationCases.find((candidate) => candidate.name === "forget_sweep")!;
    const card = await mountProposal({ ...item.payload, id: "sweep-refused" });
    h.adminReply = { body: { error: "busy" }, status: 409 };
    buttonByText(card, "Execute")!.click();
    await settle();
    expect(card.getAttribute("data-status")).toBe("failed");
    expect(buttonByText(card, "Preview")).toBeDefined();
    h.adminReply = { body: { error: "boom" }, status: 500 };
    buttonByText(card, "Try again")!.click();
    await settle();
    expect(h.adminCalls).toHaveLength(2);
    expect(buttonByText(card, "Try again")).toBeUndefined();
    expect(buttonByText(card, "Execute")!.disabled).toBe(true);

    // A recusa certa que vem depois não desfaz a dúvida da anterior.
    h.adminReply = { body: item.response, status: 200 };
    buttonByText(card, "Preview")!.click();
    await settle();
    h.adminReply = { body: { error: "busy" }, status: 409 };
    buttonByText(card, "Try again")!.click();
    await settle();
    expect(h.adminCalls).toHaveLength(4);
    expect(buttonByText(card, "Execute")!.disabled).toBe(true);
  });

  it("invalidates sweep preview after a failed execute until a new preview", async () => {
    const item = operationCases.find((candidate) => candidate.name === "forget_sweep")!;
    h.adminReply = { body: item.response, status: 200 };
    const card = await mountProposal(item.payload);
    buttonByText(card, "Preview")!.click();
    await settle();
    h.adminReply = { body: { error: "boom" }, status: 500 };
    buttonByText(card, "Execute")!.click();
    await settle();
    expect(card.getAttribute("data-status")).toBe("failed");
    expect(buttonByText(card, "Execute")!.disabled).toBe(true);
    expect(buttonByText(card, "Try again")).toBeUndefined();
    h.adminReply = { body: item.response, status: 200 };
    buttonByText(card, "Preview")!.click();
    await settle();
    expect(h.adminCalls).toHaveLength(3);
    expect(JSON.parse(String(h.adminCalls[2]!.init?.body))).toEqual({ ...scope, dry_run: true });
    expect(buttonsByText(card, "Execute").filter((button) => !button.disabled)).toHaveLength(0);
    buttonByText(card, "Try again")!.click();
    await settle();
    expect(h.adminCalls).toHaveLength(4);
    expect(JSON.parse(String(h.adminCalls[3]!.init?.body))).toEqual({ ...scope, dry_run: false });
  });

  it.each([502, 503, 504, 400])(
    "restores sweep Execute after a new preview following a %i failure",
    async (status) => {
      const item = operationCases.find((candidate) => candidate.name === "forget_sweep")!;
      h.adminReply = { body: item.response, status: 200 };
      const card = await mountProposal({ ...item.payload, id: `sweep-${status}` });
      buttonByText(card, "Preview")!.click();
      await settle();
      h.adminReply = { body: { error: "boom" }, status };
      buttonByText(card, "Execute")!.click();
      await settle();
      expect(card.getAttribute("data-status")).toBe("failed");
      expect(buttonByText(card, "Try again")).toBeUndefined();
      expect(buttonsByText(card, "Execute")).toHaveLength(1);
      expect(buttonByText(card, "Execute")!.disabled).toBe(true);
      expect(now(card).querySelectorAll("[data-operation-result]")).toHaveLength(0);

      h.adminReply = { body: item.response, status: 200 };
      buttonByText(card, "Preview")!.click();
      await settle();
      expect(buttonByText(card, "Try again")).toBeUndefined();
      const restored = buttonByText(card, "Execute")!;
      expect(restored.disabled).toBe(false);
      const before = h.adminCalls.length;
      restored.click();
      restored.click();
      await settle();
      expect(h.adminCalls.length - before).toBe(1);
      expect(JSON.parse(String(h.adminCalls.at(-1)!.init?.body))).toEqual({ ...scope, dry_run: false });
      expect(now(card).getAttribute("data-status")).toBe("done");
    },
  );

  it("does not execute from a stale button after an uncertain failure", async () => {
    const item = operationCases.find((candidate) => candidate.name === "forget_sweep")!;
    h.adminReply = { body: item.response, status: 200 };
    const card = await mountProposal(item.payload);
    buttonByText(card, "Preview")!.click();
    await settle();
    const stale = buttonByText(card, "Execute")!;
    h.adminReply = { body: { error: "boom" }, status: 500 };
    stale.click();
    await settle();
    expect(card.getAttribute("data-status")).toBe("failed");
    stale.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect(h.adminCalls).toHaveLength(2);
    expect(card.getAttribute("data-status")).not.toBe("done");
  });

  it("[3] a focus inside a running operation goes to the question field when the card leaves", async () => {
    const item = operationCases.find((candidate) => candidate.name === "commit")!;
    const card = await mountProposal({ ...item.payload, id: "focus-operation" });
    h.adminReply = { body: item.response, status: 200 };
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
      if (String(input).includes("/admin/commit")) await gate;
      return defaultFetch(input, init);
    });
    try {
      buttonByText(card, "Execute")!.click();
      await settle();
      expect(card.getAttribute("data-status")).toBe("running");
      const details = buttonByText(card, "Operation details")!;
      details.focus();
      expect(document.activeElement).toBe(details);
      release();
      await settle();
      expect(now(card).getAttribute("data-status")).toBe("done");
      expect(details.isConnected).toBe(false);
      expect(document.activeElement).toBe(document.querySelector("textarea"));
    } finally {
      fetchMock.mockImplementation(defaultFetch);
    }
  });

  it("disables Execute while a preview is in flight", async () => {
    const item = operationCases.find((candidate) => candidate.name === "lint")!;
    let release: (() => void) | undefined;
    const card = await mountProposal(item.payload);
    fetchMock.mockImplementationOnce(
      (input: unknown, init?: RequestInit) => {
        h.adminCalls.push({ url: String(input), init });
        return new Promise<Response>((resolve) => {
          release = () =>
            resolve(
              new Response(JSON.stringify({ findings: [] }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
              }),
            );
        });
      },
    );
    try {
      buttonByText(card, "Preview")!.click();
      await settle();
      expect(buttonByText(card, "Execute")!.disabled).toBe(true);
      expect(h.adminCalls).toHaveLength(1);
    } finally {
      release?.();
      await settle();
    }
  });

  it("aborts polling on unmount", async () => {
    vi.useFakeTimers();
    try {
      const item = operationCases.find((candidate) => candidate.name === "compact")!;
      const running = {
        job_id: "job-1",
        state: "running",
        started_at: null,
        finished_at: null,
        elapsed_ms: null,
        database_bytes_at_start: 100,
        reclaimable_bytes_at_start: 20,
        previous_duration_ms: null,
        report: null,
        error: null,
      };
      h.adminReply = { body: running, status: 202 };
      const card = await mountProposal(item.payload, settleFake);
      buttonByText(card, "Execute")!.click();
      await settleFake();
      expect(h.adminCalls).toHaveLength(1);
      disposers.pop()?.();
      await settleFake();
      const callsAfterUnmount = h.adminCalls.length;
      await vi.advanceTimersByTimeAsync(7_000);
      expect(h.adminCalls).toHaveLength(callsAfterUnmount);
    } finally {
      vi.useRealTimers();
    }
  });

  it("compact 202 keeps running and Clear stops polling", async () => {
    vi.useFakeTimers();
    try {
      const item = operationCases.find((candidate) => candidate.name === "compact")!;
      const running = {
        job_id: "job-1",
        state: "running",
        started_at: null,
        finished_at: null,
        elapsed_ms: null,
        database_bytes_at_start: 100,
        reclaimable_bytes_at_start: 20,
        previous_duration_ms: null,
        report: null,
        error: null,
      };
      h.adminReply = { body: running, status: 202 };
      const card = await mountProposal(item.payload, settleFake);
      buttonByText(card, "Execute")!.click();
      await settleFake();
      expect(card.getAttribute("data-status")).toBe("running");
      expect(document.activeElement).toBe(buttonByText(card, "Execute"));
      expect(h.adminCalls).toHaveLength(1);
      buttonByText(document, "Clear conversation")!.click();
      await settleFake();
      const callsAfterClear = h.adminCalls.length;
      await vi.advanceTimersByTimeAsync(7_000);
      expect(h.adminCalls).toHaveLength(callsAfterClear);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses Collapsible for operation details", async () => {
    const item = operationCases[0]!;
    const card = await mountProposal(item.payload);
    expect(card.querySelector("details")).toBeNull();
    buttonByText(card, "Operation details")!.click();
    await settle();
    expect(card.querySelector('[data-slot="trace-collapsible-content"]')?.textContent).toContain("update pages");
  });

  it.each(["compact", "reject_pending", "forget_sweep"] as const)(
    "[M5] %s Execute uses the destructive variant",
    async (name) => {
      const item = operationCases.find((candidate) => candidate.name === name)!;
      h.adminReply = { body: item.response, status: 200 };
      const card = await mountProposal({ ...item.payload, id: `variant-${name}` });
      if (name === "forget_sweep") {
        buttonByText(card, "Preview")!.click();
        await settle();
      }
      expect(buttonByText(card, "Execute")!.getAttribute("data-variant")).toBe("destructive");
    },
  );
});
