import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Defeitos 2 e 3: o leitor de uma página apagada (404) oferece "Restaurar"
// quando o engine tem histórico do caminho (o mesmo RestoreDialog), e o
// restore bem-sucedido invalida a lista da Wiki do escopo (`["pages", ws,
// proj]`) em vez de esperar o `staleTime` de 15 s. Sem histórico, o estado de
// erro fica como está.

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
    refetches: new Map<string, ReturnType<typeof vi.fn>>(),
    restore: vi.fn(async () => undefined),
  };
});

vi.mock("@tanstack/solid-router", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const key = JSON.stringify(cfg.queryKey);
    if (!h.refetches.has(key)) h.refetches.set(key, vi.fn(async () => undefined));
    const refetch = h.refetches.get(key)!;
    const base = { error: null, isError: false, isPending: false, refetch };
    if (cfg.queryKey[0] === "page") {
      return { ...base, data: undefined, error: new h.ApiError(404, "page not found"), isError: true };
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
  adminDeletePage: vi.fn(async () => undefined),
  adminPendingWrites: vi.fn(async () => []),
  adminRestorePage: h.restore,
  adminWritePage: vi.fn(async () => undefined),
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

const tick = () => new Promise((r) => setTimeout(r, 0));

const PATH = "notes/gone.md";
const buttonByText = (text: string, scope: ParentNode = document) =>
  Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent?.trim() === text,
  );

async function renderPage() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => <ScopePageScreen editing={false} path={PATH} project="alpha" workspace="ws" />,
    host,
  );
  await tick();
  await tick();
  return dispose;
}

afterEach(() => {
  document.body.innerHTML = "";
  h.checkpoints = [];
  h.invalidate.mockClear();
  h.refetches.clear();
  h.restore.mockClear();
  vi.clearAllMocks();
});

describe("Scope page: restaurar página apagada (404) com histórico no wiki", () => {
  it("404 com checkpoint do caminho oferece Restaurar; confirmar invalida a lista da Wiki", async () => {
    h.checkpoints = [
      {
        oid: "abc1234def5678",
        short_oid: "abc1234",
        summary: "write-page ws/alpha: notes/gone.md",
        time: 100,
      },
    ];
    const dispose = await renderPage();

    // Estado de erro presente (como hoje) + a oferta nova.
    expect(document.body.textContent).toContain("Could not load");
    const restoreButton = buttonByText("Restore page from history");
    expect(restoreButton, "botão de restaurar do 404 não encontrado").toBeTruthy();
    restoreButton!.click();
    await tick();
    await tick();

    // O mesmo RestoreDialog do leitor: linha do checkpoint + ação Restaurar
    // (o botão da linha é só ícone: o nome acessível é o aria-label).
    const dialogs = () => document.querySelectorAll<HTMLElement>('[role="dialog"]');
    expect(dialogs().length).toBe(1);
    expect(document.body.textContent).toContain("write-page ws/alpha: notes/gone.md");
    const rowRestore = dialogs()[0].querySelector<HTMLButtonElement>(
      'button[aria-label="Restore"]',
    );
    expect(rowRestore, "ação Restaurar da linha não encontrada").toBeTruthy();
    rowRestore!.click();
    await tick();
    await tick();

    // Confirmação (segundo diálogo) → restore → onRestored fecha o diálogo,
    // recarrega a página e invalida a lista da Wiki do escopo.
    expect(dialogs().length).toBe(2);
    const confirm = buttonByText("Restore", dialogs()[dialogs().length - 1]);
    expect(confirm, "botão de confirmar não encontrado").toBeTruthy();
    confirm!.click();
    await tick();
    await tick();
    await tick();

    expect(h.restore).toHaveBeenCalled();
    expect(h.invalidate).toHaveBeenCalledWith(["pages", "ws", "alpha"]);
    const pageRefetch = h.refetches.get(JSON.stringify(["page", "ws", "alpha", PATH]));
    expect(pageRefetch, "refetch da página não encontrado").toBeTruthy();
    expect(pageRefetch!).toHaveBeenCalled();
    expect(dialogs().length).toBe(0);
    dispose();
  });

  it("checkpoint de outro caminho ou de outro escopo não oferece Restaurar", async () => {
    h.checkpoints = [
      { oid: "a1", short_oid: "a1", summary: "write-page ws/alpha: notes/gone.md.bak", time: 100 },
      { oid: "b2", short_oid: "b2", summary: "write-page ws/beta: notes/gone.md", time: 101 },
      { oid: "c3", short_oid: "c3", summary: "write-page ws/alpha: x/notes/gone.md/y", time: 102 },
    ];
    const dispose = await renderPage();

    expect(document.body.textContent).toContain("Could not load");
    expect(buttonByText("Restore page from history")).toBeUndefined();
    dispose();
  });

  it("404 sem histórico do caminho mantém o estado de erro de sempre", async () => {
    h.checkpoints = [];
    const dispose = await renderPage();

    expect(document.body.textContent).toContain("Could not load");
    expect(document.body.textContent).toContain("Try again");
    expect(buttonByText("Restore page from history")).toBeUndefined();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    dispose();
  });
});