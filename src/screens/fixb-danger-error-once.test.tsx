import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Grupo 4 da fatia B1 (r10-F6): o mesmo erro era renderizado três vezes —
// uma em cada ação da zona de risco (`error={actionError()}` nos três
// `TypedConfirm`). O erro agora aparece só na ação que falhou, uma vez.

// O engine recusa com o texto cru abaixo; a B2 (r10-F5) exige que a tela
// mostre o texto mapeado do catálogo, não o cru.
const RAW_ERROR = "admin operation is root-only in multi-user mode";
const ERROR = "Admin operation is root-only in multi-user mode.";

const h = vi.hoisted(() => ({
  failRename: true,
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
  adminRenameWorkspace: vi.fn(async () => {
    if (h.failRename) throw new ApiErrorStub(403, RAW_ERROR);
  }),
}));

// `ApiError` precisa ser a mesma classe que a tela importa (o mapeamento de
// erros diferencia por mensagem, mas o stub mantém o shape do `ApiError`):
// a classe vive no mock de `~/lib/api`, então o stub do rename usa o mesmo
// construtor via hoisted.
class ApiErrorStub extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "ApiError";
  }
}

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
  h.failRename = true;
});

async function openDangerZone(): Promise<void> {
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
}

function cardByHeading(heading: string): HTMLElement {
  const el = Array.from(document.querySelectorAll("span")).find(
    (span) => (span.textContent ?? "").trim() === heading,
  );
  if (!el) throw new Error(`cartão '${heading}' não encontrado`);
  return el.parentElement as HTMLElement;
}

describe("user-overview-no-admin: o erro aparece uma vez", () => {
  it("falha no renomear: o erro aparece uma única vez, no diálogo da ação", async () => {
    await openDangerZone();

    // Cartão "Rename workspace": digita o novo nome e confirma.
    const card = cardByHeading("Rename workspace");
    const input = card.querySelector<HTMLInputElement>("label input");
    if (!input) throw new Error("campo 'New name' não encontrado");
    input.value = "e2e-ws-renomeado";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();

    const openButton = Array.from(card.querySelectorAll("button")).find(
      (button) => (button.textContent ?? "").trim() === "Confirm",
    ) as HTMLButtonElement;
    openButton.click();
    await tick();
    await tick();

    const dialogButtons = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] button'));
    const dialogConfirm = dialogButtons.find(
      (button) => (button.textContent ?? "").trim() === "Confirm",
    );
    if (!dialogConfirm) throw new Error("Confirmar do diálogo não encontrado");
    dialogConfirm.click();
    await tick();
    await tick();
    await tick();

    // O erro está no diálogo da ação que falhou…
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain(ERROR);
    // …e uma única vez no documento (o mutante que compartilha `actionError`
    // entre as ações, ou que mantenhe o <p> sob cada botão, rende 3–4×).
    const occurrences = (document.body.innerHTML.match(/admin operation is root-only/gi) ?? []).length;
    expect(occurrences).toBe(1);
    const alerts = Array.from(document.querySelectorAll('[role="alert"]')).filter((alert) =>
      (alert.textContent ?? "").includes(ERROR),
    );
    expect(alerts.length).toBe(1);

    // Os outros cartões da zona não exibem o erro (sem diálogo aberto).
    expect(cardByHeading("Merge workspace").textContent).not.toContain(ERROR);
    expect(cardByHeading("Delete workspace").textContent).not.toContain(ERROR);

    // Caso discriminante do roteamento por ação: fecha o diálogo do rename,
    // escolhe o destino e abre o diálogo do merge — o erro do rename NÃO pode
    // aparecer na ação seguinte (o mutante que compartilha `actionError`
    // entre os cartões é pego aqui).
    const cancel = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] button')).find(
      (button) => (button.textContent ?? "").trim() === "Cancel",
    );
    if (!cancel) throw new Error("Cancelar do diálogo não encontrado");
    cancel.click();
    await tick();
    await tick();

    const mergeCard = cardByHeading("Merge workspace");
    const destLabel = Array.from(mergeCard.querySelectorAll("label")).find((label) =>
      (label.textContent ?? "").includes("Destination"),
    ) as HTMLElement;
    if (!destLabel) throw new Error("rótulo 'Destination' não encontrado");
    (destLabel.querySelector("button") as HTMLButtonElement).click();
    await tick();
    await tick();
    const option = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
      (el) => (el.textContent ?? "").trim() === "other-ws",
    );
    if (!option) throw new Error("opção 'other-ws' não encontrada");
    option.click();
    await tick();
    await tick();

    const mergeConfirm = Array.from(mergeCard.querySelectorAll("button")).find(
      (button) => (button.textContent ?? "").trim() === "Confirm",
    ) as HTMLButtonElement;
    mergeConfirm.click();
    await tick();
    await tick();
    const mergeDialog = document.querySelector('[role="dialog"]');
    expect(mergeDialog?.textContent).not.toContain(ERROR);
  });

  it("controle: ação sem falha não produz erro em lugar nenhum", async () => {
    h.failRename = false;
    await openDangerZone();

    const card = cardByHeading("Rename workspace");
    const input = card.querySelector<HTMLInputElement>("label input");
    if (!input) throw new Error("campo 'New name' não encontrado");
    input.value = "e2e-ws-renomeado";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();

    const openButton = Array.from(card.querySelectorAll("button")).find(
      (button) => (button.textContent ?? "").trim() === "Confirm",
    ) as HTMLButtonElement;
    openButton.click();
    await tick();
    await tick();
    const dialogConfirm = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] button')).find(
      (button) => (button.textContent ?? "").trim() === "Confirm",
    );
    if (!dialogConfirm) throw new Error("Confirmar do diálogo não encontrado");
    dialogConfirm.click();
    await tick();
    await tick();
    await tick();

    expect(document.body.innerHTML).not.toContain("root-only");
  });
});