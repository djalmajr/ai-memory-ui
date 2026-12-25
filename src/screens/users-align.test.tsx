import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ users: [] as Array<Record<string, unknown>> }));

vi.mock("~/lib/query", () => ({
  useQuery: () => ({
    data: state.users,
    error: null,
    isError: false,
    isPending: false,
    refetch: vi.fn(async () => undefined),
  }),
}));

vi.mock("~/lib/auth", () => ({
  beforeIdentityChange: () => () => undefined,
  onIdentityChange: () => () => undefined,
  canManageUsers: () => true,
  tier: () => "admin",
}));

vi.mock("~/lib/admin-api", () => ({
  adminCreateUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminDisableUser: vi.fn(async () => undefined),
  adminEnableUser: vi.fn(async () => undefined),
  adminExpireUser: vi.fn(async () => undefined),
  adminResetUserPassword: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminReviveUser: vi.fn(async () => undefined),
  adminUpdateUser: vi.fn(async () => undefined),
  adminUsers: vi.fn(async () => []),
}));

import { UsersBody } from "./users";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Users: última coluna (Ações) alinhada à direita", () => {
  it("cabeçalho e célula da última coluna têm text-right e as ações justify-end", async () => {
    state.users = [
      {
        id: "u1",
        username: "alice",
        name: "Alice",
        email: "alice@example.com",
        role: "user",
        disabled_at: null,
        has_password: true,
        must_change_password: false,
        created_at: 1,
        last_used_at: null,
        last_seen_at: null,
      },
    ];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <UsersBody />, host);
    await tick();

    const heads = Array.from(document.querySelectorAll("th"));
    const lastHead = heads[heads.length - 1];
    expect(lastHead.className).toContain("text-right");

    const cells = Array.from(document.querySelectorAll("tbody td"));
    const lastCell = cells[cells.length - 1];
    expect(lastCell.className).toContain("text-right");
    expect(lastCell.querySelector("div")?.className).toContain("justify-end");
    dispose();
  });
});

describe("Users: o Esc do diálogo fecha com preventDefault", () => {
  it("Esc no diálogo de edição chama preventDefault e fecha", async () => {
    state.users = [
      {
        id: "u1",
        username: "alice",
        name: "Alice",
        email: "alice@example.com",
        role: "user",
        disabled_at: null,
        has_password: true,
        must_change_password: false,
        created_at: 1,
        last_used_at: null,
        last_seen_at: null,
      },
    ];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <UsersBody />, host);
    await tick();
    await tick();

    const edit = document.querySelector<HTMLButtonElement>('button[aria-label="Edit"]');
    expect(edit).not.toBeNull();
    edit!.click();
    await tick();
    await tick();

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.getAttribute("aria-modal")).toBe("true");
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    dialog!.dispatchEvent(event);
    // O diálogo é dono do Esc: `preventDefault` marca isso para quem ouve o
    // Esc no documento (o popover do nó no /graph não fecha por cima dele).
    expect(event.defaultPrevented).toBe(true);
    await tick();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    dispose();
  });
});
