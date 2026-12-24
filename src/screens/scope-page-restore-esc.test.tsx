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

const state = vi.hoisted(() => ({
  page: {
    body_markdown: "# Alpha\n",
    frontmatter: {},
    kind: "note",
    path: "notes/a.md",
    pinned: false,
    title: "Alpha",
    tier: "semantic",
  },
}));

vi.mock("@tanstack/solid-router", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const isPage = cfg.queryKey[0] === "page";
    return {
      data: isPage ? state.page : [],
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/admin-api", () => ({
  adminCheckpoints: vi.fn(async () => []),
  adminDeletePage: vi.fn(async () => undefined),
  adminPendingWrites: vi.fn(async () => []),
  adminRestorePage: vi.fn(async () => undefined),
  adminWritePage: vi.fn(async () => undefined),
}));

vi.mock("~/lib/api", () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
      this.name = "ApiError";
    }
  },
  readPage: vi.fn(async () => state.page),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  canAdminWrite: () => true,
  isAdminTier: () => true,
  tier: () => "admin",
}));

// O chrome do shell e o leitor de página não são o alvo: o teste é o Esc do
// RestoreDialog (markdown/tiptap não precisam entrar no jsdom).
vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => null,
  Shell: (props: { bar?: JSX.Element; children?: JSX.Element }) => <div>{props.bar}{props.children}</div>,
}));

vi.mock("~/components/page-reader", () => ({
  PagePathBreadcrumb: () => null,
  PageReader: () => null,
}));

import { ScopePageScreen } from "./scope-page";

// jsdom não tem ResizeObserver, que componentes de grade/área rolável usam.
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

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Scope page: o Esc do RestoreDialog fecha com preventDefault", () => {
  it("Esc no diálogo chama preventDefault e fecha", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <ScopePageScreen editing={false} path="notes/a.md" project="alpha" workspace="ws" />
      ),
      host,
    );
    await tick();
    await tick();

    const menuTrigger = document.querySelector<HTMLButtonElement>(
      '#page-body-actions button[aria-label="Actions"]',
    );
    expect(menuTrigger, "gatilho do menu da leitura").not.toBeNull();
    menuTrigger!.click();
    await tick();
    await tick();
    const restore = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
      (button) => (button.textContent ?? "").trim() === "Restore…",
    );
    expect(restore, "item Restore… do menu").toBeDefined();
    restore!.click();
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