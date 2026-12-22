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
  projects: [
    {
      workspace_name: "centralit",
      project_name: "alpha",
      page_count: 3,
      last_updated: "2026-01-01T00:00:00Z",
    },
  ],
  overview: {
    handoff: null,
    briefing: {
      counts: { pages_latest: 0, pages_all: 0, sessions: 0, observations: 0 },
      activity_7d: { sessions: 0, observations: 0, pages_updated: 0 },
      activity_30d: { sessions: 0, observations: 0, pages_updated: 0 },
    },
    health: { stale: 0, duplicates: 0, orphans: 0 },
  },
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: string[] }) => {
    const cfg = factory();
    const data = cfg.queryKey.includes("projects")
      ? state.projects
      : cfg.queryKey.includes("overview")
        ? state.overview
        : [];
    return {
      data,
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
  },
}));

vi.mock("~/lib/admin-api", () => ({
  adminDeleteWorkspace: vi.fn(async () => undefined),
  adminMergeWorkspace: vi.fn(async () => undefined),
  adminMoveProject: vi.fn(async () => undefined),
  adminPurgeProject: vi.fn(async () => undefined),
  adminRenameProject: vi.fn(async () => undefined),
  adminRenameWorkspace: vi.fn(async () => undefined),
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
  listProjectsForWorkspace: vi.fn(async () => state.projects),
  listWorkspaces: vi.fn(async () => []),
  workspaceOverview: vi.fn(async () => state.overview),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  canAdminWrite: () => true,
  isAdminTier: () => true,
  tier: () => "admin",
}));

vi.mock("~/components/shell", () => ({
  Shell: (props: { children?: unknown }) => props.children,
}));

vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
}));

import { adminPurgeProject } from "~/lib/admin-api";

import { PurgeProjectDialog, WorkspaceDetailScreen } from "./workspace-detail";

// jsdom não tem ResizeObserver, que a ScrollArea da grade usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

function mount(over: Partial<Parameters<typeof PurgeProjectDialog>[0]> = {}) {
  const props = {
    error: null,
    force: false,
    pending: false,
    project: "alpha",
    onClose: vi.fn(),
    onConfirm: vi.fn(),
    onForceChange: vi.fn(),
    ...over,
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <PurgeProjectDialog {...props} />, host);
  return { props, dispose };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("WorkspaceDetailScreen: purga envia o Forçar marcado", () => {
  it("marcar Forçar e confirmar chama adminPurgeProject(..., true)", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <WorkspaceDetailScreen workspace="centralit" />, host);
    await tick();
    await tick();

    const purgeButton = document.querySelector<HTMLButtonElement>('button[aria-label="Purge"]')!;
    expect(purgeButton).not.toBeNull();
    purgeButton.click();
    await tick();
    await tick();

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    const force = dialog.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
    expect(force).not.toBeNull();
    force.click();
    await tick();
    expect(force.getAttribute("aria-checked")).toBe("true");

    const confirm = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      /Confirmar|Confirm/.test(b.textContent ?? ""),
    )!;
    confirm.click();
    await tick();
    await tick();
    await tick();

    expect(adminPurgeProject).toHaveBeenCalledTimes(1);
    expect(adminPurgeProject).toHaveBeenCalledWith(
      { project: "alpha", workspace: "centralit" },
      true,
    );
    dispose();
  });
});

describe("PurgeProjectDialog: purga como modal", () => {
  it("renderiza role=dialog com nome do projeto, Forçar e Cancelar/Confirmar", async () => {
    const { dispose } = mount();
    await tick();

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("alpha");
    expect(dialog!.textContent).toMatch(/Forçar|Force/);
    expect(dialog!.textContent).toMatch(/Cancelar|Cancel/);
    expect(dialog!.textContent).toMatch(/Confirmar|Confirm/);
    dispose();
  });

  it("Confirmar chama onConfirm uma vez; pendente desabilita e rotula carregando", async () => {
    const { props, dispose } = mount();
    await tick();
    const buttons = Array.from(document.querySelectorAll('[role="dialog"] button'));
    const confirm = buttons.find((b) => /Confirmar|Confirm/.test(b.textContent ?? ""))! as HTMLElement;
    confirm.click();
    await tick();
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
    dispose();

    const pending = mount({ pending: true });
    await tick();
    const pButtons = Array.from(document.querySelectorAll('[role="dialog"] button'));
    const pConfirm = pButtons.find(
      (b) => (b as HTMLButtonElement).disabled && /Carregando|Loading/.test(b.textContent ?? ""),
    );
    expect(pConfirm).toBeDefined();
    expect(pButtons.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    pending.dispose();
  });

  it("Esc fecha o diálogo quando não está pendente", async () => {
    const { props, dispose } = mount();
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    dialog.dispatchEvent(event);
    // O diálogo é dono do Esc: `preventDefault` marca isso para quem ouve o
    // Esc no documento (o popover do nó no /graph não fecha por cima dele).
    expect(event.defaultPrevented).toBe(true);
    await tick();
    expect(props.onClose).toHaveBeenCalledTimes(1);
    dispose();
  });

  it("Esc não fecha o diálogo pendente", async () => {
    const { props, dispose } = mount({ pending: true });
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    dialog.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    await tick();
    expect(props.onClose).not.toHaveBeenCalled();
    dispose();
  });

  it("foco vai para o diálogo ao abrir", async () => {
    const { dispose } = mount();
    await tick();
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(document.activeElement).toBe(dialog);
    dispose();
  });

  it("erro aparece dentro do diálogo (que continua aberto)", async () => {
    const { dispose } = mount({ error: "boom-purge" });
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("boom-purge");
    dispose();
  });
});
