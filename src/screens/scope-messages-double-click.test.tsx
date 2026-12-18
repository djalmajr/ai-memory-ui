import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Revisão F4 (P3): `pop` e `cancel` de `scope-messages.tsx` são aplicações
// do `exclusive` sem teste de duplo clique no mesmo tick (o review listou as
// duas entre as 27 que perdem a trava sem nenhum teste falhar). Os botões já
// desabilitam todas as linhas via `disabled={pending()}` — o teste cobre a
// janela do MESMO tick, antes do flush.

const h = vi.hoisted(() => ({
  cancel: vi.fn(async () => ({ cancelled: 1 })),
  pop: vi.fn(async () => ({
    message: { body: "corpo da mensagem", from_agent: "claude-code", id: "m1" },
    security_notice: null,
  })),
  send: vi.fn(async () => undefined),
}));

const INBOX = [
  {
    body: "corpo da mensagem",
    created_at: "2026-12-17T10:00:00Z",
    from_agent: "claude-code",
    id: "m1",
    state: "pending",
    subject: "assunto",
  },
];

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const key = (cfg.queryKey ?? []) as unknown[];
    const base = {
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
    if (key[0] === "admin" && key[1] === "messages") {
      return { ...base, data: INBOX };
    }
    return { ...base, data: [] };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/admin-api", () => ({
  adminCancelMessage: h.cancel,
  adminMessages: vi.fn(async () => INBOX),
  adminPendingWrites: vi.fn(async () => []),
  adminPopMessage: h.pop,
  adminSendMessage: h.send,
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  isAdminTier: () => true,
  canAdminWrite: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => null,
  Shell: (props: { children?: JSX.Element }) => <div>{props.children}</div>,
}));

import { ScopeMessagesScreen } from "./scope-messages";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("scope-messages: duplo clique no mesmo tick (revisão F4)", () => {
  it("pop: duplo clique consome a mensagem uma vez só", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => <ScopeMessagesScreen project="alpha" workspace="ws" />,
      host,
    );
    await flush();

    const pop = document.querySelector<HTMLButtonElement>('button[aria-label="Pop"]');
    expect(pop, "botão Pop da linha da inbox").toBeDefined();
    pop!.click();
    pop!.click();
    await flush();

    expect(h.pop, "o pop é único").toHaveBeenCalledTimes(1);
    expect(h.pop).toHaveBeenCalledWith({ project: "alpha", workspace: "ws" }, "m1");
    dispose();
  });

  it("cancel: duplo clique retrai a mensagem uma vez só", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => <ScopeMessagesScreen project="alpha" workspace="ws" />,
      host,
    );
    await flush();

    // A aba Outbox troca o box; o botão Cancel aparece nas linhas da outbox.
    const tab = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
      (el) => el.textContent?.trim() === "Outbox",
    );
    expect(tab, "aba Outbox").toBeDefined();
    tab!.click();
    await flush();

    const cancel = document.querySelector<HTMLButtonElement>('button[aria-label="Cancel"]');
    expect(cancel, "botão Cancel da linha da outbox").toBeDefined();
    cancel!.click();
    cancel!.click();
    await flush();

    expect(h.cancel, "o cancel é único").toHaveBeenCalledTimes(1);
    expect(h.cancel).toHaveBeenCalledWith({ project: "alpha", workspace: "ws" }, "m1");
    dispose();
  });
});