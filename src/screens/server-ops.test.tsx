import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Duplo clique no mesmo tick numa ação de ops: o botão só desabilita depois
// do flush (escrita escalonada do sinal), então um segundo clique no mesmo
// tick duplicava a requisição. As ações agora são travadas pelo `exclusive`
// compartilhado (`src/lib/exclusive.ts`).

vi.mock("~/lib/query", () => ({
  useQuery: () => ({
    data: [],
    error: null,
    isError: false,
    isPending: false,
    refetch: vi.fn(async () => undefined),
  }),
}));

vi.mock("~/lib/admin-api", () => ({
  adminBackup: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminCheckpoints: vi.fn(async () => []),
  adminCommit: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminExportOkf: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminProjects: vi.fn(async () => []),
  adminReorg: vi.fn(async () => {
    throw new Error("not used");
  }),
}));

vi.mock("~/lib/auth", () => ({
  canAdminWrite: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

// O card de compact (também renderizado nesta tela) traz a máquina de poll de
// `~/lib/admin-api`; o que se prova aqui é a trava das ações de ops, não o
// poll — o card fica stubado.
vi.mock("~/screens/compact-job", () => ({
  CompactCard: () => <div data-testid="compact-card" />,
}));

import { adminCheckpoints } from "~/lib/admin-api";

import { ServerOpsScreen } from "./server-ops";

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

describe("ServerOpsScreen: clique duplo no mesmo tick", () => {
  it("rodam os checkpoints uma vez só (a trava vale antes do flush)", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <ServerOpsScreen />, host);
    await tick();
    await tick();

    const heading = Array.from(document.querySelectorAll("h2")).find(
      (h) => h.textContent?.trim() === "Checkpoints",
    );
    expect(heading, "cartão Checkpoints").toBeDefined();
    const section = heading!.closest("section");
    expect(section, "seção do cartão Checkpoints").not.toBeNull();
    const run = Array.from(section!.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Run",
    );
    expect(run, "botão Run do cartão Checkpoints").toBeDefined();

    // Dois cliques no MESMO tick: o primeiro alcança a ação (trava ligada
    // antes do primeiro `await`); o segundo é ignorado — antes de qualquer
    // flush de sinal/DOM do Solid.
    run!.click();
    run!.click();
    await tick();
    await tick();

    expect(adminCheckpoints, "a requisição de checkpoints é única").toHaveBeenCalledTimes(1);
    dispose();
  });
});