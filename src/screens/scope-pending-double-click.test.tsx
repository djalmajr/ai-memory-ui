import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Revisão F4 (P3): `reject` de `scope-pending.tsx` é a aplicação do
// `exclusive` sem teste de duplo clique no mesmo tick (o review listou
// `scope-pending reject` entre as que perdem a trava sem nenhum teste
// falhar; `approve` já tem o teste de `scope-pending.test.tsx`). Mesmo
// harness e mesmo padrão.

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
  adminApprovePendingWrite: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminPendingWrite: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminPendingWriteDiff: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminPendingWrites: vi.fn(async () => state.proposals),
  adminRejectPendingWrite: vi.fn(async () => ({ status: "rejected" })),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  isAdminTier: () => true,
  canAdminWrite: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: JSX.Element }) => <div>{props.children}</div>,
}));

import { adminRejectPendingWrite } from "~/lib/admin-api";

import { ScopePendingScreen } from "./scope-pending";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

afterEach(() => {
  document.body.innerHTML = "";
  state.proposals = [];
  vi.clearAllMocks();
});

describe("scope-pending: duplo clique no confirm do reject (revisão F4)", () => {
  it("rejeita a proposta uma vez só (a trava vale antes do flush)", async () => {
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
    await flush();

    const row = Array.from(document.querySelectorAll("tr")).find((r) =>
      r.textContent?.includes("Proposta de teste"),
    );
    expect(row, "linha da proposta").toBeDefined();
    row!.click();
    await flush();
    await flush();

    const cardReject = Array.from(document.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Reject",
    );
    expect(cardReject, "botão Reject do cartão").toBeDefined();
    cardReject!.click();
    await flush();

    const dlg = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dlg, "diálogo de confirmação do reject").not.toBeNull();
    const confirm = Array.from(dlg!.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Reject" && !b.disabled,
    );
    expect(confirm, "botão confirmar do diálogo").toBeDefined();

    // Dois cliques no MESMO tick no confirm: o primeiro alcança `reject`
    // (trava ligada antes do primeiro `await`); o segundo é ignorado.
    confirm!.click();
    confirm!.click();
    await flush();

    expect(adminRejectPendingWrite, "a rejeição é única").toHaveBeenCalledTimes(1);
    expect(adminRejectPendingWrite).toHaveBeenCalledWith(
      { project: "agility-v2", workspace: "centralit" },
      "prop-1",
      "",
    );
    dispose();
  });
});