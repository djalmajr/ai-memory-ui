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

type Cred = {
  id: string;
  user_id: string;
  label: string;
  preview: string | null;
  created_at: number;
  last_used_at: number | null;
  expires_at: number | null;
  revoked_at: number | null;
};

const state = vi.hoisted(() => ({
  myCreds: [] as Cred[],
  adminCreds: [] as Cred[],
  users: [] as Array<{ id: string; username: string; name: string }>,
  tier: "user" as string,
}));

vi.mock("~/lib/management-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/management-api")>();
  return {
    ...actual,
    createMyCredential: vi.fn(async () => {
      throw new Error("not used");
    }),
    myCredentials: vi.fn(async () => state.myCreds.map((cred) => ({ ...cred }))),
    renameMyCredential: vi.fn(async (id: string, label: string) => {
      const cred = state.myCreds.find((item) => item.id === id);
      if (cred) cred.label = label;
      return { id, label };
    }),
    revokeMyCredential: vi.fn(async () => undefined),
  };
});

vi.mock("~/lib/admin-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/admin-api")>();
  return {
    ...actual,
    adminApiCredentials: vi.fn(async () => state.adminCreds.map((cred) => ({ ...cred }))),
    adminCreateApiCredential: vi.fn(async () => {
      throw new Error("not used");
    }),
    adminRenameApiCredential: vi.fn(async (id: string, label: string) => {
      const cred = state.adminCreds.find((item) => item.id === id);
      if (cred) cred.label = label;
      return { credential: cred ?? { id, label } };
    }),
    adminRevokeApiCredential: vi.fn(async () => undefined),
    adminRotateApiCredential: vi.fn(async () => {
      throw new Error("not used");
    }),
    adminUsers: vi.fn(async () => state.users.map((user) => ({ ...user }))),
  };
});

vi.mock("~/lib/auth", () => ({
  authMe: () => ({ username: "alice" }),
  canAdminWrite: () => state.tier === "root" || state.tier === "anonymous-admin",
  canManageUsers: () => state.tier === "root",
  tier: () => state.tier,
}));

vi.mock("~/components/shell", () => ({
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { ApiError } from "~/lib/api";
import { adminRenameApiCredential } from "~/lib/admin-api";
import { renameMyCredential } from "~/lib/management-api";
import { AccessBody, AccessScreen } from "./access";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

function cred(id: string, label: string, revokedAt: number | null = null, userId = "u1"): Cred {
  return {
    id,
    user_id: userId,
    label,
    preview: "…1234",
    created_at: 1,
    last_used_at: null,
    expires_at: null,
    revoked_at: revokedAt,
  };
}

const disposers: Array<() => void> = [];

function mount(kind: "my" | "admin" | "admin-body" = "my"): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        {kind === "admin-body" ? <AccessBody /> : <AccessScreen />}
      </QueryClientProvider>
    ),
    host,
  );
  disposers.push(dispose);
}

function row(label: string): HTMLTableRowElement {
  const found = Array.from(document.querySelectorAll<HTMLTableRowElement>("tbody tr")).find((item) =>
    item.textContent?.includes(label),
  );
  if (!found) throw new Error(`row not found: ${label}`);
  return found;
}

function action(rowElement: HTMLTableRowElement, label: string): HTMLButtonElement {
  const found = Array.from(rowElement.querySelectorAll("button")).find(
    (button) => button.getAttribute("aria-label") === label,
  );
  if (!found) throw new Error(`action not found: ${label}`);
  return found;
}

function dialog(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!found) throw new Error("dialog not found");
  return found;
}

function input(): HTMLInputElement {
  return dialog().querySelector<HTMLInputElement>('input[autocomplete="off"]')!;
}

function save(): HTMLButtonElement {
  const found = Array.from(dialog().querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === "Save",
  );
  if (!found) throw new Error("save button not found");
  return found;
}

function type(value: string): void {
  const field = input();
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

async function openRename(label: string): Promise<void> {
  const button = action(row(label), "Rename");
  button.focus();
  button.click();
  await flush();
}

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  state.myCreds = [];
  state.adminCreds = [];
  state.users = [];
  state.tier = "user";
  vi.clearAllMocks();
});

describe("rename API key on the mounted access screen", () => {
  it("renames a own key through the row action and refetches the table", async () => {
    state.myCreds = [cred("a/b", "old-label")];
    mount("my");
    await flush();
    await openRename("old-label");

    expect(input().value).toBe("old-label");
    expect(document.activeElement).toBe(input());
    type("new-label");
    await flush();
    save().click();
    await flush();

    expect(renameMyCredential).toHaveBeenCalledWith("a/b", "new-label");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(row("new-label").textContent).toContain("new-label");
  });

  it("renames an admin key through the admin table", async () => {
    state.tier = "root";
    state.adminCreds = [cred("admin/1", "admin-old")];
    state.users = [{ id: "u1", username: "alice", name: "Alice" }];
    mount("admin");
    await flush();
    await openRename("admin-old");
    type("admin-new");
    await flush();
    save().click();
    await flush();

    expect(adminRenameApiCredential).toHaveBeenCalledWith("admin/1", "admin-new");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(row("admin-new").textContent).toContain("admin-new");
  });

  it("admin rename checks duplicates only among the same user's keys", async () => {
    state.tier = "root";
    state.adminCreds = [cred("k1", "alpha", null, "u1"), cred("k2", "beta", null, "u2"), cred("k3", "gamma", null, "u1")];
    state.users = [
      { id: "u1", username: "alice", name: "Alice" },
      { id: "u2", username: "bob", name: "Bob" },
    ];
    mount("admin");
    await flush();
    await openRename("alpha");

    type("gamma");
    await flush();
    expect(save().disabled).toBe(true);
    expect(dialog().textContent).toContain("An active key already uses this label.");

    type("beta");
    await flush();
    expect(save().disabled).toBe(false);
    expect(dialog().textContent).not.toContain("An active key already uses this label.");
    save().click();
    await flush();

    expect(adminRenameApiCredential).toHaveBeenCalledWith("k1", "beta");
  });

  it("sends the trimmed label", async () => {
    state.myCreds = [cred("c1", "old-label")];
    mount("my");
    await flush();
    await openRename("old-label");
    type("  new-label  ");
    await flush();
    save().click();
    await flush();

    expect(renameMyCredential).toHaveBeenCalledWith("c1", "new-label");
  });

  it("keeps the dialog while the request is pending, so a late success closes only itself", async () => {
    state.myCreds = [cred("c1", "old-label")];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(renameMyCredential).mockImplementationOnce(async (id, label) => {
      await gate;
      return { id, label };
    });
    mount("my");
    await flush();
    await openRename("old-label");
    type("new-label");
    await flush();
    save().click();
    await flush();

    const cancel = Array.from(dialog().querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Cancel",
    )!;
    expect(cancel.disabled).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    dialog().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flush();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    release();
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(renameMyCredential).toHaveBeenCalledTimes(1);
  });

  it("closes without a request when the label is unchanged", async () => {
    state.myCreds = [cred("c1", "same-label")];
    mount("my");
    await flush();
    await openRename("same-label");
    const renameButton = action(row("same-label"), "Rename");
    save().click();
    await flush();

    expect(renameMyCredential).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(renameButton);
  });

  it("ignores the credential itself when checking duplicates", async () => {
    state.myCreds = [cred("c1", "old-label")];
    mount("my");
    await flush();
    await openRename("old-label");
    type("OLD-LABEL");
    await flush();
    expect(save().disabled).toBe(false);
    save().click();
    await flush();

    expect(renameMyCredential).toHaveBeenCalledWith("c1", "OLD-LABEL");
  });

  it("disables save for empty, too-long and duplicate active labels", async () => {
    state.myCreds = [cred("c1", "old-label"), cred("c2", "taken-label")];
    mount("my");
    await flush();
    await openRename("old-label");

    type("   ");
    await flush();
    expect(save().disabled).toBe(true);
    type("x".repeat(129));
    await flush();
    expect(save().disabled).toBe(true);
    expect(dialog().textContent).toContain("at most 128");
    type("taken-label");
    await flush();
    expect(save().disabled).toBe(true);
    expect(dialog().textContent).toContain("already uses this label");

    dialog().querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    expect(renameMyCredential).not.toHaveBeenCalled();
  });

  it("cancel and Escape close without a request and restore focus", async () => {
    state.myCreds = [cred("c1", "old-label")];
    mount("my");
    await flush();
    await openRename("old-label");
    const firstButton = action(row("old-label"), "Rename");
    type("changed-label");
    await flush();
    const cancel = Array.from(dialog().querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Cancel",
    )!;
    cancel.click();
    await flush();
    expect(renameMyCredential).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(firstButton);

    await openRename("old-label");
    const secondButton = action(row("old-label"), "Rename");
    type("changed-label");
    await flush();
    dialog().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flush();
    expect(renameMyCredential).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(secondButton);
  });

  it("sends only one request for two saves in the same tick", async () => {
    state.myCreds = [cred("c1", "old-label")];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(renameMyCredential).mockImplementationOnce(async (id, label) => {
      await gate;
      return { id, label };
    });
    mount("my");
    await flush();
    await openRename("old-label");
    type("new-label");
    await flush();
    const button = save();
    button.click();
    button.click();
    await flush();

    expect(renameMyCredential).toHaveBeenCalledTimes(1);
    release();
    await flush();
  });

  it("keeps the dialog open with engineErrorText for 404 and 409", async () => {
    state.myCreds = [cred("c1", "old-label")];
    mount("my");
    await flush();
    await openRename("old-label");
    vi.mocked(renameMyCredential).mockRejectedValueOnce(new ApiError(404, "credential not found"));
    type("new-label");
    await flush();
    save().click();
    await flush();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(dialog().textContent).toContain("credential not found");

    type("another-label");
    await flush();
    vi.mocked(renameMyCredential).mockRejectedValueOnce(new ApiError(409, "credential is revoked"));
    save().click();
    await flush();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(dialog().textContent).toContain("credential is revoked");
  });

  it("explains an old engine without the PATCH route", async () => {
    state.myCreds = [cred("c1", "old-label")];
    mount("my");
    await flush();
    await openRename("old-label");
    vi.mocked(renameMyCredential).mockRejectedValueOnce(new ApiError(405, "Method Not Allowed"));
    type("new-label");
    await flush();
    save().click();
    await flush();

    expect(dialog().textContent).toContain("does not support renaming");
  });

  it("does not offer rename for revoked keys", async () => {
    state.adminCreds = [cred("active", "active-label"), cred("revoked", "revoked-label", 123)];
    state.tier = "root";
    mount("admin");
    await flush();

    expect(document.body.textContent).not.toContain("revoked-label");
    expect(Array.from(document.querySelectorAll("button")).some((button) => button.getAttribute("aria-label") === "Rename")).toBe(true);
  });

  it("hides the admin rename action from a user without manage-users permission", async () => {
    state.tier = "anonymous-admin";
    state.adminCreds = [cred("c1", "admin-label")];
    mount("admin-body");
    await flush();

    expect(Array.from(document.querySelectorAll("button")).some((button) => button.getAttribute("aria-label") === "Rename")).toBe(false);
  });

  it("renders a label as text, not HTML", async () => {
    state.myCreds = [cred("c1", '<img src=x onerror="window.__xss=1">')];
    mount("my");
    await flush();

    expect(document.body.textContent).toContain('<img src=x onerror="window.__xss=1">');
    expect(document.querySelector("img")).toBeNull();
  });
});
