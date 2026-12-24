import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Grupo 1 da fatia B1 (r9-F7, r12-F13), retificado pela B2: as ações de
// `/admin/*` não podem ser oferecidas ao perfil `user` — o engine recusa
// mutações `/admin/*` no modo multiusuário com "admin operation is root-only
// in multi-user mode" — mas o engine só recusa "in multi-user mode", então o
// gate é `canAdminWrite` (root e anonymous-admin), não `canMutate` (que
// inclui `user`) nem `isRoot` (que escondia do anonymous-admin no modo
// anônimo, onde o engine aceita).

const h = vi.hoisted(() => ({
  root: false,
}));

vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
  useNavigate: () => vi.fn(),
}));

const PAGE = {
  body_markdown: "# A\n\ncorpo.\n",
  frontmatter: {},
  kind: "note",
  links: [],
  backlinks: [],
  path: "notes/a.md",
  pinned: false,
  project: "e2e-proj",
  supersedes: null,
  tier: "semantic",
  title: "A",
  updated_at: "2026-01-01T00:00:00Z",
  workspace: "e2e-ws",
};

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const base = {
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
    if (cfg.queryKey.includes("page")) return { ...base, data: PAGE };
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
  adminCheckpoints: vi.fn(async () => []),
  adminDeletePage: vi.fn(async () => undefined),
  adminDeleteWorkspace: vi.fn(async () => undefined),
  adminMergeWorkspace: vi.fn(async () => undefined),
  adminMoveProject: vi.fn(async () => undefined),
  adminPendingWrites: vi.fn(async () => []),
  adminPurgeProject: vi.fn(async () => undefined),
  adminRenameProject: vi.fn(async () => undefined),
  adminRenameWorkspace: vi.fn(async () => undefined),
  adminRestorePage: vi.fn(async () => undefined),
  adminWritePage: vi.fn(async () => undefined),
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
  readPage: vi.fn(async () => PAGE),
  workspaceOverview: vi.fn(async () => null),
}));

vi.mock("~/lib/auth", () => ({
  // O perfil `user` PODE mutar segundo `canMutate` — e é exatamente por isso
  // que o gate das ações `/admin/*` é `canAdminWrite`.
  canAdminWrite: () => h.root,
  canMutate: () => true,
  isAdminTier: () => h.root,
  tier: () => (h.root ? "root" : "user"),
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
import { WorkspaceDetailScreen } from "./workspace-detail";

// jsdom não tem ResizeObserver, que a ScrollArea da grade usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

async function mount(factory: () => JSX.Element): Promise<() => void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(factory, host);
  await tick();
  await tick();
  return dispose;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
  h.root = false;
});

describe("legacy-project-url-cutover: o perfil user não vê a zona de risco nem o Editar", () => {
  it("user: detalhe do workspace sem aba 'Danger zone'; controle: root vê", async () => {
    h.root = false;
    const dispose = await mount(() => <WorkspaceDetailScreen workspace="e2e-ws" />);

    const tabs = Array.from(document.querySelectorAll('[role="tab"]')).map((tab) =>
      (tab.textContent ?? "").trim(),
    );
    expect(tabs).not.toContain("Danger zone");
    expect(document.body.textContent).not.toContain("Delete workspace");
    expect(document.body.textContent).not.toContain("Merge workspace");
    dispose();

    // Controle: o mesmo mount com root mostra a aba (o gate é o tier, não a
    // ausência da tela).
    document.body.innerHTML = "";
    h.root = true;
    const disposeRoot = await mount(() => <WorkspaceDetailScreen workspace="e2e-ws" />);
    const rootTabs = Array.from(document.querySelectorAll('[role="tab"]')).map((tab) =>
      (tab.textContent ?? "").trim(),
    );
    expect(rootTabs).toContain("Danger zone");
    disposeRoot();
  });

  it("user: leitor sem 'Edit'/'Restaurar'; controle: root vê 'Edit'", async () => {
    h.root = false;
    const dispose = await mount(() => (
      <ScopePageScreen editing={false} path="notes/a.md" project="e2e-proj" workspace="e2e-ws" />
    ));

    expect(document.querySelector('button[aria-label="Edit"]')).toBeNull();
    expect(document.querySelector('#page-body-actions button[aria-label="Actions"]')).toBeNull();
    dispose();

    document.body.innerHTML = "";
    h.root = true;
    const disposeRoot = await mount(() => (
      <ScopePageScreen editing={false} path="notes/a.md" project="e2e-proj" workspace="e2e-ws" />
    ));
    expect(document.querySelector('button[aria-label="Edit"]')).not.toBeNull();
    expect(document.querySelector('#page-body-actions button[aria-label="Actions"]')).not.toBeNull();
    disposeRoot();
  });

  it("user: escopo sem página não oferece 'Write page'; controle: root oferece", async () => {
    h.root = false;
    const dispose = await mount(() => (
      <ScopePageScreen editing={false} path="" project="e2e-proj" workspace="e2e-ws" />
    ));

    const buttons = () =>
      Array.from(document.querySelectorAll("button")).map((button) =>
        (button.textContent ?? "").trim(),
      );
    expect(buttons()).not.toContain("Write page");
    dispose();

    document.body.innerHTML = "";
    h.root = true;
    const disposeRoot = await mount(() => (
      <ScopePageScreen editing={false} path="" project="e2e-proj" workspace="e2e-ws" />
    ));
    expect(buttons()).toContain("Write page");
    disposeRoot();
  });
});