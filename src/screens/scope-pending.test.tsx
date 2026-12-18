import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Duplo clique no confirm do diálogo de aprovação, no mesmo tick: o botão só
// desabilita depois do flush (escrita escalonada do sinal `busy`), então um
// segundo clique no mesmo tick aprovava a proposta duas vezes. A ação agora é
// travada pelo `exclusive` compartilhado (`src/lib/exclusive.ts`).

const state = vi.hoisted(() => ({
  proposals: [] as Array<Record<string, unknown>>,
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const key = (cfg.queryKey ?? []) as string[];
    const base = {
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
    if (key[0] === "admin" && key[1] === "pending-writes") {
      return { ...base, data: state.proposals };
    }
    return { ...base, data: undefined };
  },
}));

vi.mock("~/lib/admin-api", () => ({
  adminApprovePendingWrite: vi.fn(async () => ({ page_id: "p-1", status: "approved" })),
  adminPendingWrite: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminPendingWriteDiff: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminPendingWrites: vi.fn(async () => state.proposals),
  adminRejectPendingWrite: vi.fn(async () => {
    throw new Error("not used");
  }),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  isAdminTier: () => true,
  canAdminWrite: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { adminApprovePendingWrite } from "~/lib/admin-api";

import { ScopePendingScreen } from "./scope-pending";

// jsdom não tem ResizeObserver, que a ScrollArea usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("ScopePendingScreen: clique duplo no mesmo tick", () => {
  it("aprovam a proposta uma vez só (a trava vale antes do flush)", async () => {
    state.proposals = [
      {
        confidence: 0.9,
        decided_at: null,
        id: "prop-1",
        kind: "semantic",
        operation: "update",
        project_id: "p-1",
        run_id: "run-1",
        staged_at: 1,
        status: "pending",
        target_path: "notes/proposta.md",
        title: "Proposta de teste",
        workspace_id: "ws-1",
      },
    ];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => <ScopePendingScreen project="agility-v2" workspace="centralit" />,
      host,
    );
    await tick();
    await tick();

    // O cartão de ações (com o botão Approve) aparece abaixo da grade só
    // depois que a linha é selecionada (`onRow`).
    const row = Array.from(document.querySelectorAll("tr")).find((r) =>
      r.textContent?.includes("Proposta de teste"),
    );
    expect(row, "linha da proposta").toBeDefined();
    row!.click();
    await tick();
    await tick();

    // Botão "Approve" do cartão da proposta abre o diálogo de confirmação.
    const cardApprove = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Approve",
    );
    expect(cardApprove, "botão Approve do cartão").toBeDefined();
    cardApprove!.click();
    await tick();
    await tick();

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog, "diálogo de confirmação").not.toBeNull();
    const confirm = Array.from(dialog!.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Approve",
    );
    expect(confirm, "botão confirmar do diálogo").toBeDefined();

    // Dois cliques no MESMO tick no confirm: o primeiro alcança `approve`
    // (trava ligada antes do primeiro `await`); o segundo é ignorado — antes
    // de qualquer flush de sinal/DOM do Solid.
    confirm!.click();
    confirm!.click();
    await tick();
    await tick();

    expect(adminApprovePendingWrite, "a aprovação é única").toHaveBeenCalledTimes(1);
    expect(adminApprovePendingWrite).toHaveBeenCalledWith(
      { project: "agility-v2", workspace: "centralit" },
      "prop-1",
    );
    dispose();
  });
});