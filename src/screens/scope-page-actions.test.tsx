import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

const PATH = "notes/a.md";

const h = vi.hoisted(() => {
  class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
      this.name = "ApiError";
    }
  }
  return {
    ApiError,
    admin: true,
    checkpoints: [] as Array<{ oid: string; short_oid: string; summary: string; time: number }>,
    invalidate: vi.fn(),
    navigate: vi.fn(),
    page: {
      body_markdown: "# Alpha\n\nbody\n",
      frontmatter: {},
      kind: "note",
      path: "notes/a.md",
      pinned: false,
      tier: "semantic",
      title: "Alpha",
    },
    remove: vi.fn(async () => undefined),
    restore: vi.fn(async () => undefined),
    write: vi.fn(async () => ({ path: "notes/a.md" })),
  };
});

vi.mock("@tanstack/solid-router", () => ({
  useBlocker: () => undefined,
  useNavigate: () => h.navigate,
  useRouter: () => ({ history: { back: vi.fn(), forward: vi.fn(), location: { href: "/s/ws/alpha/pages/notes/a.md" } } }),
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const base = { error: null, isError: false, isPending: false, refetch: vi.fn(async () => undefined) };
    if (cfg.queryKey[0] === "page") return { ...base, data: h.page };
    if (cfg.queryKey[0] === "admin" && cfg.queryKey[1] === "checkpoints") {
      return { ...base, data: h.checkpoints };
    }
    return { ...base, data: [] };
  },
  useInvalidate: () => h.invalidate,
}));

vi.mock("~/lib/admin-api", () => ({
  adminCheckpoints: vi.fn(async () => h.checkpoints),
  adminDeletePage: h.remove,
  adminPendingWrites: vi.fn(async () => []),
  adminRestorePage: h.restore,
  adminWritePage: h.write,
}));

vi.mock("~/lib/api", () => ({
  ApiError: h.ApiError,
  readPage: vi.fn(async () => h.page),
}));

vi.mock("~/lib/auth", () => ({
  canAdminWrite: () => h.admin,
  isAdminTier: () => h.admin,
  onIdentityChange: () => () => undefined,
  tier: () => (h.admin ? "root" : "user"),
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => null,
  Shell: (props: { bar?: JSX.Element; children?: JSX.Element }) => <div>{props.bar}{props.children}</div>,
}));

vi.mock("~/components/page-reader", () => ({
  PagePathBreadcrumb: () => null,
  PageReader: () => null,
}));

import { ScopePageScreen } from "./scope-page";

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
const disposers: Array<() => void> = [];

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

async function renderPage(editing = false): Promise<void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <QueryClientProvider client={new QueryClient()}>
        <ScopePageScreen editing={editing} path={PATH} project="alpha" workspace="ws" />
      </QueryClientProvider>
    ),
    host,
  );
  disposers.push(dispose);
  await flush();
}

function actionButtons(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>("#page-body-actions button"));
}

function menuTrigger(): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>('#page-body-actions button[aria-label="Actions"]');
}

async function openMenu(): Promise<HTMLButtonElement> {
  const trigger = menuTrigger();
  expect(trigger, "menu trigger").not.toBeNull();
  trigger!.focus();
  trigger!.click();
  await flush();
  return trigger!;
}

function menuItem(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
    (button) => (button.textContent ?? "").trim() === text,
  );
}

function key(target: Element, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

function dialogs(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
}

function buttonByText(text: string, scope: ParentNode = document): HTMLButtonElement | undefined {
  return Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => (button.textContent ?? "").trim() === text,
  );
}

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  h.admin = true;
  h.checkpoints = [];
  h.invalidate.mockReset();
  h.navigate.mockReset();
  h.remove.mockReset();
  h.remove.mockImplementation(async () => undefined);
  h.restore.mockReset();
  h.restore.mockImplementation(async () => undefined);
  h.write.mockReset();
  h.write.mockImplementation(async () => ({ path: PATH }));
  vi.clearAllMocks();
});

describe("Scope page actions", () => {
  it("read: Edit is before the Ellipsis menu and the menu has Restore and Delete", async () => {
    await renderPage();
    expect(actionButtons().map((button) => button.getAttribute("aria-label"))).toEqual([
      "Edit",
      "Actions",
    ]);
    expect(document.querySelector('button[aria-label="Restore from a wiki git checkpoint"]')).toBeNull();

    await openMenu();
    expect(
      Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).map((button) =>
        (button.textContent ?? "").trim(),
      ),
    ).toEqual(["Restore…", "Delete page"]);
  });

  it("Restore opens the checkpoint dialog from the read menu", async () => {
    h.checkpoints = [
      { oid: "abc1234def5678", short_oid: "abc1234", summary: "write-page ws/alpha: notes/a.md", time: 100 },
    ];
    await renderPage();
    await openMenu();
    menuItem("Restore…")!.click();
    await flush();

    expect(dialogs()).toHaveLength(1);
    expect(dialogs()[0].textContent).toContain("abc1234");
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("Delete asks for the path, sends one request per double click, and navigates after success", async () => {
    await renderPage();
    await openMenu();
    menuItem("Delete page")!.click();
    await flush();

    const dialog = dialogs().at(-1);
    expect(dialog).toBeDefined();
    const input = dialog!.querySelector<HTMLInputElement>("input")!;
    input.value = PATH;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    const confirm = buttonByText("Delete", dialog!)!;
    expect(confirm.disabled).toBe(false);
    confirm.click();
    confirm.click();
    await flush();

    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(h.remove).toHaveBeenCalledWith({ project: "alpha", workspace: "ws" }, PATH);
    expect(h.invalidate).toHaveBeenCalledWith(["pages", "ws", "alpha"]);
    expect(h.navigate).toHaveBeenCalledWith({
      params: { project: "alpha", workspace: "ws" },
      to: "/s/$workspace/$project",
    });
    expect(dialogs()).toHaveLength(0);
  });

  it("Delete keeps its error inside the dialog", async () => {
    h.remove.mockImplementationOnce(async () => {
      throw new Error("delete failed");
    });
    await renderPage();
    await openMenu();
    menuItem("Delete page")!.click();
    await flush();
    const dialog = dialogs().at(-1)!;
    const input = dialog.querySelector<HTMLInputElement>("input")!;
    input.value = PATH;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    buttonByText("Delete", dialog)!.click();
    await flush();

    expect(dialogs()).toContain(dialog);
    expect(dialog.textContent).toContain("delete failed");
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("delete failed");
  });

  it("a failed delete can still be closed with Cancel", async () => {
    h.remove.mockImplementationOnce(async () => {
      throw new Error("delete failed");
    });
    await renderPage();
    await openMenu();
    menuItem("Delete page")!.click();
    await flush();
    const dialog = dialogs().at(-1)!;
    const input = dialog.querySelector<HTMLInputElement>("input")!;
    input.value = PATH;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    buttonByText("Delete", dialog)!.click();
    await flush();
    expect(dialog.textContent).toContain("delete failed");
    // Depois da falha a trava do apagar se solta: o Cancelar fecha.
    buttonByText("Cancel", dialog)!.click();
    await flush();
    expect(dialogs()).toHaveLength(0);
  });

  it("a failed delete can still be closed with Escape", async () => {
    h.remove.mockImplementationOnce(async () => {
      throw new Error("delete failed");
    });
    await renderPage();
    await openMenu();
    menuItem("Delete page")!.click();
    await flush();
    const dialog = dialogs().at(-1)!;
    const input = dialog.querySelector<HTMLInputElement>("input")!;
    input.value = PATH;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    buttonByText("Delete", dialog)!.click();
    await flush();
    expect(dialog.textContent).toContain("delete failed");

    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    dialog.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    await flush();
    expect(dialogs()).toHaveLength(0);
  });

  it("Escape in the same tick as the delete click keeps the dialog open", async () => {
    let resolveRemove!: () => void;
    h.remove.mockImplementationOnce(
      () => new Promise<undefined>((resolve) => { resolveRemove = () => resolve(undefined); }),
    );
    await renderPage();
    await openMenu();
    menuItem("Delete page")!.click();
    await flush();
    const dialog = dialogs().at(-1)!;
    const input = dialog.querySelector<HTMLInputElement>("input")!;
    input.value = PATH;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();

    // Sem `flush` entre os dois: o sinal de pendente ainda não chegou ao diálogo.
    buttonByText("Delete", dialog)!.click();
    dialog.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    await flush();

    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(dialogs()).toContain(dialog);
    resolveRemove();
    await flush();
  });

  it("edit: Cancel is before Save and the read menu is absent", async () => {
    await renderPage(true);
    expect(actionButtons().map((button) => button.getAttribute("aria-label"))).toEqual([
      "Cancel",
      "Save",
    ]);
    expect(menuTrigger()).toBeNull();
    expect(buttonByText("Delete page")).toBeUndefined();
  });

  it("menu: Escape closes it and returns focus to the trigger", async () => {
    await renderPage();
    const trigger = await openMenu();
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flush();

    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("menu: an outside pointer-down closes it", async () => {
    await renderPage();
    await openMenu();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await flush();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("delete: pending keeps the dialog open and disables confirmation", async () => {
    let resolveRemove!: () => void;
    h.remove.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          resolveRemove = () => resolve(undefined);
        }),
    );
    await renderPage();
    await openMenu();
    menuItem("Delete page")!.click();
    await flush();
    const dialog = dialogs().at(-1)!;
    const input = dialog.querySelector<HTMLInputElement>("input")!;
    input.value = PATH;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    const confirm = buttonByText("Delete", dialog)!;
    confirm.click();
    await flush();

    expect(dialogs()).toContain(dialog);
    expect(confirm.disabled).toBe(true);
    const cancel = buttonByText("Cancel", dialog)!;
    cancel.click();
    await flush();
    expect(dialogs()).toContain(dialog);
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flush();
    expect(dialogs()).toContain(dialog);
    resolveRemove();
    await flush();
  });

  it("restore and delete dialogs are mutually exclusive", async () => {
    await renderPage();
    await openMenu();
    menuItem("Restore…")!.click();
    await flush();
    expect(dialogs()).toHaveLength(1);

    await openMenu();
    menuItem("Delete page")!.click();
    await flush();
    expect(dialogs()).toHaveLength(1);
    expect(dialogs()[0].querySelector("input")).not.toBeNull();
  });

  it("does not offer page actions without admin permission", async () => {
    h.admin = false;
    await renderPage();
    expect(actionButtons()).toHaveLength(0);
    expect(menuTrigger()).toBeNull();
    expect(document.querySelector('button[aria-label="Edit"]')).toBeNull();
  });

  it("menu supports arrows, Home, End and Space activation", async () => {
    await renderPage();
    await openMenu();
    const restore = menuItem("Restore…")!;
    const remove = menuItem("Delete page")!;
    restore.focus();
    key(restore, "ArrowDown");
    await flush();
    expect(document.activeElement).toBe(remove);
    key(remove, "Home");
    await flush();
    expect(document.activeElement).toBe(restore);
    key(restore, "End");
    await flush();
    expect(document.activeElement).toBe(remove);
    key(remove, " ");
    await flush();
    expect(dialogs()).toHaveLength(1);
    expect(dialogs()[0].querySelector("input")).not.toBeNull();
  });
});
