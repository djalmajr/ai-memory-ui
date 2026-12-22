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

// Defeito 1: depois de purgar ou mover (confirmado), a lista de sessões do
// escopo recarrega sem recarregar a página — a linha sai na hora, como o
// delete de `my-sessions.tsx` já faz (`sessionsQ.refetch()`).

const h = vi.hoisted(() => ({
  refetches: new Map<string, ReturnType<typeof vi.fn>>(),
  purge: vi.fn(async () => undefined),
  move: vi.fn(async () => undefined),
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

const buttonByText = (text: string, scope: ParentNode = document) =>
  Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent?.trim() === text,
  );

function sessionsRefetches(): ReturnType<typeof vi.fn> | undefined {
  for (const [key, refetch] of h.refetches) {
    if (key.includes('"sessions"')) return refetch;
  }
  return undefined;
}

async function renderScreen() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => <ScopeSessionsScreen workspace="ws" project="alpha" />,
    host,
  );
  await tick();
  await tick();
  return dispose;
}

async function openDrawer() {
  const row = document.querySelector<HTMLElement>("tbody tr");
  expect(row, "linha da sessão não encontrada").toBeTruthy();
  row!.click();
  await tick();
  await tick();
  const drawer = document.querySelector<HTMLElement>('[role="dialog"]');
  expect(drawer, "painel de observações não abriu").toBeTruthy();
  return drawer!;
}

afterEach(() => {
  document.body.innerHTML = "";
  h.purge.mockClear();
  h.move.mockClear();
  h.refetches.clear();
  vi.clearAllMocks();
});

describe("Scope sessions: a lista recarrega após purgar/mover (defeito 1)", () => {
  it("purgar confirmado recarrega a lista e fecha o painel", async () => {
    const dispose = await renderScreen();
    const drawer = await openDrawer();

    const purge = buttonByText("Purge session", drawer);
    expect(purge, "botão Purgar sessão não encontrado").toBeTruthy();
    purge!.click();
    await tick();
    await tick();

    // ConfirmDialog (destrutivo): o confirmar leva o mesmo texto do gatilho —
    // o escopo é o diálogo (último na árvore).
    const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
    // Painel de observações (dialog modal desde a decisão 6 do brief A2) e o
    // ConfirmDialog — o confirmar é o último na árvore.
    expect(dialogs.length).toBe(2);
    const confirm = buttonByText("Purge session", dialogs[dialogs.length - 1]);
    expect(confirm, "confirmar do purge não encontrado").toBeTruthy();
    confirm!.click();
    await tick();
    await tick();
    await tick();

    expect(h.purge).toHaveBeenCalled();
    expect(document.querySelector("[role='dialog']"), "painel deveria fechar após purgar").toBeNull();
    const refetch = sessionsRefetches();
    expect(refetch, "refetch da lista de sessões não encontrado").toBeTruthy();
    expect(refetch!).toHaveBeenCalled();
    dispose();
  });

  it("mover confirmado recarrega a lista (sessão sai deste projeto)", async () => {
    const dispose = await renderScreen();
    const drawer = await openDrawer();

    const destInput = drawer.querySelector<HTMLInputElement>(
      'input[placeholder="Destination project"]',
    );
    expect(destInput, "campo de projeto destino não encontrado").toBeTruthy();
    // Solid escuta `input` no valor nativo: o setter nativo + evento é o
    // caminho que o jsdom oferece para digitação real.
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(destInput, "beta");
    destInput!.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    await tick();

    const move = buttonByText("Move", drawer);
    expect(move, "botão Mover não encontrado").toBeTruthy();
    expect((move as HTMLButtonElement).disabled).toBe(false);
    move!.click();
    await tick();
    await tick();

    const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
    // Painel de observações (dialog modal desde a decisão 6 do brief A2) e o
    // ConfirmDialog — o confirmar é o último na árvore.
    expect(dialogs.length).toBe(2);
    const confirm = buttonByText("Move", dialogs[dialogs.length - 1]);
    expect(confirm, "confirmar do move não encontrado").toBeTruthy();
    confirm!.click();
    await tick();
    await tick();
    await tick();

    expect(h.move).toHaveBeenCalled();
    const refetch = sessionsRefetches();
    expect(refetch, "refetch da lista de sessões não encontrado").toBeTruthy();
    expect(refetch!).toHaveBeenCalled();
    dispose();
  });
});