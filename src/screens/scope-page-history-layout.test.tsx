import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

const LONG_SUMMARY = `session 4894557a: ${"um resumo muito longo sem quebra ".repeat(20)}`;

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
  checkpoints: [] as unknown[],
}));

vi.mock("@tanstack/solid-router", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const data =
      cfg.queryKey[0] === "page"
        ? state.page
        : cfg.queryKey[1] === "checkpoints"
          ? state.checkpoints
          : [];
    return {
      data,
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/admin-api", () => ({
  adminCheckpoints: vi.fn(async () => state.checkpoints),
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

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Scope page: o histórico de checkpoints não abre scroll horizontal", () => {
  it("a tabela usa layout fixo e o resumo longo fica truncado na coluna", async () => {
    state.checkpoints = [
      { oid: "675b59843063aaaa", short_oid: "675b59843063", summary: LONG_SUMMARY, time: 1_766_000_000 },
    ];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => <ScopePageScreen editing={false} path="notes/a.md" project="alpha" workspace="ws" />,
      host,
    );
    await tick();
    await tick();

    const menuTrigger = document.querySelector<HTMLButtonElement>(
      '#page-body-actions button[aria-label="Actions"]',
    )!;
    expect(menuTrigger, "gatilho do menu da leitura").not.toBeNull();
    menuTrigger.click();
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
    const table = dialog!.querySelector("table");
    expect(table, "tabela de checkpoints não encontrada").not.toBeNull();
    // Sem `table-fixed`, o navegador dimensiona a coluna pelo conteúdo e o
    // `truncate` não corta: o resumo longo alarga a tabela além do diálogo.
    expect(table!.classList.contains("table-fixed")).toBe(true);
    const cell = Array.from(dialog!.querySelectorAll("td")).find((td) =>
      td.textContent?.startsWith("session 4894557a"),
    );
    expect(cell, "célula do resumo não encontrada").toBeDefined();
    expect(cell!.classList.contains("truncate")).toBe(true);
    dispose();
  });
});
