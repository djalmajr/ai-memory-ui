import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Fatia B2, item 6 (continuação da B1): o gate das escritas `/admin/*` é
// `canAdminWrite` (root e anonymous-admin — o engine só recusa o perfil
// `user` no modo multiusuário), não `isRoot` (que escondia do anonymous-admin
// no modo anônimo, onde o engine aceita) nem `canMutate` (que deixava o
// perfil `user` ver ações que o servidor recusa). Um sítio por tela:
// workspace-detail (aba Zona de risco), scope-page (Editar), server-ops
// (Executar), backups (Baixar backup), access (Nova credencial de API) e
// compact-job (Executar). As telas scope-handoffs/messages/pending/ops ficam
// de fora (a A2 está mexendo nelas — relatadas no relatório).
//
// B-F2 (revisão B): os quatro sítios que voltaram para `canAdminWrite` e
// ficaram sem teste entram aqui também — ações da linha de workspace-detail,
// consulta de checkpoints no 404 do scope-page (o gate é a própria consulta,
// provada pelo registro do mock), Rotacionar/Excluir da linha de access e
// Exportar OKF de server-ops.

const h = vi.hoisted(() => {
  // A classe vive no hoisted: as fábricas de `vi.mock` rodam antes das
  // declarações de módulo (hoisting) e não podem tocar uma classe em TDZ.
  class ApiErrorStub extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
      this.name = "ApiError";
    }
  }
  return {
    ApiErrorStub,
    // B-F2: página em 404 (o checkpoint de histórico só roda nesse estado) e o
    // registro do `enabled` da consulta de checkpoints (o gate do user é a
    // própria consulta — a UI é duplamente gateada e não discrimina).
    checkpointsEnabled: null as null | boolean,
    page404: false,
    tier: "user" as string,
  };
});

const navigate = vi.fn();

vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
  useNavigate: () => navigate,
}));

// `canAdminWrite` espelha `isAdminTier` (a unidade é provada em
// `auth.test.ts`); o que se prova aqui é que as telas chamam esta função —
// com `canMutate` no lugar, o perfil `user` veria os controles.
vi.mock("~/lib/auth", () => ({
  authMe: () => ({ username: "ana" }),
  canAdminWrite: (current: string) => current === "root" || current === "anonymous-admin",
  canManageUsers: () => false,
  canMutate: (current: string) =>
    current === "root" || current === "user" || current === "anonymous-admin",
  isAdminTier: (current: string) => current === "root" || current === "anonymous-admin",
  tier: () => h.tier,
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { enabled?: boolean; queryKey: unknown[] }) => {
    const cfg = factory();
    const base = {
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
    const key = (cfg.queryKey ?? []) as unknown[];
    // B-F2: consulta desabilitada (o gate `canAdminWrite` do history$ no
    // scope-page) não tem dado — o teste do gate lê o registro abaixo.
    if (key[0] === "admin" && key[1] === "checkpoints") {
      h.checkpointsEnabled = cfg.enabled !== false;
    }
    if (cfg.enabled === false) {
      return { ...base, data: undefined };
    }
    if (key[0] === "page" && h.page404) {
      return {
        ...base,
        data: undefined,
        error: new h.ApiErrorStub(404, "page not found"),
        isError: true,
      };
    }
    if (key[0] === "admin" && key[1] === "checkpoints") {
      return {
        ...base,
        data: [
          { oid: "oid-1", short_oid: "oid1234", summary: "e2e-ws/e2e-proj: notes/a.md", time: 1 },
        ],
      };
    }
    if (key[0] === "page") {
      return {
        ...base,
        data: {
          body_markdown: "# A\n",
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
        },
      };
    }
    if (key[0] === "admin" && key[1] === "api-credentials") {
      // B-F2: uma credencial semeada — as ações da linha (Rotacionar/Excluir)
      // são o sítio testado abaixo.
      return {
        ...base,
        data: [
          {
            created_at: 1,
            expires_at: null,
            id: "c1",
            label: "key-1",
            last_used_at: null,
            preview: "…1234",
            revoked_at: null,
          },
        ],
      };
    }
    if (key[0] === "admin" && key[1] === "users") return { ...base, data: [] };
    if (key[0] === "api" && key[1] === "overview") return { ...base, data: null };
    if (key.includes("projects")) {
      return {
        ...base,
        data: [
          { last_updated: null, page_count: 1, project_name: "e2e-proj", workspace_name: "e2e-ws" },
        ],
      };
    }
    return { ...base, data: [] };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/api", () => ({
  ApiError: h.ApiErrorStub,
  listProjectsForWorkspace: vi.fn(async () => []),
  listWorkspaces: vi.fn(async () => []),
  readPage: vi.fn(async () => ({
    body_markdown: "# A\n",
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
  })),
  workspaceOverview: vi.fn(async () => null),
}));

vi.mock("~/lib/admin-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/admin-api")>();
  return {
    ...actual,
    adminActivityByClient: vi.fn(async () => []),
    adminApiCredentials: vi.fn(async () => []),
    adminBackup: vi.fn(async () => ({ blob: new Blob(), filename: "b.tar.gz" })),
    adminCheckpoints: vi.fn(async () => []),
    adminCommit: vi.fn(async () => ({ committed: false, reason: "nothing" })),
    adminCompact: vi.fn(async () => ({ kind: "started", job: null })),
    adminCompactStatus: vi.fn(async () => null),
    adminCreateApiCredential: vi.fn(async () => ({ credential: { label: "x" }, token: "aim_x" })),
    adminExportOkf: vi.fn(async () => ({ blob: new Blob(), filename: "e.tar.gz" })),
    adminPendingWrites: vi.fn(async () => []),
    adminProjects: vi.fn(async () => []),
    adminReorg: vi.fn(async () => ({})),
    adminRevokeApiCredential: vi.fn(async () => undefined),
    adminRotateApiCredential: vi.fn(async () => ({ credential: { label: "x" }, token: "aim_x" })),
    adminStatus: vi.fn(async () => ({
      bind: "127.0.0.1:0",
      counts: { observations: 0, pages_all: 0, pages_latest: 0, sessions: 0 },
      data_dir: "/data",
      db_path: "/data/db.sqlite",
      derived: {
        embedding_rows: 0,
        embedding_triples: [],
        links_from_latest_pages: 0,
        latest_pages_missing_embeddings: 0,
        observations_fts_rows: 0,
        observations_rows: 0,
        pages_fts_rows: 0,
        pages_rows: 0,
        stale_links_from_latest_pages: 0,
        unresolved_links_from_latest_pages: 0,
      },
      ingest: {},
      providers: {
        embedding: { dim: null, model: null, provider: null, status: "ok" },
        llm: { dim: null, model: null, provider: null, status: "ok" },
      },
      version: "1.32.2",
    })),
    adminUsers: vi.fn(async () => []),
  };
});

vi.mock("~/lib/management-api", () => ({
  createMyCredential: vi.fn(async () => undefined),
  isManagementRouteMissing: () => false,
  myCredentials: vi.fn(async () => []),
  revokeMyCredential: vi.fn(async () => undefined),
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => null,
  Shell: (props: { bar?: JSX.Element; children?: JSX.Element }) => <div>{props.bar}{props.children}</div>,
}));

vi.mock("~/components/page-reader", () => ({
  PagePathBreadcrumb: () => null,
  PageReader: () => null,
}));

import { AccessBody } from "./access";
import { CompactCard } from "./compact-job";
import { ScopePageScreen } from "./scope-page";
import { BackupsScreen } from "./backups";
import { ServerOpsScreen } from "./server-ops";
import { WorkspaceDetailScreen } from "./workspace-detail";

// jsdom não tem ResizeObserver, que a ScrollArea da grade usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

async function mount(make: () => JSX.Element): Promise<() => void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(make, host);
  await tick();
  await tick();
  return dispose;
}

function buttonsByText(text: string): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll("button")).filter(
    (button) => (button.textContent ?? "").trim() === text,
  );
}

afterEach(() => {
  document.body.innerHTML = "";
  h.checkpointsEnabled = null;
  h.page404 = false;
  h.tier = "user";
  vi.clearAllMocks();
});

describe("legacy-project-url-cutover: canAdminWrite esconde as ações /admin/* do user e mostra ao anonymous-admin", () => {
  it("workspace-detail: a aba Zona de risco some do user e volta ao anonymous-admin", async () => {
    h.tier = "user";
    let dispose = await mount(() => <WorkspaceDetailScreen workspace="e2e-ws" />);
    let tabs = Array.from(document.querySelectorAll('[role="tab"]')).map((tab) =>
      (tab.textContent ?? "").trim(),
    );
    expect(tabs).not.toContain("Danger zone");
    dispose();

    document.body.innerHTML = "";
    h.tier = "anonymous-admin";
    dispose = await mount(() => <WorkspaceDetailScreen workspace="e2e-ws" />);
    tabs = Array.from(document.querySelectorAll('[role="tab"]')).map((tab) =>
      (tab.textContent ?? "").trim(),
    );
    expect(tabs).toContain("Danger zone");
    dispose();

    document.body.innerHTML = "";
    h.tier = "root";
    dispose = await mount(() => <WorkspaceDetailScreen workspace="e2e-ws" />);
    tabs = Array.from(document.querySelectorAll('[role="tab"]')).map((tab) =>
      (tab.textContent ?? "").trim(),
    );
    expect(tabs).toContain("Danger zone");
    dispose();
  });

  it("scope-page: o Editar some do user e volta ao anonymous-admin", async () => {
    h.tier = "user";
    let dispose = await mount(() => (
      <ScopePageScreen editing={false} path="notes/a.md" project="e2e-proj" workspace="e2e-ws" />
    ));
    expect(document.querySelector('button[aria-label="Edit"]')).toBeNull();
    dispose();

    document.body.innerHTML = "";
    h.tier = "anonymous-admin";
    dispose = await mount(() => (
      <ScopePageScreen editing={false} path="notes/a.md" project="e2e-proj" workspace="e2e-ws" />
    ));
    expect(document.querySelector('button[aria-label="Edit"]')).not.toBeNull();
    dispose();
  });

  it("server-ops: o Executar fica desabilitado para o user e habilita para o anonymous-admin", async () => {
    h.tier = "user";
    let dispose = await mount(() => <ServerOpsScreen />);
    let runButtons = buttonsByText("Run");
    expect(runButtons.length).toBeGreaterThan(0);
    for (const button of runButtons) {
      expect(button.disabled, "user não pode ver Executar habilitado").toBe(true);
    }
    dispose();

    document.body.innerHTML = "";
    h.tier = "anonymous-admin";
    dispose = await mount(() => <ServerOpsScreen />);
    runButtons = buttonsByText("Run");
    expect(runButtons.length).toBeGreaterThan(0);
    expect(
      runButtons.some((button) => !button.disabled),
      "anonymous-admin pode executar (o engine só recusa o user no multiusuário)",
    ).toBe(true);
    dispose();
  });

  it("backups: o Baixar backup fica desabilitado para o user e habilita para o anonymous-admin", async () => {
    h.tier = "user";
    let dispose = await mount(() => <BackupsScreen />);
    let download = buttonsByText("Download backup");
    expect(download.length).toBe(1);
    expect(download[0]?.disabled).toBe(true);
    dispose();

    document.body.innerHTML = "";
    h.tier = "anonymous-admin";
    dispose = await mount(() => <BackupsScreen />);
    download = buttonsByText("Download backup");
    expect(download.length).toBe(1);
    expect(download[0]?.disabled).toBe(false);
    dispose();
  });

  it("access: a Nova credencial de API fica desabilitada para o user e habilita para o anonymous-admin", async () => {
    h.tier = "user";
    let dispose = await mount(() => <AccessBody />);
    let create = buttonsByText("New API credential");
    expect(create.length).toBe(1);
    expect(create[0]?.disabled).toBe(true);
    dispose();

    document.body.innerHTML = "";
    h.tier = "anonymous-admin";
    dispose = await mount(() => <AccessBody />);
    create = buttonsByText("New API credential");
    expect(create.length).toBe(1);
    expect(create[0]?.disabled).toBe(false);
    dispose();
  });

  it("compact-job: o Executar fica desabilitado para o user e habilita para o anonymous-admin", async () => {
    h.tier = "user";
    let dispose = await mount(() => <CompactCard />);
    let run = buttonsByText("Run");
    expect(run.length).toBe(1);
    expect(run[0]?.disabled).toBe(true);
    dispose();

    document.body.innerHTML = "";
    h.tier = "anonymous-admin";
    dispose = await mount(() => <CompactCard />);
    run = buttonsByText("Run");
    expect(run.length).toBe(1);
    expect(run[0]?.disabled).toBe(false);
    dispose();
  });

  // B-F2: os quatro sítios que voltaram para `canAdminWrite` e não tinham
  // teste (mutantes `B1-gate-rowactions`, `B1-gate-checkpoints`,
  // `B2-canadmin-access-rotate` e `B2-canadmin-serverops-export`
  // sobreviventes na revisão B).

  it("workspace-detail: as ações da linha (renomear/mover/apagar) somem do user e voltam ao anonymous-admin", async () => {
    h.tier = "user";
    let dispose = await mount(() => <WorkspaceDetailScreen workspace="e2e-ws" />);
    for (const label of ["Rename", "Move", "Purge"]) {
      expect(
        document.querySelector(`button[aria-label="${label}"]`),
        `user não vê a ação ${label}`,
      ).toBeNull();
    }
    dispose();

    document.body.innerHTML = "";
    h.tier = "anonymous-admin";
    dispose = await mount(() => <WorkspaceDetailScreen workspace="e2e-ws" />);
    for (const label of ["Rename", "Move", "Purge"]) {
      expect(
        document.querySelector(`button[aria-label="${label}"]`),
        `anonymous-admin vê a ação ${label}`,
      ).not.toBeNull();
    }
    dispose();
  });

  it("scope-page: a consulta de checkpoints no 404 só roda com canAdminWrite", async () => {
    // O gate do site é a própria consulta (`enabled`): a UI do restore é
    // duplamente gateada (Show + consulta) e não discrimina o mutante — o
    // registro do mock prova que a requisição não sai para o user.
    h.page404 = true;
    h.tier = "user";
    let dispose = await mount(() => (
      <ScopePageScreen editing={false} path="notes/a.md" project="e2e-proj" workspace="e2e-ws" />
    ));
    expect(h.checkpointsEnabled, "user não dispara a consulta de checkpoints").toBe(false);
    dispose();

    document.body.innerHTML = "";
    h.tier = "anonymous-admin";
    dispose = await mount(() => (
      <ScopePageScreen editing={false} path="notes/a.md" project="e2e-proj" workspace="e2e-ws" />
    ));
    expect(h.checkpointsEnabled, "anonymous-admin dispara a consulta (o engine só recusa o user)").toBe(true);
    dispose();
  });

  it("access: Rotacionar/Excluir da linha ficam desabilitados para o user e habilitam para o anonymous-admin", async () => {
    h.tier = "user";
    let dispose = await mount(() => <AccessBody />);
    for (const label of ["Rotate", "Delete"]) {
      const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
      expect(button, `a ação ${label} existe na linha`).not.toBeNull();
      expect(button!.disabled, `user não pode ${label}`).toBe(true);
    }
    dispose();

    document.body.innerHTML = "";
    h.tier = "anonymous-admin";
    dispose = await mount(() => <AccessBody />);
    for (const label of ["Rotate", "Delete"]) {
      const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
      expect(button, `a ação ${label} existe na linha`).not.toBeNull();
      expect(button!.disabled, `anonymous-admin pode ${label}`).toBe(false);
    }
    dispose();
  });

  it("server-ops: o Exportar OKF fica desabilitado para o user e habilita para o anonymous-admin (projeto escolhido)", async () => {
    // O botão só habilita com projeto escolhido — o teste escolhe pelo
    // Select (o mesmo caminho do usuário) antes de afirmar o gate.
    const selectExportProject = async (): Promise<void> => {
      const trigger = document.querySelector<HTMLElement>('button[aria-haspopup="listbox"]');
      expect(trigger, "o Select do Exportar existe").not.toBeNull();
      trigger!.click();
      await tick();
      const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
        (element) => element.textContent?.includes("e2e-ws / e2e-proj"),
      );
      expect(option, "a opção do projeto semeado").not.toBeNull();
      option!.click();
      await tick();
    };
    const exportRunButton = (): HTMLButtonElement => {
      const heading = Array.from(document.querySelectorAll("h2")).find(
        (element) => element.textContent?.trim() === "Export OKF",
      );
      expect(heading, "o cartão Exportar OKF existe").not.toBeNull();
      const section = heading!.closest("section")!;
      const button = Array.from(section.querySelectorAll("button")).find(
        (candidate) => candidate.textContent?.trim() === "Run",
      );
      expect(button, "o botão Run do cartão existe").not.toBeNull();
      return button as HTMLButtonElement;
    };

    h.tier = "user";
    let dispose = await mount(() => <ServerOpsScreen />);
    await selectExportProject();
    expect(exportRunButton().disabled, "user não pode Exportar OKF").toBe(true);
    dispose();

    document.body.innerHTML = "";
    h.tier = "anonymous-admin";
    dispose = await mount(() => <ServerOpsScreen />);
    await selectExportProject();
    expect(
      exportRunButton().disabled,
      "anonymous-admin pode Exportar OKF (o engine só recusa o user no multiusuário)",
    ).toBe(false);
    dispose();
  });
});