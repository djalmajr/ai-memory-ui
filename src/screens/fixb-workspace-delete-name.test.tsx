import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Grupo 2 da fatia B1 (J8-F1, J8-F3): "Apagar workspace" confirmava sem
// digitação e sem aviso de irreversibilidade. Agora o cartão avisa
// "This cannot be undone." e o diálogo exige digitar o nome do workspace
// (mesmo padrão do `ConfirmNameDialog`): Confirmar só habilita com o nome
// exato.

const h = vi.hoisted(() => ({
  deleteCalls: [] as Array<[string, boolean]>,
}));

vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const base = {
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
    if (cfg.queryKey.includes("projects")) {
      return {
        ...base,
        data: [
          { last_updated: null, page_count: 1, project_name: "e2e-proj", workspace_name: "e2e-ws" },
        ],
      };
    }
    if (cfg.queryKey.includes("overview")) return { ...base, data: null };
    return { ...base, data: [] };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/admin-api", () => ({
  adminDeleteWorkspace: vi.fn(async (workspace: string, force = false) => {
    h.deleteCalls.push([workspace, force]);
  }),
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
  listProjectsForWorkspace: vi.fn(async () => []),
  listWorkspaces: vi.fn(async () => [
    { last_updated: null, page_count: 0, project_count: 0, workspace_name: "e2e-ws" },
    { last_updated: null, page_count: 0, project_count: 0, workspace_name: "other-ws" },
  ]),
  workspaceOverview: vi.fn(async () => null),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  isAdminTier: () => true,
  canAdminWrite: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  Shell: (props: { children?: JSX.Element }) => <div>{props.children}</div>,
}));

import { WorkspaceDetailScreen } from "./workspace-detail";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
  h.deleteCalls.length = 0;
});

function fill(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function openDangerZone(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(() => <WorkspaceDetailScreen workspace="e2e-ws" />, host);
  await tick();
  await tick();

  const dangerTab = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
    (tab) => (tab.textContent ?? "").trim() === "Danger zone",
  );
  if (!dangerTab) throw new Error("aba 'Danger zone' não encontrada");
  dangerTab.click();
  await tick();
  await tick();

  // Cartão "Delete workspace": o div que tem o span como filho direto.
  const heading = Array.from(document.querySelectorAll("span")).find(
    (el) => (el.textContent ?? "").trim() === "Delete workspace",
  );
  if (!heading) throw new Error("cartão 'Delete workspace' não encontrado");
  return heading.parentElement as HTMLElement;
}

describe("workspace-detail-projects: apagar workspace exige digitar o nome", () => {
  it("o cartão avisa que a ação é irreversível antes de qualquer clique", async () => {
    const card = await openDangerZone();
    expect(card.textContent).toContain("This cannot be undone.");
  });

  it("Confirmar só habilita com o nome exato; nome errado mantém desabilitado", async () => {
    const card = await openDangerZone();
    const openButton = Array.from(card.querySelectorAll("button")).find(
      (button) => (button.textContent ?? "").trim() === "Confirm",
    );
    if (!openButton) throw new Error("botão 'Confirm' do cartão não encontrado");
    openButton.click();
    await tick();
    await tick();

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) throw new Error("diálogo não abriu");
    expect(dialog.textContent).toContain("Type e2e-ws to confirm");
    expect(dialog.textContent).toContain("This cannot be undone.");

    const confirm = () =>
      Array.from(dialog.querySelectorAll("button")).find(
        (button) => (button.textContent ?? "").trim() === "Delete workspace",
      ) as HTMLButtonElement;
    const input = dialog.querySelector<HTMLInputElement>("input");
    if (!input) throw new Error("campo de digitação não encontrado");

    // Invariante (J8-F1): sem digitação — e com digitação errada — o
    // confirmar fica desabilitado; o mutante que libere o botão é pego aqui.
    expect(confirm().disabled).toBe(true);
    fill(input, "e2e-w");
    await tick();
    expect(confirm().disabled).toBe(true);
    fill(input, "E2E-WS");
    await tick();
    expect(confirm().disabled).toBe(true);
    fill(input, "e2e-ws");
    await tick();
    expect(confirm().disabled).toBe(false);

    confirm().click();
    await tick();
    await tick();
    expect(h.deleteCalls).toEqual([["e2e-ws", false]]);
  });

  it("Forçar marcado segue como force=true", async () => {
    const card = await openDangerZone();
    const force = card.querySelector<HTMLButtonElement>('[role="checkbox"]');
    if (!force) throw new Error("checkbox 'Forçar' não encontrado");
    force.click();
    await tick();
    expect(force.getAttribute("aria-checked")).toBe("true");

    const openButton = Array.from(card.querySelectorAll("button")).find(
      (button) => (button.textContent ?? "").trim() === "Confirm",
    ) as HTMLButtonElement;
    openButton.click();
    await tick();
    await tick();

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) throw new Error("diálogo não abriu");
    const input = dialog.querySelector<HTMLInputElement>("input");
    if (!input) throw new Error("campo de digitação não encontrado");
    fill(input, "e2e-ws");
    await tick();
    const confirm = Array.from(dialog.querySelectorAll("button")).find(
      (button) => (button.textContent ?? "").trim() === "Delete workspace",
    ) as HTMLButtonElement;
    confirm.click();
    await tick();
    await tick();
    expect(h.deleteCalls).toEqual([["e2e-ws", true]]);
  });
});