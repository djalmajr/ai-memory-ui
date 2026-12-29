import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Revisão F4 (P3): `save`, `remove` e `restore` de `scope-page.tsx` são
// aplicações do `exclusive` sem teste de duplo clique no mesmo tick. `restore`
// é uma das que encadeiam `.then` em `Promise.resolve(...)` (mutante do
// review: retirar o wrapper faz o segundo clique lançar `TypeError:
// undefined.then` no listener do confirm) — coberto com o caso "segundo
// clique não lança".
//
// Harness no padrão de `scope-page-restore-404.test.tsx` (router, query e
// borda de API mockados; a cadeia editor/diálogo→trava é a de produção).

const PATH = "notes/gone.md";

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
    checkpoints: [] as Array<{ oid: string; short_oid: string; summary: string; time: number }>,
    invalidate: vi.fn(),
    pageMode: "data" as "data" | "notfound",
    refetches: new Map<string, ReturnType<typeof vi.fn>>(),
    remove: vi.fn(async () => undefined),
    restore: vi.fn(async () => undefined),
    write: vi.fn(async () => ({ path: PATH })),
  };
});

vi.mock("@tanstack/solid-router", () => ({
  useBlocker: () => undefined,
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { back: vi.fn(), forward: vi.fn(), location: { href: "/s/ws/alpha/pages/notes/a.md" } } }),
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const key = JSON.stringify(cfg.queryKey);
    if (!h.refetches.has(key)) h.refetches.set(key, vi.fn(async () => undefined));
    const refetch = h.refetches.get(key)!;
    const base = { error: null, isError: false, isPending: false, refetch };
    if (cfg.queryKey[0] === "page") {
      if (h.pageMode === "notfound") {
        return { ...base, data: undefined, error: new h.ApiError(404, "page not found"), isError: true };
      }
      return {
        ...base,
        data: {
          body_markdown: `# Título\n\nconteúdo de ${PATH}.`,
          frontmatter: {},
          id: "p1",
          kind: "semantic",
          path: PATH,
          pinned: false,
          tier: "semantic",
          title: "Título",
        },
      };
    }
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
  readPage: vi.fn(async () => {
    throw new h.ApiError(404, "page not found");
  }),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  canAdminWrite: () => true,
  isAdminTier: () => true,
  onIdentityChange: () => () => undefined,
  tier: () => "root",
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

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

function captureWindowErrors(): { errors: unknown[]; stop: () => void } {
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent) => {
    errors.push(event.error ?? event.message);
  };
  window.addEventListener("error", onError);
  return { errors, stop: () => window.removeEventListener("error", onError) };
}

async function renderPage(editing: boolean): Promise<() => void> {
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
  await flush();
  return dispose;
}

afterEach(() => {
  document.body.innerHTML = "";
  h.checkpoints = [];
  h.pageMode = "data";
  h.invalidate.mockClear();
  h.refetches.clear();
  h.remove.mockClear();
  h.restore.mockClear();
  h.write.mockClear();
  vi.clearAllMocks();
});

describe("scope-page: duplo clique no mesmo tick (revisão F4)", () => {
  it("save: duplo clique no botão Salva grava uma vez só", async () => {
    const dispose = await renderPage(true);

    const save = document.querySelector<HTMLButtonElement>('button[aria-label="Save"]');
    expect(save, "botão Salva do editor").toBeDefined();
    expect(save!.disabled, "editor com conteúdo habilita o Salva").toBe(false);
    save!.click();
    save!.click();
    await flush();

    expect(h.write, "a gravação é única").toHaveBeenCalledTimes(1);
    expect(h.write).toHaveBeenCalledWith(expect.objectContaining({ path: PATH, project: "alpha", workspace: "ws" }));
    dispose();
  });

  it("remove: duplo clique no confirm do diálogo de nome apaga uma vez só", async () => {
    const dispose = await renderPage(false);

    // O item "Delete page" vive no popover do menu (gatilho Ellipsis, aria-
    // label "Actions") da barra de ações da leitura.
    const menuTrigger = document.querySelector<HTMLButtonElement>(
      '#page-body-actions button[aria-label="Actions"]',
    );
    expect(menuTrigger, "gatilho do menu do editor").toBeDefined();
    menuTrigger!.click();
    await flush();

    const del = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
      (b) => (b.textContent ?? "").trim() === "Delete page",
    );
    expect(del, "item Delete page do menu").toBeDefined();
    del!.click();
    await flush();

    const dlg = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).at(-1)!;
    expect(dlg, "ConfirmNameDialog aberto").toBeTruthy();
    const input = dlg.querySelector<HTMLInputElement>("input")!;
    input.value = PATH;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();

    const confirm = Array.from(dlg.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Delete" && !b.disabled,
    );
    expect(confirm, "botão de confirmar do delete").toBeDefined();
    confirm!.click();
    confirm!.click();
    await flush();

    expect(h.remove, "o delete é único").toHaveBeenCalledTimes(1);
    dispose();
  });

  it("restore: duplo clique no confirm restaura uma vez só e o segundo clique não lança", async () => {
    const errors = captureWindowErrors();
    h.pageMode = "notfound";
    h.checkpoints = [
      { oid: "abc1234def5678", short_oid: "abc1234", summary: `write-page ws/alpha: ${PATH}`, time: 100 },
    ];
    const dispose = await renderPage(false);

    const offer = Array.from(document.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Restore page from history",
    );
    expect(offer, "oferta de restaurar do 404").toBeDefined();
    offer!.click();
    await flush();

    const dialogs = () => Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
    expect(dialogs().length, "RestoreDialog aberto").toBe(1);
    const rowRestore = dialogs()[0].querySelector<HTMLButtonElement>('button[aria-label="Restore"]');
    expect(rowRestore, "ação Restaurar da linha").toBeDefined();
    rowRestore!.click();
    await flush();

    expect(dialogs().length, "ConfirmDialog do restore").toBe(2);
    const confirm = Array.from(dialogs()[1].querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Restore" && !b.disabled,
    );
    expect(confirm, "botão de confirmar do restore").toBeDefined();
    confirm!.click();
    confirm!.click();
    await flush();

    expect(h.restore, "o restore é único").toHaveBeenCalledTimes(1);
    expect(errors.errors, "o segundo clique não lança (wrapper Promise.resolve)").toEqual([]);
    errors.stop();
    dispose();
  });
});