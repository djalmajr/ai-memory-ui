import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";

// Revisão F3 (P3) + F4 (P3) para os diálogos de `users.tsx`:
//
// - F3: os submits de `CreateUserDialog` e `EditUserDialog` tinham o
//   `preventDefault` dentro da trava `exclusive`; um segundo submit no mesmo
//   tick ficava sem o default prevenido (GET do formulário → recarrega a
//   página). O `preventDefault` agora fica no `onSubmit`, fora da trava; este
//   teste afirma que os DOIS submits no mesmo tick têm o default prevenido e
//   a escrita é única.
// - F4: os três diálogos de confirmação (`ConfirmNameDialog`: resetar senha,
//   expirar, desabilitar) ganham o caso de duplo clique no confirm no mesmo
//   tick — o `exclusive` por ação (chave = username) recusa o segundo.
//
// O mock é só a borda de rede (`~/lib/admin-api`, `~/lib/auth`); a cadeia
// query→grade→diálogo→trava é a de produção (mesmo padrão de
// `users-refetch.test.tsx` e `users-row-actions.test.tsx`).

const state = vi.hoisted(() => ({
  users: [] as Array<Record<string, unknown>>,
  createGate: null as null | { resolve: (v: unknown) => void },
}));

function deferred<T>(key: "create"): Promise<T> {
  return new Promise<T>((resolve) => {
    if (key === "create") state.createGate = { resolve: resolve as (v: unknown) => void };
  });
}

vi.mock("~/lib/auth", () => ({
  beforeIdentityChange: () => () => undefined,
  onIdentityChange: () => () => undefined,
  canManageUsers: () => true,
  tier: () => "admin",
}));

vi.mock("~/lib/admin-api", () => ({
  adminUsers: vi.fn(async () => state.users.map((u) => ({ ...u }))),
  adminCreateUser: vi.fn(async () => {
    await deferred<never>("create");
    return { user: { username: "novo" } };
  }),
  adminDisableUser: vi.fn(async () => undefined),
  adminEnableUser: vi.fn(async () => undefined),
  adminExpireUser: vi.fn(async () => undefined),
  adminResetUserPassword: vi.fn(async () => ({ temporary_password: "" })),
  adminReviveUser: vi.fn(async () => undefined),
  adminUpdateUser: vi.fn(async () => undefined),
}));

import {
  adminCreateUser,
  adminDisableUser,
  adminExpireUser,
  adminResetUserPassword,
  adminUpdateUser,
} from "~/lib/admin-api";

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

const tick = () => new Promise((r) => setTimeout(r, 0));

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

afterEach(() => {
  document.body.innerHTML = "";
  state.users = [];
  state.createGate = null;
  vi.clearAllMocks();
});

function seededUser(overrides: Record<string, unknown> = {}) {
  return {
    id: "u-alice",
    username: "alice",
    name: "Alice",
    email: null,
    role: "user",
    disabled_at: null,
    has_password: true,
    must_change_password: false,
    created_at: 1,
    last_used_at: null,
    last_seen_at: null,
    ...overrides,
  };
}

async function renderUsers() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        <UsersBody />
      </QueryClientProvider>
    ),
    host,
  );
  await flush();
  return dispose;
}

function userRow(username: string): HTMLElement {
  const rows = Array.from(document.querySelectorAll("tbody tr"));
  const row = rows.find((r) => r.textContent?.includes(username));
  if (!row) throw new Error(`linha ${username} não encontrada na grade`);
  return row as HTMLElement;
}

function buttonWithText(text: string, scope: ParentNode = document): HTMLElement {
  const hit = Array.from(scope.querySelectorAll<HTMLElement>("button, [role=\"menuitem\"]")).find(
    (b) => (b.textContent ?? "").trim() === text,
  );
  if (!hit) throw new Error(`botão não encontrado: ${text}`);
  return hit;
}

function type(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function doubleSubmit(form: HTMLFormElement): [Event, Event] {
  const e1 = new Event("submit", { bubbles: true, cancelable: true });
  const e2 = new Event("submit", { bubbles: true, cancelable: true });
  form.dispatchEvent(e1);
  form.dispatchEvent(e2);
  return [e1, e2];
}

async function openRowMenu(username: string): Promise<void> {
  const row = userRow(username);
  const trigger = Array.from(row.querySelectorAll("button")).find((b) =>
    /Ações|Actions|Acciones/i.test(b.getAttribute("aria-label") ?? ""),
  );
  if (!trigger) throw new Error(`botão Ações da linha ${username} não encontrado`);
  trigger.click();
  await flush();
}

describe("users: diálogos de formulário no duplo submit no mesmo tick (revisão F3)", () => {
  it("criar usuário: os dois submits têm defaultPrevented e a API é única", async () => {
    state.users = [seededUser()];
    const dispose = await renderUsers();

    buttonWithText("New user").click(); // header: m.users_new()
    await flush();
    const dlg = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dlg, "diálogo de novo usuário aberto").toBeTruthy();
    type(dlg.querySelector<HTMLInputElement>("input")!, "novo");
    await flush();

    const [e1, e2] = doubleSubmit(dlg.querySelector("form")!);
    await flush();

    expect(e1.defaultPrevented, "1º submit tem o default prevenido").toBe(true);
    expect(e2.defaultPrevented, "2º submit no mesmo tick também tem o default prevenido").toBe(true);
    expect(adminCreateUser, "a criação é única").toHaveBeenCalledTimes(1);
    state.createGate?.resolve({ user: { username: "novo" } });
    await flush();
    dispose();
  });

  it("editar usuário: os dois submits têm defaultPrevented e a API é única", async () => {
    state.users = [seededUser()];
    const dispose = await renderUsers();

    const edit = Array.from(userRow("alice").querySelectorAll("button")).find((b) =>
      /^Edit$/.test(b.getAttribute("aria-label") ?? ""),
    );
    expect(edit, "botão Edit da linha").toBeDefined();
    edit!.click();
    await flush();
    const dlg = document.querySelector<HTMLElement>('[role="dialog"]')!;
    type(dlg.querySelector<HTMLInputElement>("input")!, "Alice Novo");
    await flush();

    const [e1, e2] = doubleSubmit(dlg.querySelector("form")!);
    await flush();

    expect(e1.defaultPrevented, "1º submit tem o default prevenido").toBe(true);
    expect(e2.defaultPrevented, "2º submit no mesmo tick também tem o default prevenido").toBe(true);
    expect(adminUpdateUser, "a edição é única").toHaveBeenCalledTimes(1);
    expect(adminUpdateUser).toHaveBeenCalledWith("alice", expect.objectContaining({ name: "Alice Novo" }));
    dispose();
  });
});

describe("users: diálogos de confirmação no duplo clique no mesmo tick (revisão F4)", () => {
  it("resetar senha: duplo clique no confirm chama a API uma vez só", async () => {
    state.users = [seededUser()];
    const dispose = await renderUsers();

    await openRowMenu("alice");
    buttonWithText("Reset password").click();
    await flush();
    const dlg = document.querySelector<HTMLElement>('[role="dialog"]')!;
    type(dlg.querySelector<HTMLInputElement>("input")!, "alice");
    await flush();

    const confirm = buttonWithText("Reset password", dlg);
    confirm.click();
    confirm.click();
    await flush();

    expect(adminResetUserPassword, "o reset é único").toHaveBeenCalledTimes(1);
    expect(adminResetUserPassword).toHaveBeenCalledWith("alice");
    dispose();
  });

  it("expirar token: duplo clique no confirm chama a API uma vez só", async () => {
    state.users = [seededUser()];
    const dispose = await renderUsers();

    await openRowMenu("alice");
    buttonWithText("Expire token").click();
    await flush();
    const dlg = document.querySelector<HTMLElement>('[role="dialog"]')!;
    type(dlg.querySelector<HTMLInputElement>("input")!, "alice");
    await flush();

    const confirm = buttonWithText("Expire token", dlg);
    confirm.click();
    confirm.click();
    await flush();

    expect(adminExpireUser, "a expiração é única").toHaveBeenCalledTimes(1);
    expect(adminExpireUser).toHaveBeenCalledWith("alice");
    dispose();
  });

  it("desabilitar: duplo clique no confirm chama a API uma vez só", async () => {
    state.users = [seededUser()];
    const dispose = await renderUsers();

    await openRowMenu("alice");
    buttonWithText("Disable").click();
    await flush();
    const dlg = document.querySelector<HTMLElement>('[role="dialog"]')!;
    type(dlg.querySelector<HTMLInputElement>("input")!, "alice");
    await flush();

    const confirm = buttonWithText("Disable", dlg);
    confirm.click();
    confirm.click();
    await flush();

    expect(adminDisableUser, "o disable é único").toHaveBeenCalledTimes(1);
    expect(adminDisableUser).toHaveBeenCalledWith("alice");
    dispose();
  });
});