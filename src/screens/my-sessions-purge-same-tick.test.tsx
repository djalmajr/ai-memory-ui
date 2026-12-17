import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Duplo clique no confirm do purge: `confirmPurge` tem de recusar a segunda
// chamada enquanto a primeira está em voo. A escrita do sinal `purgePending`
// só é visível depois do flush (Solid 2), então dois cliques no confirm no
// mesmo tick disparavam DOIS `POST purge {confirm:true}` da mesma sessão
// (corrida `my-sessions-double-purge-same-tick`; token Tear no cabeçalho de
// `my-sessions.tear.tsx`). A trava compartilhada (`exclusive`,
// `src/lib/exclusive.ts`) fecha a
// janela; o sinal continua desabilitando o botão.

const state = vi.hoisted(() => ({
  projects: [
    {
      workspace_id: "ws-1",
      workspace_name: "centralit",
      project_id: "p-1",
      project_name: "agility-v2",
      page_count: 0,
      session_count: 1,
      observation_count: 3,
      open_session_count: 1,
      last_updated: "",
      last_activity: "",
    },
  ],
  sessions: [
    {
      session_id: "s-alpha",
      cwd: "/tmp/e2e-sess-alpha",
      agent_kind: "pi",
      started_at: "2026-12-16T10:00:00Z",
      ended_at: null,
      observation_count: 3,
      actor_user: null,
    },
  ],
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
    if (key[0] === "management" && key[1] === "projects") {
      return { ...base, data: state.projects };
    }
    if (key[0] === "management" && key[1] === "sessions") {
      return { ...base, data: { sessions: state.sessions, page_size: 50 } };
    }
    return { ...base, data: undefined };
  },
}));

vi.mock("~/lib/management-api", () => ({
  isManagementRouteMissing: () => false,
  myProjects: vi.fn(async () => state.projects),
  mySessionObservations: vi.fn(async () => ({
    elided_other_scope: 0,
    page_size: 50,
    records: [],
    total: 0,
  })),
  mySessions: vi.fn(async () => ({ page_size: 50, sessions: state.sessions })),
  purgeMySession: vi.fn(async (_id: string, opts?: { confirm?: boolean; dry_run?: boolean }) => ({
    auto_improve_runs_deleted: 0,
    collateral_handoffs_denulled: 0,
    collateral_observations_deleted: 0,
    dry_run: opts?.dry_run ?? false,
    files_deleted: 0,
    files_failed: 0,
    handoffs_deleted: 0,
    observations_deleted: 1,
    pages_deleted: 0,
    removed_paths: [],
  })),
}));

vi.mock("~/components/shell", () => ({
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { purgeMySession } from "~/lib/management-api";

import { MySessionsScreen } from "./my-sessions";

// jsdom não tem ResizeObserver, que a ScrollArea da grade usa.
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

describe("confirmPurge: dois cliques no mesmo tick", () => {
  it("disparam um POST confirm:true por diálogo (a guarda síncrona vale antes do flush)", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <MySessionsScreen />, host);
    await tick();
    await tick();
    await tick();

    // Botão de purge da linha (aria-label "Delete session").
    const purgeBtn = Array.from(document.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-label") === "Delete session",
    );
    expect(purgeBtn, "botão de purge da linha").toBeDefined();
    purgeBtn!.click();
    await tick();
    await tick();
    await tick();

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog, "diálogo de purge (dry_run respondido)").not.toBeNull();
    const confirm = Array.from(dialog!.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Delete session",
    );
    expect(confirm, "botão confirmar do diálogo").toBeDefined();

    // Dois cliques no MESMO tick: o primeiro alcança `confirmPurge` (inicia
    // o POST confirm e liga a guarda); o segundo tem de ser recusado —
    // antes de qualquer flush de sinal/DOM do Solid.
    confirm!.click();
    confirm!.click();
    await tick();
    await tick();

    const calls = (purgeMySession as unknown as { mock: { calls: Array<[string, Record<string, unknown> | undefined]> } }).mock.calls;
    const confirms = calls.filter(([, opts]) => opts?.confirm === true);
    const dryRuns = calls.filter(([, opts]) => opts?.dry_run === true);
    expect(confirms, "um POST confirm:true só").toHaveLength(1);
    expect(dryRuns, "um dry_run (o do fluxo normal)").toHaveLength(1);
    dispose();
  });
});