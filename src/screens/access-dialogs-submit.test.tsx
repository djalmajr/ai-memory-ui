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
import { afterEach, describe, expect, it, vi } from "vitest";

// Revisão F3 (P3): nos 4 `onSubmit` com trava (`exclusive`), o
// `preventDefault` estava DENTRO da região travada — um segundo submit no
// mesmo tick, com a primeira escrita em voo, era ignorado antes do
// `preventDefault`, e o navegador faria GET do formulário para a URL atual
// (recarregaria a página e perderia o diálogo). A correção move o
// `preventDefault` para o `onSubmit`, fora da trava. A sonda do review
// (`CreateMyCredentialDialog`, `createMyCredential` pendente:
// `defaultPrevented e1,e2,e3 = true false false`) vira teste aqui para os
// dois diálogos de submit de `access.tsx`; os de `users.tsx` estão em
// `users-dialogs-double-click.test.tsx`.
//
// F4: os dois diálogos de confirmação admin (rotate/delete, via
// `AccessBody`) ganham o caso de duplo clique no mesmo tick.

const state = vi.hoisted(() => ({
  creds: [] as Array<Record<string, unknown>>,
  users: [] as Array<Record<string, unknown>>,
}));

vi.mock("~/lib/management-api", () => ({
  createMyCredential: vi.fn(async () => ({ id: "new-id", token: "aim_secret" })),
  isManagementRouteMissing: () => false,
  myCredentials: vi.fn(async () => []),
  revokeMyCredential: vi.fn(async () => undefined),
}));

vi.mock("~/lib/admin-api", () => ({
  adminApiCredentials: vi.fn(async () => state.creds.map((c) => ({ ...c }))),
  adminCreateApiCredential: vi.fn(async () => ({
    credential: { id: "c-new", label: "k", preview: "…1234", created_at: 1, last_used_at: null, expires_at: null, revoked_at: null },
    token: "aim_t",
  })),
  adminRevokeApiCredential: vi.fn(async () => undefined),
  adminRotateApiCredential: vi.fn(async () => ({
    credential: { id: "c1", label: "key-1", preview: "…1234", created_at: 1, last_used_at: null, expires_at: null, revoked_at: null },
    token: "aim_t",
  })),
  adminUsers: vi.fn(async () => state.users.map((u) => ({ ...u }))),
}));

vi.mock("~/lib/auth", () => ({
  beforeIdentityChange: () => () => undefined,
  onIdentityChange: () => () => undefined,
  authMe: () => ({ username: "root" }),
  canManageUsers: () => true,
  canAdminWrite: () => true,
  tier: () => "root",
}));

import { adminCreateApiCredential, adminRevokeApiCredential, adminRotateApiCredential } from "~/lib/admin-api";
import { createMyCredential } from "~/lib/management-api";

import { AccessBody, CreateApiCredentialDialog, CreateMyCredentialDialog } from "./access";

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
  state.creds = [];
  state.users = [];
  vi.clearAllMocks();
});

function type(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function dialog(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!el) throw new Error("diálogo não encontrado");
  return el;
}

// Dois submits sintéticos no MESMO tick no form (o review chegou aqui com
// `requestSubmit`/dispatch forçado; o botão fica disabled enquanto pendente).
function doubleSubmit(form: HTMLFormElement): [Event, Event] {
  const e1 = new Event("submit", { bubbles: true, cancelable: true });
  const e2 = new Event("submit", { bubbles: true, cancelable: true });
  form.dispatchEvent(e1);
  form.dispatchEvent(e2);
  return [e1, e2];
}

describe("access: submit duplo no mesmo tick tem o default prevenido (revisão F3)", () => {
  it("CreateMyCredentialDialog: sonda do review — os dois submits têm defaultPrevented e a API é única", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <CreateMyCredentialDialog
          existingLabels={[]}
          onClose={() => undefined}
          onCreated={() => undefined}
        />
      ),
      host,
    );
    await flush();

    const dlg = dialog();
    const input = dlg.querySelector<HTMLInputElement>("input")!;
    type(input, "minha-chave");
    await flush();
    const form = dlg.querySelector("form")!;

    const [e1, e2] = doubleSubmit(form);
    await flush();

    expect(e1.defaultPrevented, "1º submit tem o default prevenido").toBe(true);
    expect(e2.defaultPrevented, "2º submit no mesmo tick também tem o default prevenido").toBe(true);
    expect(createMyCredential, "a criação é única").toHaveBeenCalledTimes(1);
    expect(createMyCredential).toHaveBeenCalledWith("minha-chave");
    dispose();
  });

  it("CreateApiCredentialDialog: os dois submits têm defaultPrevented e a API é única", async () => {
    const users = [{ id: "u-1", username: "bia", name: "Bia" }] as never[];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <CreateApiCredentialDialog
          credentials={[]}
          onClose={() => undefined}
          onCreated={() => undefined}
          users={users}
        />
      ),
      host,
    );
    await flush();

    const dlg = dialog();
    const input = dlg.querySelector<HTMLInputElement>("input")!;
    type(input, "chave-admin");
    await flush();
    const form = dlg.querySelector("form")!;

    const [e1, e2] = doubleSubmit(form);
    await flush();

    expect(e1.defaultPrevented, "1º submit tem o default prevenido").toBe(true);
    expect(e2.defaultPrevented, "2º submit no mesmo tick também tem o default prevenido").toBe(true);
    expect(adminCreateApiCredential, "a criação é única").toHaveBeenCalledTimes(1);
    dispose();
  });
});

describe("access: diálogos admin de confirmação no duplo clique (revisão F4)", () => {
  async function renderAccess() {
    state.creds = [
      {
        created_at: 1,
        expires_at: null,
        id: "c1",
        label: "key-1",
        last_used_at: null,
        preview: "…1234",
        revoked_at: null,
        user_id: "u-1",
      },
    ];
    state.users = [{ id: "u-1", username: "bia", name: "Bia" }];
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <QueryClientProvider client={client}>
          <AccessBody />
        </QueryClientProvider>
      ),
      host,
    );
    await flush();
    return dispose;
  }

  function rowAction(aria: RegExp): HTMLButtonElement {
    const row = Array.from(document.querySelectorAll("tbody tr")).find((r) =>
      r.textContent?.includes("key-1"),
    );
    if (!row) throw new Error("linha da chave não encontrada");
    const btn = Array.from(row.querySelectorAll("button")).find((b) =>
      aria.test(b.getAttribute("aria-label") ?? ""),
    );
    if (!btn) throw new Error(`botão de ação não encontrado: ${aria}`);
    return btn;
  }

  async function openNameDialog(aria: RegExp): Promise<void> {
    rowAction(aria).click();
    await flush();
    const dlg = dialog();
    const input = dlg.querySelector<HTMLInputElement>("input")!;
    type(input, "key-1");
    await flush();
  }

  it("rotate: duplo clique no confirm gira a chave uma vez só", async () => {
    const dispose = await renderAccess();
    await openNameDialog(/^Rotate$/);

    const confirm = Array.from(dialog().querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Rotate" && !b.disabled,
    );
    expect(confirm, "botão de confirmar do diálogo").toBeDefined();
    confirm!.click();
    confirm!.click();
    await flush();

    expect(adminRotateApiCredential, "a rotação é única").toHaveBeenCalledTimes(1);
    expect(adminRotateApiCredential).toHaveBeenCalledWith("c1");
    dispose();
  });

  it("delete: duplo clique no confirm exclui a chave uma vez só", async () => {
    const dispose = await renderAccess();
    await openNameDialog(/^Delete$/);

    const confirm = Array.from(dialog().querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Delete" && !b.disabled,
    );
    expect(confirm, "botão de confirmar do diálogo").toBeDefined();
    confirm!.click();
    confirm!.click();
    await flush();

    expect(adminRevokeApiCredential, "a exclusão é única").toHaveBeenCalledTimes(1);
    expect(adminRevokeApiCredential).toHaveBeenCalledWith("c1");
    dispose();
  });
});