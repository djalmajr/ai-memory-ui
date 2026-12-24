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

// Fatia B2, grupo foco (J3-F9): ao fechar o diálogo de restore, o foco volta
// ao gatilho — o botão "Restaurar" do leitor — em vez de cair no `body`. O
// diálogo continua recebendo o foco ao abrir (para o Esc chegar ao próprio
// `onKeyDown`); o cleanup do `onSettled` devolve o foco ao elemento focado
// quando o diálogo montou (mesmo padrão do RestoreHelpDialog do /backups).

const state = vi.hoisted(() => ({
  page: {
    body_markdown: "# Alpha\n",
    frontmatter: {},
    kind: "note",
    links: [],
    backlinks: [],
    path: "notes/a.md",
    pinned: false,
    project: "e2e-proj",
    supersedes: null,
    tier: "semantic",
    title: "Alpha",
    updated_at: "2026-01-01T00:00:00Z",
    workspace: "e2e-ws",
  },
}));

vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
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
  canAdminWrite: () => true,
  isAdminTier: () => true,
  tier: () => "root",
}));

// O chrome do shell e o leitor de página não são o alvo: o teste é o foco do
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

async function mount(): Promise<() => void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <ScopePageScreen editing={false} path="notes/a.md" project="e2e-proj" workspace="e2e-ws" />
    ),
    host,
  );
  await tick();
  await tick();
  return dispose;
}

async function openRestore(): Promise<HTMLButtonElement> {
  const trigger = document.querySelector<HTMLButtonElement>(
    '#page-body-actions button[aria-label="Actions"]',
  );
  expect(trigger, "gatilho do menu da leitura").not.toBeNull();
  trigger!.focus();
  trigger!.click();
  await tick();
  await tick();
  const restore = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
    (button) => (button.textContent ?? "").trim() === "Restore…",
  );
  expect(restore, "item Restore… do menu").toBeDefined();
  restore!.click();
  await tick();
  await tick();
  return trigger!;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("backups-checkpoints: o foco volta ao botão Restaurar do leitor ao fechar o diálogo", () => {
  it("abrir → Esc → o foco está de volta no gatilho (não no body)", async () => {
    const dispose = await mount();

    const trigger = await openRestore();

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    // O diálogo recebe o foco ao abrir.
    expect(document.activeElement).toBe(dialog);

    dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    await tick();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    // J3-F9: o foco volta ao gatilho, não para o `body`.
    expect(document.activeElement).toBe(trigger);
    dispose();
  });

  it("controle: fechar pelo botão de fechar também devolve o foco ao gatilho", async () => {
    const dispose = await mount();

    const trigger = await openRestore();

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const closeButton = dialog?.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
    expect(closeButton).not.toBeNull();
    closeButton?.click();
    await tick();
    await tick();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    dispose();
  });
});