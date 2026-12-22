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

vi.mock("~/lib/management-api", () => ({
  createMyCredential: vi.fn(async () => ({ id: "new-id", token: "aim_secret" })),
  isManagementRouteMissing: () => false,
  myCredentials: vi.fn(async () => []),
  revokeMyCredential: vi.fn(async () => undefined),
}));

vi.mock("~/lib/admin-api", () => ({
  adminApiCredentials: vi.fn(async () => []),
  adminCreateApiCredential: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminRevokeApiCredential: vi.fn(async () => undefined),
  adminRotateApiCredential: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminUsers: vi.fn(async () => []),
}));

import { adminCreateApiCredential } from "~/lib/admin-api";
import { createMyCredential } from "~/lib/management-api";

import { CreateApiCredentialDialog, CreateMyCredentialDialog, MySecretDialog } from "./access";

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

function type(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Nova chave: rótulo duplicado de chave ativa é recusado no cliente", () => {
  function mount(existingLabels: string[]) {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <CreateMyCredentialDialog
          existingLabels={existingLabels}
          onClose={() => undefined}
          onCreated={() => undefined}
        />
      ),
      host,
    );
    return { dispose, host };
  }

  it("rótulo igual ao de chave ativa mostra aviso no campo e desabilita o envio", async () => {
    const { dispose } = mount(["explore-notebook", "outra-chave"]);
    await tick();
    const input = document.querySelector<HTMLInputElement>("input")!;
    type(input, "explore-notebook");
    await tick();

    expect(document.body.textContent).toContain("already uses this label");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("already uses this label");
    const submit = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.disabled).toBe(true);

    const form = document.querySelector("form")!;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await tick();
    expect(createMyCredential).not.toHaveBeenCalled();
    dispose();
  });

  it("rótulo novo (aparado) não é duplicado e libera o envio", async () => {
    const { dispose } = mount(["explore-notebook"]);
    await tick();
    const input = document.querySelector<HTMLInputElement>("input")!;
    type(input, "  explore-restore  ");
    await tick();
    expect(document.body.textContent).not.toContain("already uses this label");
    const submit = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.disabled).toBe(false);
    submit.click();
    await tick();
    await tick();
    expect(createMyCredential).toHaveBeenCalledWith("explore-restore");
    dispose();
  });
});

describe("Nova chave do admin: duplicado só compara com o usuário selecionado", () => {
  // Usuária padrão = primeira da lista ("bia"); "shared" é rótulo ativo só
  // da outra usuária ("ana"), "other" é rótulo ativo da própria bia.
  const users = [
    { id: "u-bia", username: "bia", name: "Bia" },
    { id: "u-ana", username: "ana", name: "Ana" },
  ] as never[];
  const credentials = [
    { id: "c1", user_id: "u-ana", label: "shared", preview: "…1111", created_at: 1, last_used_at: null, expires_at: null, revoked_at: null },
    { id: "c2", user_id: "u-bia", label: "other", preview: "…2222", created_at: 1, last_used_at: null, expires_at: null, revoked_at: null },
  ] as never[];

  function mountAdmin() {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <CreateApiCredentialDialog
          credentials={credentials}
          users={users}
          onClose={() => undefined}
          onCreated={() => undefined}
        />
      ),
      host,
    );
    return { dispose, host };
  }

  it("rótulo ativo da usuária padrão bloqueia, mostra o aviso e não chama a API", async () => {
    const { dispose } = mountAdmin();
    await tick();
    type(document.querySelector<HTMLInputElement>("input")!, "other");
    await tick();

    expect(document.querySelector('[role="alert"]')?.textContent).toContain("already uses this label");
    const submit = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.disabled).toBe(true);

    document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await tick();
    expect(adminCreateApiCredential).not.toHaveBeenCalled();
    dispose();
  });

  it("initialUsername (usuário logado) é o dono padrão do diálogo do admin", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <CreateApiCredentialDialog
          credentials={credentials}
          initialUsername="ana"
          users={users}
          onClose={() => undefined}
          onCreated={() => undefined}
        />
      ),
      host,
    );
    await tick();
    // O Select de dono mostra ana (logada), não bia (primeira da lista).
    expect(document.body.textContent).toContain("ana (Ana)");
    dispose();
  });

  it("rótulo que é só de outro usuário não bloqueia a usuária padrão", async () => {
    const { dispose } = mountAdmin();
    await tick();
    type(document.querySelector<HTMLInputElement>("input")!, "shared");
    await tick();

    expect(document.body.textContent).not.toContain("already uses this label");
    const submit = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.disabled).toBe(false);
    dispose();
  });
});

describe("Diálogo do segredo: Copiar dá retorno", () => {
  it("clique em Copiar mostra Copiado", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => <MySecretDialog label="explore-copy-check" token="aim_secret" onClose={() => undefined} />,
      host,
    );
    await tick();
    const copy = Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Copy"),
    )!;
    copy.click();
    await tick();
    await tick();
    expect(writeText).toHaveBeenCalledWith("aim_secret");
    expect(document.body.textContent).toContain("Copied");
    dispose();
  });
});

describe("Access: o Esc do modal fecha com preventDefault", () => {
  it("Esc no CreateMyCredentialDialog chama preventDefault e fecha", async () => {
    const onClose = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <CreateMyCredentialDialog
          existingLabels={[]}
          onClose={onClose}
          onCreated={() => undefined}
        />
      ),
      host,
    );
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
    expect(onClose).toHaveBeenCalledTimes(1);
    dispose();
  });
});
