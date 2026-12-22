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
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Revisão F4 (P3): `purge` e `move` de `scope-sessions.tsx` (SessionOps do
// drawer) são aplicações do `exclusive` sem teste de duplo clique — e as duas
// encadeiam `.then` em `Promise.resolve(...)` (mutante do review: retirar o
// wrapper faz o segundo clique no mesmo tick lançar `TypeError:
// undefined.then` no listener do confirm). Coberto aqui: purge (confirm),
// move preview (dry-run direto) e move confirmado (diálogo), cada um com o
// caso "segundo clique não lança".
//
// Harness no padrão de `scope-sessions-purge-refetch.test.tsx`.

const h = vi.hoisted(() => ({
  purge: vi.fn(async () => undefined),
  move: vi.fn(async () => ({ moved: 0 })),
  refetches: new Map<string, ReturnType<typeof vi.fn>>(),
}));

const SESSION = {
  session_id: "11111111-2222-4333-8444-555555555555",
  cwd: "/tmp/x",
  agent_kind: "claude-code",
  started_at: "2026-12-17T10:00:00Z",
  ended_at: "2026-12-17T11:00:00Z",
  observation_count: 1,
  actor_user: "user:e2e-common",
};

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const key = JSON.stringify(cfg.queryKey);
    if (!h.refetches.has(key)) h.refetches.set(key, vi.fn(async () => undefined));
    const refetch = h.refetches.get(key)!;
    const base = { error: null, isError: false, isPending: false, refetch };
    const q = cfg.queryKey;
    if (q[0] === "api" && q[1] === "sessions") {
      return { ...base, data: { sessions: [SESSION] } };
    }
    if (q[0] === "api" && q[1] === "observations") {
      return {
        ...base,
        data: {
          body_max_chars: 4000,
          elided_other_scope: 0,
          limit: 50,
          observations: [],
          offset: 0,
          order: "asc",
          session: SESSION,
          total: 0,
        },
      };
    }
    return { ...base, data: [] };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/admin-api", () => ({
  adminMoveSession: h.move,
  adminPendingWrites: vi.fn(async () => []),
  adminPurgeSession: h.purge,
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

import { ScopeSessionsScreen } from "./scope-sessions";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

function captureWindowErrors(): { errors: unknown[]; stop: () => void } {
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent) => {
    errors.push(event.error ?? event.message);
  };
  window.addEventListener("error", onError);
  return { errors, stop: () => window.removeEventListener("error", onError) };
}

const buttonByText = (text: string, scope: ParentNode = document) =>
  Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent?.trim() === text,
  );

async function renderScreen(): Promise<() => void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <ScopeSessionsScreen project="alpha" workspace="ws" />, host);
  await flush();
  const row = document.querySelector<HTMLElement>("tbody tr");
  expect(row, "linha da sessão não encontrada").toBeTruthy();
  row!.click();
  await flush();
  return dispose;
}

afterEach(() => {
  document.body.innerHTML = "";
  h.refetches.clear();
  vi.clearAllMocks();
});

describe("scope-sessions: duplo clique no mesmo tick (revisão F4)", () => {
  it("purge: o confirm duplo purga uma vez só e o segundo clique não lança", async () => {
    const errors = captureWindowErrors();
    const dispose = await renderScreen();

    const purgeBtn = buttonByText("Purge session");
    expect(purgeBtn, "botão Purge session do drawer").toBeDefined();
    purgeBtn!.click();
    await flush();

    // O painel de observações também é dialog modal (decisão 6 do brief A2):
    // o diálogo de confirmação é o último na árvore.
    const confirmDialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
    const dlg = confirmDialogs[confirmDialogs.length - 1] ?? null;
    expect(dlg, "diálogo de confirmação do purge").not.toBeNull();
    const confirm = Array.from(dlg!.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Purge session" && !b.disabled,
    );
    expect(confirm, "botão de confirmar do purge").toBeDefined();
    confirm!.click();
    confirm!.click();
    await flush();

    expect(h.purge, "o purge é único").toHaveBeenCalledTimes(1);
    expect(errors.errors, "o segundo clique não lança (wrapper Promise.resolve)").toEqual([]);
    errors.stop();
    dispose();
  });

  it("move preview: duplo clique no mesmo tick chama a API uma vez (dry-run)", async () => {
    const dispose = await renderScreen();

    const dest = Array.from(document.querySelectorAll("input")).find(
      (input) => input.getAttribute("placeholder") === "Destination project",
    );
    expect(dest, "input de projeto destino").toBeDefined();
    dest!.value = "other";
    dest!.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();

    const preview = buttonByText("Preview move");
    expect(preview, "botão Preview move").toBeDefined();
    expect(preview!.disabled, "destino preenchido habilita o preview").toBe(false);
    preview!.click();
    preview!.click();
    await flush();

    expect(h.move, "o preview é único").toHaveBeenCalledTimes(1);
    expect(h.move).toHaveBeenCalledWith(expect.objectContaining({ confirm: false }));
    dispose();
  });

  it("move confirmado: duplo clique no confirm move uma vez só e o segundo clique não lança", async () => {
    const errors = captureWindowErrors();
    const dispose = await renderScreen();

    const dest = Array.from(document.querySelectorAll("input")).find(
      (input) => input.getAttribute("placeholder") === "Destination project",
    )!;
    dest.value = "other";
    dest.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();

    const moveBtn = buttonByText("Move");
    expect(moveBtn, "botão Move do drawer").toBeDefined();
    moveBtn!.click();
    await flush();

    // O painel de observações também é dialog modal (decisão 6 do brief A2):
    // o diálogo de confirmação é o último na árvore.
    const confirmDialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
    const dlg = confirmDialogs[confirmDialogs.length - 1] ?? null;
    expect(dlg, "diálogo de confirmação do move").not.toBeNull();
    const confirm = Array.from(dlg!.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Move" && !b.disabled,
    );
    expect(confirm, "botão de confirmar do move").toBeDefined();
    confirm!.click();
    confirm!.click();
    await flush();

    expect(h.move, "o move confirmado é único").toHaveBeenCalledTimes(1);
    expect(h.move).toHaveBeenCalledWith(expect.objectContaining({ confirm: true }));
    expect(errors.errors, "o segundo clique não lança (wrapper Promise.resolve)").toEqual([]);
    errors.stop();
    dispose();
  });
});