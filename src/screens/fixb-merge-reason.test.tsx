import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Grupo 3 da fatia B1 (J9-F4): o "Confirmar" do merge ficava desabilitado
// sem dizer por quê. Agora o motivo aparece sob o botão enquanto o destino
// não for escolhido ("Choose the destination workspace.") e some quando há
// destino — desabilitado ⇔ motivo visível.

const h = vi.hoisted(() => ({}));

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
    if (cfg.queryKey.includes("workspaces")) {
      return {
        ...base,
        data: [
          { last_updated: null, page_count: 0, project_count: 1, workspace_name: "e2e-ws" },
          { last_updated: null, page_count: 0, project_count: 0, workspace_name: "other-ws" },
        ],
      };
    }
    return { ...base, data: [] };
  },
  useInvalidate: () => vi.fn(),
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

const REASON = "Choose the destination workspace.";

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
  void h;
});

async function openMergeCard(): Promise<HTMLElement> {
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

  const heading = Array.from(document.querySelectorAll("span")).find(
    (el) => (el.textContent ?? "").trim() === "Merge workspace",
  );
  if (!heading) throw new Error("cartão 'Merge workspace' não encontrado");
  return heading.parentElement as HTMLElement;
}

describe("workspaces-index-search: o motivo do merge desabilitado aparece", () => {
  it("sem destino: Confirmar desabilitado e o motivo visível; com destino: motivo some", async () => {
    const card = await openMergeCard();

    const confirm = Array.from(card.querySelectorAll("button")).find(
      (button) => (button.textContent ?? "").trim() === "Confirm",
    ) as HTMLButtonElement;
    // Invariante (J9-F4): desabilitado sem motivo visível é o defeito.
    expect(confirm.disabled).toBe(true);
    expect(card.textContent).toContain(REASON);

    // Escolhe o destino no Select "Destination" (trigger do listbox dentro
    // do rótulo).
    const labels = Array.from(card.querySelectorAll("label"));
    const destLabel = labels.find((label) =>
      (label.textContent ?? "").includes("Destination"),
    ) as HTMLElement;
    if (!destLabel) throw new Error("rótulo 'Destination' não encontrado");
    const trigger = destLabel.querySelector("button");
    if (!trigger) throw new Error("trigger do Select não encontrado");
    trigger.click();
    await tick();
    await tick();

    const option = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
      (el) => (el.textContent ?? "").trim() === "other-ws",
    );
    if (!option) throw new Error("opção 'other-ws' não encontrada");
    option.click();
    await tick();
    await tick();

    expect(card.textContent).not.toContain(REASON);
    expect(confirm.disabled).toBe(false);
  });
});