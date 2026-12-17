import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Grupo 5 da fatia B1 (J8-F4, J8-F5): o subtítulo do cabeçalho permanecia
// "Projects in this workspace." nas abas Métricas e Zona de risco. Agora
// acompanha a aba ativa, com texto por aba nos 3 idiomas (aqui asserted no
// locale base, en).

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
  listWorkspaces: vi.fn(async () => []),
  workspaceOverview: vi.fn(async () => null),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  isAdminTier: () => true,
  canAdminWrite: () => true,
  tier: () => "root",
}));

// O Shell mockado expõe o `description` num nó estático para a asserção.
vi.mock("~/components/shell", () => ({
  Shell: (props: { children?: JSX.Element; description?: JSX.Element }) => (
    <div>
      <div data-testid="shell-description">{props.description}</div>
      {props.children}
    </div>
  ),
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
});

async function clickTab(name: string): Promise<void> {
  const tab = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
    (el) => (el.textContent ?? "").trim() === name,
  );
  if (!tab) throw new Error(`aba '${name}' não encontrada`);
  tab.click();
  await tick();
  await tick();
}

describe("workspace-detail-projects: o subtítulo acompanha a aba", () => {
  it("Projects → Metrics → Danger zone → Projects trocam o subtítulo", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(() => <WorkspaceDetailScreen workspace="e2e-ws" />, host);
    await tick();
    await tick();

    const subtitle = () =>
      document.querySelector('[data-testid="shell-description"]')?.textContent ?? "";

    expect(subtitle()).toBe("Projects in this workspace.");

    await clickTab("Metrics");
    expect(subtitle()).toBe("Usage and health metrics for this workspace.");

    await clickTab("Danger zone");
    expect(subtitle()).toBe("Irreversible administrative actions for this workspace.");

    await clickTab("Projects");
    expect(subtitle()).toBe("Projects in this workspace.");
  });
});