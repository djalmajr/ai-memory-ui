import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// F2 (rodada 2): teste em tabela de cada ponto que a revisão listou com
// `engineErrorText` (a varredura da rodada 1 fechou só os sítios que a
// revisão B nomeou; os demais voltavam ao texto cru sem nada falhar — os
// mutantes MU2..MU13 da revisão sobreviveram). Cada ponto entra com a
// recusa `ApiError(403, "admin operation is root-only in multi-user mode")`:
// a tela (ou o componente compartilhado) é montada com a recusa e o texto
// exibido é o do catálogo em pt-BR, sem o inglês.
//
// Níveis de prova:
// - consulta: o mock de `useQuery` devolve erro para a chave; a tela monta o
//   estado de erro (EmptyState/ErrorBlock/QueryError/alert) e o texto sai de
//   `engineErrorText`;
// - ação: a consulta tem dado e a função de API configurada em
//   `h.throws[name]` lança a recusa; o slot de string do catch (formError,
//   rowError, deleteError, purgeError, startError) recebe o texto do
//   catálogo.
//
// O mutante deste grupo é o ponto voltar ao texto cru (`error.message`): o
// caso correspondente falha (o inglês aparece / o catálogo some).

const ROOT_ONLY = "admin operation is root-only in multi-user mode";
const PT_ROOT_ONLY = "Operação administrativa somente para root no modo multiusuário.";

const h = vi.hoisted(() => {
  const throws: Record<string, unknown> = {};
  const returns: Record<string, unknown> = {};
  /** Função de API mockada: lança `throws[name]` ou devolve `returns[name]`. */
  const apiFn = (name: string) =>
    async (...args: unknown[]) => {
      if (name in throws) throw throws[name];
      const value = returns[name];
      if (typeof value === "function") {
        return (value as (...a: unknown[]) => unknown)(...args);
      }
      return value;
    };
  return {
    apiFn,
    answers: [] as Array<{ data: unknown; match: (key: readonly unknown[]) => boolean }>,
    auth: { canManageUsers: true, tier: "root" },
    errors: [] as Array<{ error: unknown; match: (key: readonly unknown[]) => boolean }>,
    returns,
    throws,
  };
});

vi.mock("~/components/parent-link", async () => ({ ParentLink: (await import("@tanstack/solid-router")).Link }));
vi.mock("@tanstack/solid-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,
    Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
    useBlocker: () => undefined,
    useNavigate: () => vi.fn(),
  };
});

vi.mock("~/lib/query", async () => {
  // O mock reproduz a reatividade do wrapper real (`~/lib/query`): a chave é
  // um memo sobre a fábrica e os campos são getters — props reativas
  // (selectedKey, scope) recalculam a resposta, como o solid-query real faz
  // na troca de queryKey (mesmo mecanismo do `fixr1-held-scope`).
  const { createMemo } = await import("solid-js");
  return {
    useQuery: (factory: () => Record<string, unknown>) => {
      const cfg = createMemo(factory);
      const refetch = vi.fn(async () => undefined);
      const read = () => {
        const c = cfg();
        const key = (c.queryKey ?? []) as readonly unknown[];
        if (c.enabled === false) {
          return { data: undefined, error: null, isError: false, isPending: false };
        }
        for (const { match, error } of h.errors) {
          if (match(key)) {
            return { data: undefined, error, isError: true, isPending: false };
          }
        }
        for (const { match, data } of h.answers) {
          if (match(key)) {
            return { data, error: null, isError: false, isPending: false };
          }
        }
        return { data: undefined, error: null, isError: false, isPending: false };
      };
      return {
        get data() {
          return read().data;
        },
        get error() {
          return read().error;
        },
        get isError() {
          return read().isError;
        },
        get isFetching() {
          return false;
        },
        get isPending() {
          return read().isPending;
        },
        refetch,
      };
    },
    useInvalidate: () => vi.fn(),
  };
});

vi.mock("~/lib/admin-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/admin-api")>();
  const fn = h.apiFn;
  return {
    ...actual,
    adminActivityByClient: fn("adminActivityByClient"),
    adminApiCredentials: fn("adminApiCredentials"),
    adminAuditContamination: fn("adminAuditContamination"),
    adminBackup: fn("adminBackup"),
    adminCheckpoints: fn("adminCheckpoints"),
    adminCommit: fn("adminCommit"),
    adminCompact: fn("adminCompact"),
    adminCompactStatus: fn("adminCompactStatus"),
    adminCreateApiCredential: fn("adminCreateApiCredential"),
    adminCreateUser: fn("adminCreateUser"),
    adminEnableUser: fn("adminEnableUser"),
    adminExportOkf: fn("adminExportOkf"),
    adminForgetSweep: fn("adminForgetSweep"),
    adminProjects: fn("adminProjects"),
    adminReorg: fn("adminReorg"),
    adminRestorePage: fn("adminRestorePage"),
    adminStatus: fn("adminStatus"),
    adminUpdateUser: fn("adminUpdateUser"),
    adminUsers: fn("adminUsers"),
    adminWritePage: fn("adminWritePage"),
  };
});

vi.mock("~/lib/management-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/management-api")>();
  const fn = h.apiFn;
  return {
    ...actual,
    createMyCredential: fn("createMyCredential"),
    myCredentials: fn("myCredentials"),
    myProjects: fn("myProjects"),
    mySessionObservations: fn("mySessionObservations"),
    mySessions: fn("mySessions"),
    purgeMySession: fn("purgeMySession"),
    revokeMyCredential: fn("revokeMyCredential"),
  };
});

vi.mock("~/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/api")>();
  const fn = h.apiFn;
  return {
    ...actual,
    graph: fn("graph"),
    listPages: fn("listPages"),
    listWorkspaces: fn("listWorkspaces"),
  };
});

vi.mock("~/lib/auth", () => ({
  authMe: () => ({ username: "ana" }),
  canAdminWrite: () => true,
  canManageUsers: () => h.auth.canManageUsers,
  canMutate: () => true,
  ensureTier: vi.fn(async () => "anonymous"),
  isAdminTier: () => true,
  onIdentityChange: () => () => undefined,
  tier: () => h.auth.tier,
  tierResolved: () => true,
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { bar?: unknown; children?: unknown }) => <div>{props.bar as never}{props.children as never}</div>,
}));

import { QueryBoundary, type QueryState } from "~/components/ui-bits";
import { ApiError } from "~/lib/api";
import { switchLocale } from "~/lib/i18n";

import { AuditScreen } from "~/screens/audit";
import { BackupsScreen } from "~/screens/backups";
import { CompactCard } from "~/screens/compact-job";
import { GraphScreen } from "~/screens/graph";
import { MySessionsScreen } from "~/screens/my-sessions";
import { AccessScreen } from "~/screens/access";
import { ScopeHandoffsScreen } from "~/screens/scope-handoffs";
import { ScopeMessagesScreen } from "~/screens/scope-messages";
import { ScopeOpsScreen } from "~/screens/scope-ops";
import { ScopePageScreen } from "~/screens/scope-page";
import { ScopePendingScreen } from "~/screens/scope-pending";
import { ScopeSessionsScreen } from "~/screens/scope-sessions";
import { ScopeWikiScreen } from "~/screens/scope-wiki";
import { SessionsByAgentScreen } from "~/screens/sessions-by-agent";
import { ServerOpsScreen } from "~/screens/server-ops";
import { ServerOverviewScreen } from "~/screens/server-overview";
import { UserOverviewScreen } from "~/screens/user-overview";
import { UsersScreen } from "~/screens/users";
import { WorkspacesScreen } from "~/screens/workspaces";
import { WorkspaceDetailScreen } from "~/screens/workspace-detail";

// jsdom não tem ResizeObserver, que a ScrollArea da grade usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function () {};
HTMLElement.prototype.showPopover ??= function () { this.removeAttribute("popover"); };
HTMLElement.prototype.hidePopover ??= function () { this.removeAttribute("popover"); };
Element.prototype.checkVisibility ??= function () { return true; };
(Document.prototype as unknown as { elementsFromPoint?: unknown }).elementsFromPoint ??= function () { return []; };
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
} as unknown as typeof IntersectionObserver;
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () {
  return null;
};
Element.prototype.setPointerCapture ??= function () {};
Element.prototype.releasePointerCapture ??= function () {};
Element.prototype.hasPointerCapture ??= function () {
  return false;
};
Element.prototype.getAnimations ??= function () {
  return [];
};
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= function () {
  return [];
};
Element.prototype.animate ??= function () {
  return { finished: Promise.resolve(), cancel() {} } as unknown as Animation;
};

const ROOT_ERROR = new ApiError(403, ROOT_ONLY);

const tick = () => new Promise((r) => setTimeout(r, 0));
async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

async function mount(make: () => JSX.Element): Promise<void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(() => <QueryClientProvider client={new QueryClient()}>{make()}</QueryClientProvider>, host);
  await flush();
}

const text = () => document.body.textContent ?? "";

/** O catálogo em pt-BR está na tela e o inglês cru não. */
function expectLocalized(): void {
  expect(text(), "texto do catálogo").toContain(PT_ROOT_ONLY);
  expect(text(), "sem o inglês cru").not.toContain(ROOT_ONLY);
}

function expectAlertLocalized(): void {
  const alerts = Array.from(document.querySelectorAll('[role="alert"]'));
  expect(alerts.length, "há um alerta").toBeGreaterThan(0);
  expect(
    alerts.some((alert) => alert.textContent?.includes(PT_ROOT_ONLY)),
    "o alerta traz o texto do catálogo",
  ).toBe(true);
  expect(text(), "sem o inglês cru").not.toContain(ROOT_ONLY);
}

function buttonByExactText(label: string, root: ParentNode = document): HTMLElement {
  const button = Array.from(root.querySelectorAll<HTMLElement>("button, [role=\"menuitem\"]")).find(
    (element) => element.textContent?.trim() === label,
  );
  expect(button, `botão ${label}`).toBeTruthy();
  return button!;
}

function buttonByAriaLabel(label: string): HTMLElement {
  const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  expect(button, `botão aria-label ${label}`).toBeTruthy();
  return button!;
}

/** Valor nativo + evento de input (o caminho do jsdom para campos Solid). */
function fill(selector: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  expect(input, `campo ${selector}`).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const PROJECT = {
  observation_count: 1,
  open_session_count: 0,
  page_count: 1,
  project_id: "pidA",
  project_name: "projA",
  session_count: 1,
  workspace_id: "widA",
  workspace_name: "wsA",
};

const SESSION = {
  actor_user: "user:root",
  agent_kind: "claude-code",
  cwd: "/tmp/projA",
  ended_at: null,
  observation_count: 1,
  session_id: "sess000000000000000000000000000000000000000000000000000000000000",
  started_at: "2026-12-01T07:00:00Z",
};

const USER = {
  created_at: 1,
  disabled_at: null,
  has_password: true,
  id: "u-1",
  last_seen_at: null,
  last_used_at: null,
  must_change_password: false,
  name: "Ana",
  role: "user",
  username: "ana",
};

const DISABLED_USER = { ...USER, disabled_at: 2, username: "bob" };

const CREDENTIAL = {
  created_at: 1,
  id: "cred-1",
  label: "chave-teste",
  last_used_at: null,
  preview: "aim_preview",
  revoked_at: null,
  user_id: "u-1",
};

const PURGE_REPORT = {
  auto_improve_runs_deleted: 0,
  collateral_handoffs_denulled: 0,
  collateral_observations_deleted: 0,
  dry_run: true,
  files_deleted: 0,
  files_failed: 0,
  handoffs_deleted: 0,
  observations_deleted: 1,
  pages_deleted: 0,
  removed_paths: [],
};

// F2 (rodada 3): fixtures das telas da extensão — página do leitor/editor,
// checkpoint do RestoreDialog e projeto do Select de export do /ops.
const PAGE = {
  backlinks: [],
  body_markdown: "# Titulo\n\nconteudo\n",
  id: "p1",
  created_at: "2026-12-01T07:00:00Z",
  frontmatter: {},
  kind: "note",
  links: [],
  path: "notes/x.md",
  pinned: false,
  project: "projA",
  supersedes: null,
  tier: "semantic",
  title: "Titulo",
  updated_at: "2026-12-01T07:00:00Z",
  workspace: "wsA",
};

const CHECKPOINT = {
  oid: "0123456789abcdef0123456789abcdef01234567",
  short_oid: "0123456",
  summary: "wsA/projA: notes/x.md",
  time: 1,
};

const ADMIN_PROJECT = {
  last_updated: null,
  page_count: 1,
  project_name: "projA",
  workspace_name: "wsA",
};

afterEach(() => {
  document.body.innerHTML = "";
  h.answers = [];
  h.auth = { canManageUsers: true, tier: "root" };
  h.errors = [];
  for (const key of Object.keys(h.returns)) delete h.returns[key];
  for (const key of Object.keys(h.throws)) delete h.throws[key];
  switchLocale("en");
  vi.clearAllMocks();
});

describe("F2 (rodada 2): cada ponto com engineErrorText mostra o catálogo, sem o inglês", () => {
  // ---- consulta: o estado de erro da tela usa engineErrorText ----

  it("users.tsx:299 — a grade de usuários com erro mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "admin" && key[1] === "users" }];
    await mount(() => <UsersScreen />);
    expectLocalized();
  });

  it("access.tsx:177 — as chaves do próprio usuário com erro mostram o catálogo", async () => {
    switchLocale("pt-BR");
    h.auth = { canManageUsers: false, tier: "user" };
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "management" && key[1] === "credentials" }];
    await mount(() => <AccessScreen />);
    expectLocalized();
  });

  it("access.tsx:498 — as credenciais de API (admin) com erro mostram o catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "admin" && key[1] === "api-credentials" }];
    await mount(() => <AccessScreen />);
    expectLocalized();
  });

  it("my-sessions.tsx:482 — os projetos com erro mostram o catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "management" && key[1] === "projects" }];
    await mount(() => <MySessionsScreen />);
    expectLocalized();
  });

  it("my-sessions.tsx:539 — as sessões do projeto com erro mostram o catálogo", async () => {
    switchLocale("pt-BR");
    h.answers = [{ data: [PROJECT], match: (key) => key[0] === "management" && key[1] === "projects" }];
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "management" && key[1] === "sessions" }];
    await mount(() => <MySessionsScreen />);
    expectAlertLocalized();
  });

  it("my-sessions.tsx:788 — o painel de observações com erro mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.answers = [
      { data: [PROJECT], match: (key) => key[0] === "management" && key[1] === "projects" },
      { data: { page_size: 50, sessions: [SESSION] }, match: (key) => key[0] === "management" && key[1] === "sessions" },
    ];
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "management" && key[1] === "observations" }];
    await mount(() => <MySessionsScreen />);
    buttonByAriaLabel("Ver observações").click();
    await flush();
    expectAlertLocalized();
  });

  it("audit.tsx:47 — a contaminação com erro mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [
      { error: ROOT_ERROR, match: (key) => key[0] === "admin" && key[1] === "audit-contamination" },
    ];
    await mount(() => <AuditScreen />);
    expectAlertLocalized();
  });

  it("sessions-by-agent.tsx:39 — os agregados por agente com erro mostram o catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [
      { error: ROOT_ERROR, match: (key) => key[0] === "admin" && key[1] === "sessions-by-agent" },
    ];
    await mount(() => <SessionsByAgentScreen />);
    expectAlertLocalized();
  });

  it("server-overview.tsx:92 — o status do servidor com erro mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "admin" && key[1] === "status" }];
    await mount(() => <ServerOverviewScreen />);
    expectAlertLocalized();
  });

  it("workspaces.tsx:45 — a lista de workspaces com erro mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "api" && key[1] === "workspaces" }];
    await mount(() => <WorkspacesScreen />);
    expectLocalized();
  });

  it("user-overview.tsx:66 — os projetos do usuário com erro mostram o catálogo", async () => {
    switchLocale("pt-BR");
    h.auth = { canManageUsers: false, tier: "user" };
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "management" && key[1] === "projects" }];
    await mount(() => <UserOverviewScreen />);
    expectLocalized();
  });

  it("scope-wiki.tsx:78 — as páginas do escopo com erro mostram o catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "pages" }];
    await mount(() => <ScopeWikiScreen project="projA" workspace="wsA" />);
    expectLocalized();
  });

  it("scope-sessions.tsx:631 — as sessões do escopo com erro mostram o catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "api" && key[1] === "sessions" }];
    await mount(() => <ScopeSessionsScreen project="projA" workspace="wsA" />);
    expectAlertLocalized();
  });

  it("graph.tsx:1334 — o grafo com erro mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "graph" }];
    await mount(() => <GraphScreen />);
    expectAlertLocalized();
  });

  it("ui-bits.tsx:66 — o QueryBoundary compartilhado mostra o catálogo", async () => {
    switchLocale("pt-BR");
    const query = {
      data: undefined,
      error: ROOT_ERROR,
      isError: true,
      isPending: false,
    } as unknown as QueryState<unknown>;
    await mount(() => (
      <QueryBoundary query={query}>
        <div />
      </QueryBoundary>
    ));
    expectAlertLocalized();
  });

  // ---- ação: o slot de string do catch usa engineErrorText ----

  it("users.tsx:706 — criar usuário com recusa root-only mostra o catálogo no formulário", async () => {
    switchLocale("pt-BR");
    h.answers = [{ data: [], match: (key) => key[0] === "admin" && key[1] === "users" }];
    h.throws.adminCreateUser = ROOT_ERROR;
    await mount(() => <UsersScreen />);
    buttonByExactText("Novo usuário").click();
    await flush();
    fill('input[autofocus]', "novo-user");
    await flush();
    buttonByExactText("Criar usuário").click();
    await flush();
    expectAlertLocalized();
  });

  it("users.tsx:815 — editar usuário com recusa root-only mostra o catálogo no formulário", async () => {
    switchLocale("pt-BR");
    h.answers = [{ data: [USER], match: (key) => key[0] === "admin" && key[1] === "users" }];
    h.throws.adminUpdateUser = ROOT_ERROR;
    await mount(() => <UsersScreen />);
    buttonByAriaLabel("Editar").click();
    await flush();
    buttonByExactText("Salvar alterações").click();
    await flush();
    expectAlertLocalized();
  });

  it("users.tsx:217 — habilitar usuário com recusa root-only mostra o catálogo na linha", async () => {
    switchLocale("pt-BR");
    h.answers = [{ data: [DISABLED_USER], match: (key) => key[0] === "admin" && key[1] === "users" }];
    h.throws.adminEnableUser = ROOT_ERROR;
    await mount(() => <UsersScreen />);
    buttonByAriaLabel("Ações").click();
    await flush();
    buttonByExactText("Habilitar").click();
    await flush();
    expectAlertLocalized();
  });

  it("access.tsx:295 — criar chave do próprio usuário com recusa mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.auth = { canManageUsers: false, tier: "user" };
    h.answers = [{ data: [], match: (key) => key[0] === "management" && key[1] === "credentials" }];
    h.throws.createMyCredential = ROOT_ERROR;
    await mount(() => <AccessScreen />);
    buttonByExactText("Nova chave").click();
    await flush();
    fill("input[autofocus]", "chave-nova");
    await flush();
    buttonByExactText("Emitir credencial").click();
    await flush();
    expectAlertLocalized();
  });

  it("access.tsx:756 — criar credencial de API (admin) com recusa mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.answers = [
      { data: [], match: (key) => key[0] === "admin" && key[1] === "api-credentials" },
      { data: [USER], match: (key) => key[0] === "admin" && key[1] === "users" },
    ];
    h.throws.adminCreateApiCredential = ROOT_ERROR;
    await mount(() => <AccessScreen />);
    buttonByExactText("Nova credencial de API").click();
    await flush();
    fill("input[autofocus]", "cred-nova");
    await flush();
    buttonByExactText("Emitir credencial").click();
    await flush();
    expectAlertLocalized();
  });

  it("access.tsx:150 — excluir chave do próprio usuário com recusa mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.auth = { canManageUsers: false, tier: "user" };
    h.answers = [{ data: [CREDENTIAL], match: (key) => key[0] === "management" && key[1] === "credentials" }];
    h.throws.revokeMyCredential = ROOT_ERROR;
    await mount(() => <AccessScreen />);
    buttonByAriaLabel("Excluir").click();
    await flush();
    buttonByExactText("Excluir").click();
    await flush();
    expectAlertLocalized();
  });

  it("my-sessions.tsx:389 — o purge (dry-run) com recusa mostra o catálogo na linha", async () => {
    switchLocale("pt-BR");
    h.answers = [
      { data: [PROJECT], match: (key) => key[0] === "management" && key[1] === "projects" },
      { data: { page_size: 50, sessions: [SESSION] }, match: (key) => key[0] === "management" && key[1] === "sessions" },
    ];
    h.throws.purgeMySession = ROOT_ERROR;
    await mount(() => <MySessionsScreen />);
    buttonByAriaLabel("Apagar sessão").click();
    await flush();
    expectAlertLocalized();
  });

  it("my-sessions.tsx:417 — o confirm do purge com recusa mostra o catálogo no diálogo", async () => {
    switchLocale("pt-BR");
    h.answers = [
      { data: [PROJECT], match: (key) => key[0] === "management" && key[1] === "projects" },
      { data: { page_size: 50, sessions: [SESSION] }, match: (key) => key[0] === "management" && key[1] === "sessions" },
    ];
    // O dry-run volta o relatório (o diálogo abre); o confirm (confirm:true)
    // é a recusa root-only.
    h.returns.purgeMySession = async (_id: string, options: { confirm?: boolean }) => {
      if (options?.confirm) throw ROOT_ERROR;
      return PURGE_REPORT;
    };
    await mount(() => <MySessionsScreen />);
    buttonByAriaLabel("Apagar sessão").click();
    await flush();
    // O dry-run volta o relatório e o diálogo de purge abre (título
    // "Apagar esta sessão?"); o confirm é o botão de mesmo nome do diálogo.
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog, "diálogo de purge").not.toBeNull();
    expect(dialog!.textContent).toContain("Apagar esta sessão?");
    buttonByExactText("Apagar sessão", dialog!).click();
    await flush();
    expectAlertLocalized();
  });

  it("compact-job.tsx:53 — o compact com recusa mostra o catálogo no diálogo", async () => {
    switchLocale("pt-BR");
    h.returns.adminCompactStatus = null;
    h.throws.adminCompact = ROOT_ERROR;
    await mount(() => <CompactCard />);
    buttonByExactText("Executar").click();
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog, "diálogo do compact").not.toBeNull();
    buttonByExactText("Tomar o lock exclusivo", dialog!).click();
    await flush();
    expectAlertLocalized();
  });

  it("workspace-detail.tsx:332 — os projetos do workspace com erro mostram o catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [{ error: ROOT_ERROR, match: (key) => key[0] === "api" && key[1] === "projects" }];
    await mount(() => <WorkspaceDetailScreen workspace="wsA" />);
    expectAlertLocalized();
  });
});

// F2 (rodada 3): os 11 sítios que a revisão da rodada 2 mutou sem nada
// falhar (`engineErrorText(x)` → `x.message`, suíte inteira verde). Mesma
// recusa `ApiError(403, ROOT_ONLY)`, mesmo contrato: o texto exibido é o do
// catálogo em pt-BR e o inglês cru não aparece. Cada mutante do grupo
// (`engineErrorText(x)` no sítio trocado por `x.message`) tem um caso aqui
// que falha com ele.

/** A `<section>` (OpCard ou seção do export) cujo h2 é o título dado. */
function sectionByTitle(title: string): HTMLElement {
  const section = Array.from(document.querySelectorAll("section")).find(
    (element) => element.querySelector("h2")?.textContent?.trim() === title,
  );
  expect(section, `seção ${title}`).toBeTruthy();
  return section!;
}

describe("F2 (rodada 3): os 11 sítios da revisão voltam ao catálogo quando mutados", () => {
  it("backups.tsx:65 — o download com recusa root-only mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.answers = [
      { data: [], match: (key) => key[0] === "admin" && key[1] === "checkpoints" },
    ];
    h.throws.adminBackup = ROOT_ERROR;
    await mount(() => <BackupsScreen />);
    buttonByExactText("Baixar backup").click();
    await flush();
    expectAlertLocalized();
  });

  it("server-ops.tsx:191 — os checkpoints com recusa mostram o catálogo", async () => {
    switchLocale("pt-BR");
    h.throws.adminCheckpoints = ROOT_ERROR;
    await mount(() => <ServerOpsScreen />);
    buttonByExactText("Executar", sectionByTitle("Checkpoints")).click();
    await flush();
    expectAlertLocalized();
  });

  it("server-ops.tsx:209 — o commit com recusa mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.throws.adminCommit = ROOT_ERROR;
    await mount(() => <ServerOpsScreen />);
    fill('input[placeholder="mensagem do commit"]', "commit do teste");
    await flush();
    buttonByExactText("Executar", sectionByTitle("Commit")).click();
    await flush();
    expectAlertLocalized();
  });

  it("server-ops.tsx:222 — o reorg (dry-run) com recusa mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.throws.adminReorg = ROOT_ERROR;
    await mount(() => <ServerOpsScreen />);
    // Dry-run ligado por padrão: o Executar roda direto, sem diálogo.
    buttonByExactText("Executar", sectionByTitle("Reorg")).click();
    await flush();
    expectAlertLocalized();
  });

  it("server-ops.tsx:240 — o export OKF com recusa mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.answers = [
      { data: [ADMIN_PROJECT], match: (key) => key[0] === "admin" && key[1] === "projects" },
    ];
    h.throws.adminExportOkf = ROOT_ERROR;
    await mount(() => <ServerOpsScreen />);
    const section = sectionByTitle("Exportar OKF");
    // O botão só habilita com um projeto escolhido: abre o Select e escolhe.
    const trigger = section.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="listbox"]',
    )!;
    expect(trigger, "gatilho do Select de export").toBeTruthy();
    trigger.click();
    await flush();
    const option = Array.from(
      document.querySelectorAll<HTMLElement>('[role="option"]'),
    ).find((element) => element.textContent?.trim() === "wsA / projA");
    expect(option, "opção do projeto").toBeTruthy();
    option!.click();
    await flush();
    buttonByExactText("Executar", section).click();
    await flush();
    expectAlertLocalized();
  });

  it("scope-handoffs.tsx:337 — a lista de handoffs com erro mostra o catálogo (QueryError)", async () => {
    switchLocale("pt-BR");
    h.errors = [
      {
        error: ROOT_ERROR,
        // Só a lista (chave com estado/dono/limite); o open-own (chave de 5
        // posições com "open-own") segue sem erro para isolar o sítio.
        match: (key) => key[0] === "api" && key[1] === "handoffs" && key[4] !== "open-own",
      },
    ];
    await mount(() => <ScopeHandoffsScreen project="projA" workspace="wsA" />);
    expectAlertLocalized();
  });

  it("scope-page.tsx:391 — salvar a página com recusa root-only mostra o catálogo no editor", async () => {
    switchLocale("pt-BR");
    h.answers = [{ data: PAGE, match: (key) => key[0] === "page" }];
    h.throws.adminWritePage = ROOT_ERROR;
    await mount(
      () => <ScopePageScreen editing path="notes/x.md" project="projA" workspace="wsA" />,
    );
    buttonByAriaLabel("Salvar").click();
    await flush();
    expectAlertLocalized();
  });

  it("scope-page.tsx:550 — restaurar do checkpoint com recusa mostra o catálogo no diálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [
      { error: new ApiError(404, "page not found"), match: (key) => key[0] === "page" },
    ];
    h.throws.adminRestorePage = ROOT_ERROR;
    h.answers = [
      {
        data: [CHECKPOINT],
        match: (key) => key[0] === "admin" && key[1] === "checkpoints",
      },
    ];
    await mount(
      () => <ScopePageScreen editing={false} path="notes/x.md" project="projA" workspace="wsA" />,
    );
    // 404 com histórico: a oferta de restauração abre o RestoreDialog.
    buttonByExactText("Restaurar página do histórico").click();
    await flush();
    const restoreDialog = document.querySelector('[role="dialog"]');
    expect(restoreDialog, "diálogo de restauração").not.toBeNull();
    // O botão da linha é só ícone (aria-label "Restaurar", texto vazio).
    const rowButton = restoreDialog!.querySelector<HTMLButtonElement>(
      'button[aria-label="Restaurar"]',
    );
    expect(rowButton, "botão Restaurar da linha").toBeTruthy();
    rowButton!.click();
    await flush();
    // O ConfirmDialog portado pede a confirmação (texto "Restaurar" — o
    // botão da linha tem texto vazio, não colide).
    buttonByExactText("Restaurar").click();
    await flush();
    expectAlertLocalized();
  });

  it("scope-messages.tsx:264 — a lista de mensagens com erro mostra o catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [
      { error: ROOT_ERROR, match: (key) => key[0] === "admin" && key[1] === "messages" },
    ];
    await mount(() => <ScopeMessagesScreen project="projA" workspace="wsA" />);
    // O erro da lista é um `<p>` simples (sem role="alert"): a asserção é
    // pelo texto da tela, não por alerta.
    expectLocalized();
  });

  it("scope-pending.tsx:510 — a fila com erro mostra o catálogo (QueryError)", async () => {
    switchLocale("pt-BR");
    h.errors = [
      {
        error: ROOT_ERROR,
        // Só a lista (status pendente, limite 50); o contador da Shell
        // (limite 200) segue sem erro para isolar o sítio.
        match: (key) =>
          key[0] === "admin" &&
          key[1] === "pending-writes" &&
          key[4] === "pending" &&
          key[5] === 50,
      },
    ];
    await mount(() => <ScopePendingScreen project="projA" workspace="wsA" />);
    expectAlertLocalized();
  });

  it("scope-ops.tsx:219 — o sweep real com recusa mostra o catálogo no diálogo de confirmação", async () => {
    switchLocale("pt-BR");
    h.throws.adminForgetSweep = ROOT_ERROR;
    await mount(() => <ScopeOpsScreen project="projA" workspace="wsA" />);
    const section = sectionByTitle("Varredura de esquecimento");
    // Dry-run desligado: o Executar abre o diálogo de confirmação — o sítio
    // do review é o `error=` do ConfirmDialog.
    const checkbox = section.querySelector<HTMLButtonElement>('[role="checkbox"]');
    expect(checkbox, "checkbox de dry-run").toBeTruthy();
    checkbox!.click();
    await flush();
    buttonByExactText("Executar", section).click();
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog, "diálogo do sweep").not.toBeNull();
    buttonByExactText("Executar", dialog!).click();
    await flush();
    expectAlertLocalized();
  });
});