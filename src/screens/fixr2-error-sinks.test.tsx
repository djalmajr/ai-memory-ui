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

vi.mock("@tanstack/solid-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,
    Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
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
    adminCompact: fn("adminCompact"),
    adminCompactStatus: fn("adminCompactStatus"),
    adminCreateApiCredential: fn("adminCreateApiCredential"),
    adminCreateUser: fn("adminCreateUser"),
    adminEnableUser: fn("adminEnableUser"),
    adminStatus: fn("adminStatus"),
    adminUpdateUser: fn("adminUpdateUser"),
    adminUsers: fn("adminUsers"),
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
  tier: () => h.auth.tier,
  tierResolved: () => true,
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { QueryBoundary, type QueryState } from "~/components/ui-bits";
import { ApiError } from "~/lib/api";
import { switchLocale } from "~/lib/i18n";

import { AuditScreen } from "~/screens/audit";
import { CompactCard } from "~/screens/compact-job";
import { GraphScreen } from "~/screens/graph";
import { MySessionsScreen } from "~/screens/my-sessions";
import { AccessScreen } from "~/screens/access";
import { ScopeSessionsScreen } from "~/screens/scope-sessions";
import { ScopeWikiScreen } from "~/screens/scope-wiki";
import { SessionsByAgentScreen } from "~/screens/sessions-by-agent";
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
  render(make, host);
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
  const button = Array.from(root.querySelectorAll("button")).find(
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