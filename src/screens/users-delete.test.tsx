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
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "~/lib/api";
import type { AdminUser } from "~/lib/admin-types";

const state = vi.hoisted(() => ({
  users: [] as AdminUser[],
  canManage: true,
  deleteError: null as null | "conflict" | "route" | "route-404" | "missing-user",
  deleteGate: null as null | {
    promise: Promise<unknown>;
    resolve: (value: unknown) => void;
  },
  deleteResult: {
    deleted: true,
    credentials_removed: 2,
    sessions_removed: 3,
    grants_removed: 4,
    profile_project: null as string | null,
  },
}));

vi.mock("~/lib/auth", () => ({
  beforeIdentityChange: () => () => undefined,
  onIdentityChange: () => () => undefined,
  canManageUsers: () => state.canManage,
  tier: () => "root",
}));

vi.mock("~/lib/admin-api", () => ({
  adminUsers: vi.fn(),
  adminDeleteUser: vi.fn(),
  adminCreateUser: vi.fn(),
  adminDisableUser: vi.fn(),
  adminEnableUser: vi.fn(),
  adminExpireUser: vi.fn(),
  adminResetUserPassword: vi.fn(),
  adminReviveUser: vi.fn(),
  adminUpdateUser: vi.fn(),
}));

import { adminDeleteUser, adminUsers } from "~/lib/admin-api";
import { UsersBody } from "./users";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function () {};
Element.prototype.getAnimations ??= function () { return []; };
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= function () { return []; };
HTMLElement.prototype.showPopover ??= function () { this.removeAttribute("popover"); };
HTMLElement.prototype.hidePopover ??= function () { this.removeAttribute("popover"); };
Element.prototype.checkVisibility ??= function () { return true; };
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () { return null; };
(Document.prototype as unknown as { elementsFromPoint?: unknown }).elementsFromPoint ??= function () { return []; };

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

let dispose: (() => void) | undefined;

beforeEach(() => {
  state.users = [];
  state.canManage = true;
  state.deleteError = null;
  state.deleteGate = null;
  state.deleteResult = {
    deleted: true,
    credentials_removed: 2,
    sessions_removed: 3,
    grants_removed: 4,
    profile_project: null,
  };
  vi.mocked(adminUsers).mockImplementation(async () =>
    state.users.map((user) => ({ ...user })),
  );
  vi.mocked(adminDeleteUser).mockImplementation(async (username) => {
    if (state.deleteGate) await state.deleteGate.promise;
    if (state.deleteError === "conflict") {
      throw new ApiError(409, "user must be disabled before deletion");
    }
    if (state.deleteError === "route")
      throw new ApiError(405, "route not found");
    if (state.deleteError === "route-404")
      throw new ApiError(404, "404 Not Found");
    if (state.deleteError === "missing-user")
      throw new ApiError(404, "user not found");
    state.users = state.users.filter((user) => user.username !== username);
    return { ...state.deleteResult };
  });
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = "";
  state.users = [];
  vi.clearAllMocks();
});

function seededUser(
  username: string,
  overrides: Partial<AdminUser> = {},
): AdminUser {
  return {
    id: `u-${username}`,
    username,
    name: username,
    email: null,
    role: "user",
    disabled_at: 1797522071293840,
    has_password: true,
    must_change_password: false,
    created_at: 1,
    last_used_at: null,
    last_seen_at: null,
    ...overrides,
  };
}

async function renderUsers(): Promise<void> {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(
    () => (
      <QueryClientProvider client={client}>
        <UsersBody />
      </QueryClientProvider>
    ),
    host,
  );
  await flush();
}

function userRow(username: string): HTMLElement {
  const row = Array.from(document.querySelectorAll("tbody tr")).find(
    (candidate) => candidate.textContent?.includes(username),
  );
  if (!row) throw new Error(`row not found: ${username}`);
  return row as HTMLElement;
}

function rowTrigger(username: string): HTMLButtonElement {
  const trigger = Array.from(
    userRow(username).querySelectorAll<HTMLButtonElement>("button"),
  ).find((button) =>
    /Ações|Actions|Acciones/i.test(button.getAttribute("aria-label") ?? ""),
  );
  if (!trigger) throw new Error(`actions trigger not found: ${username}`);
  return trigger;
}

async function openMenu(username: string): Promise<HTMLButtonElement> {
  const trigger = rowTrigger(username);
  trigger.click();
  await flush();
  return trigger;
}

function menuAction(label: string): HTMLButtonElement | undefined {
  return Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ).find((button) => (button.textContent ?? "").trim() === label);
}

function buttonWithText(
  label: string,
  scope: ParentNode = document,
): HTMLButtonElement {
  const button = Array.from(
    scope.querySelectorAll<HTMLButtonElement>("button"),
  ).find((candidate) => (candidate.textContent ?? "").trim() === label);
  if (!button) throw new Error(`button not found: ${label}`);
  return button;
}

function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function openDelete(username: string): Promise<{
  dialog: HTMLElement;
  confirm: HTMLButtonElement;
  input: HTMLInputElement;
  trigger: HTMLButtonElement;
}> {
  const trigger = await openMenu(username);
  const action = menuAction("Delete");
  if (!action) throw new Error("Delete action not found");
  action.click();
  await flush();
  const dialog = document.querySelector<HTMLElement>(
    '[role="dialog"][aria-modal="true"]',
  );
  if (!dialog) throw new Error("delete dialog not found");
  const input = dialog.querySelector<HTMLInputElement>("input");
  if (!input) throw new Error("delete name input not found");
  return { dialog, confirm: buttonWithText("Delete", dialog), input, trigger };
}

describe("users: delete disabled users", () => {
  it("does not offer Delete for an active user", async () => {
    state.users = [seededUser("alice", { disabled_at: null })];
    await renderUsers();
    await openMenu("alice");

    expect(menuAction("Delete")).toBeUndefined();
    expect(menuAction("Disable")).toBeDefined();
  });

  it("offers Delete only for a disabled user", async () => {
    state.users = [seededUser("bob")];
    await renderUsers();
    await openMenu("bob");

    expect(menuAction("Delete")).toBeDefined();
    expect(menuAction("Enable")).toBeDefined();
  });

  it("hides Delete when the user cannot manage users", async () => {
    state.canManage = false;
    state.users = [seededUser("bob")];
    await renderUsers();
    await openMenu("bob");

    expect(menuAction("Delete")).toBeUndefined();
  });

  it("requires the exact username before Confirm is enabled", async () => {
    state.users = [seededUser("bob")];
    await renderUsers();
    const { confirm, input } = await openDelete("bob");

    expect(confirm.disabled).toBe(true);
    type(input, "wrong");
    await flush();
    expect(confirm.disabled).toBe(true);
    expect(adminDeleteUser).not.toHaveBeenCalled();

    type(input, "bob");
    await flush();
    expect(confirm.disabled).toBe(false);
  });

  it("sends one delete on a same-tick double click", async () => {
    state.users = [seededUser("bob")];
    await renderUsers();
    const { confirm, input } = await openDelete("bob");
    type(input, "bob");
    await flush();
    let resolve!: (value: unknown) => void;
    const promise = new Promise<unknown>((r) => {
      resolve = r;
    });
    state.deleteGate = { promise, resolve };

    confirm.click();
    confirm.click();
    await flush();

    expect(adminDeleteUser).toHaveBeenCalledTimes(1);
    expect(adminDeleteUser).toHaveBeenCalledWith("bob");
    resolve({ ...state.deleteResult });
    state.deleteGate = null;
    await flush();
  });

  it("refreshes the list and shows counts and the retained profile", async () => {
    state.deleteResult.profile_project = "default/private";
    state.users = [
      seededUser("bob"),
      seededUser("alice", { disabled_at: null }),
    ];
    await renderUsers();
    const initialReads = vi.mocked(adminUsers).mock.calls.length;
    const { confirm, input } = await openDelete("bob");
    type(input, "bob");
    await flush();
    confirm.click();
    await flush();

    expect(adminDeleteUser).toHaveBeenCalledWith("bob");
    expect(vi.mocked(adminUsers).mock.calls.length).toBeGreaterThan(
      initialReads,
    );
    expect(
      Array.from(document.querySelectorAll("tbody tr")).some((row) =>
        row.textContent?.includes("bob"),
      ),
    ).toBe(false);
    const notice = document.querySelector<HTMLElement>('[role="status"]');
    expect(notice?.textContent).toContain("2 credentials");
    expect(notice?.textContent).toContain("3 sessions");
    expect(notice?.textContent).toContain("4 grants");
    expect(notice?.textContent).toContain("default/private");
  });

  it("keeps the dialog open with the engine error on 409", async () => {
    state.deleteError = "conflict";
    state.users = [seededUser("bob")];
    await renderUsers();
    const { dialog, confirm, input } = await openDelete("bob");
    type(input, "bob");
    await flush();
    confirm.click();
    await flush();

    expect(document.querySelector('[role="dialog"][aria-modal="true"]')).toBe(
      dialog,
    );
    expect(dialog.textContent).toContain(
      "user must be disabled before deletion",
    );
  });

  it("explains an old server without a delete route", async () => {
    state.deleteError = "route";
    state.users = [seededUser("bob")];
    await renderUsers();
    const { dialog, confirm, input } = await openDelete("bob");
    type(input, "bob");
    await flush();
    confirm.click();
    await flush();

    expect(dialog.textContent).toContain(
      "This server does not support user deletion.",
    );
    expect(document.querySelector('[role="dialog"][aria-modal="true"]')).toBe(
      dialog,
    );
  });

  it("explains a missing route when the server returns 404 Not Found", async () => {
    state.deleteError = "route-404";
    state.users = [seededUser("bob")];
    await renderUsers();
    const { dialog, confirm, input } = await openDelete("bob");
    type(input, "bob");
    await flush();
    confirm.click();
    await flush();

    expect(dialog.textContent).toContain(
      "This server does not support user deletion.",
    );
    expect(document.querySelector('[role="dialog"][aria-modal="true"]')).toBe(
      dialog,
    );
  });

  it("keeps a user-not-found 404 as the engine error", async () => {
    state.deleteError = "missing-user";
    state.users = [seededUser("bob")];
    await renderUsers();
    const { dialog, confirm, input } = await openDelete("bob");
    type(input, "bob");
    await flush();
    confirm.click();
    await flush();

    expect(dialog.textContent).toContain("user not found");
    expect(dialog.textContent).not.toContain("does not support user deletion");
  });

  it("Cancel closes without a request and returns focus to the row trigger", async () => {
    state.users = [seededUser("bob")];
    await renderUsers();
    const { dialog, trigger } = await openDelete("bob");

    buttonWithText("Cancel", dialog).click();
    await flush();

    expect(
      document.querySelector('[role="dialog"][aria-modal="true"]'),
    ).toBeNull();
    expect(adminDeleteUser).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });

  it("Escape closes without a request and returns focus to the row trigger", async () => {
    state.users = [seededUser("bob")];
    await renderUsers();
    const { dialog, trigger } = await openDelete("bob");

    dialog.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    await flush();

    expect(
      document.querySelector('[role="dialog"][aria-modal="true"]'),
    ).toBeNull();
    expect(adminDeleteUser).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });

  it("renders hostile values as text, closes the dialog, and focuses the result", async () => {
    const username = '<img src=x onerror="alert(1)">';
    const project = '<img src=x onerror="alert(2)">';
    state.deleteResult.profile_project = project;
    state.users = [seededUser(username)];
    await renderUsers();
    const { dialog, confirm, input } = await openDelete(username);
    type(input, username);
    await flush();
    expect(dialog.querySelector("img")).toBeNull();
    expect(dialog.textContent).toContain(username);
    confirm.click();
    await flush();

    const notice = document.querySelector<HTMLElement>('[role="status"]');
    expect(notice).not.toBeNull();
    expect(notice?.querySelector("img")).toBeNull();
    expect(notice?.textContent).toContain(username);
    expect(notice?.textContent).toContain(project);
    expect(document.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();
    expect(notice?.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(notice);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("clears the previous result when another delete is opened", async () => {
    state.users = [seededUser("bob"), seededUser("alice")];
    await renderUsers();
    const first = await openDelete("bob");
    type(first.input, "bob");
    await flush();
    first.confirm.click();
    await flush();
    expect(document.querySelector('[role="status"]')).not.toBeNull();

    await openDelete("alice");
    expect(document.querySelector('[role="status"]')).toBeNull();
  });
});
