import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// B-F3 (revisão B): cada tela que passou a usar `engineErrorText`/
// `EngineError` (a varredura da B2 listou os sítios; os testes novos da B2
// cobriam o módulo e um ponto de ligação) tem um teste de ligação: a tela é
// montada com a recusa do engine e o texto exibido é o do catálogo, não o
// inglês cru. Um teste por tela:
//
// - scope-page (leitor, r4-F7): 404 "page not found" → "Página não encontrada.";
// - scope-overview (r8-F7): o mesmo 404 no overview → texto do catálogo;
// - login (recovery, r12-F10): Error("invalid credentials") → "Credenciais
//   inválidas." (o `recovery` lança `Error` puro — a classificação é pelo texto);
// - config: 404 no `adminStatus` → texto do catálogo;
// - backups: 404 nos checkpoints → texto do catálogo;
// - server-ops: a recusa root-only do Backup → texto do catálogo no alerta;
// - activity: 404 na atividade por cliente → texto do catálogo.
//
// O mutante deste grupo é a tela voltar ao texto cru (`error.message`): o
// teste correspondente falha (a sonda da revisão provou que os IDs r4-F7,
// r8-F7 e r12-F10 podiam voltar a vazar inglês sem nada falhar).

const h = vi.hoisted(() => ({
  // Recusas por consulta: o mock de `useQuery` devolve erro para as chaves
  // que casam com um destes predicados.
  errors: [] as Array<{ match: (key: readonly unknown[]) => boolean; error: unknown }>,
  // Ações: o mock de `~/lib/admin-api` lança o erro configurado.
  actions: {} as Record<string, unknown>,
  auth: {
    recoveryError: null as unknown,
  },
}));

vi.mock("@tanstack/solid-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,
    Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
    useNavigate: () => vi.fn(),
  };
});

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => Record<string, unknown>) => {
    const cfg = factory();
    const refetch = vi.fn(async () => undefined);
    const key = (cfg.queryKey ?? []) as readonly unknown[];
    if (cfg.enabled === false) {
      return { data: undefined, error: null, isError: false, isFetching: false, isPending: false, refetch };
    }
    for (const { match, error } of h.errors) {
      if (match(key)) {
        return { data: undefined, error, isError: true, isFetching: false, isPending: false, refetch };
      }
    }
    return { data: undefined, error: null, isError: false, isFetching: false, isPending: false, refetch };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/api")>();
  return {
    ...actual,
    briefing: vi.fn(async () => ({})),
    projectOverview: vi.fn(async () => null),
    recentPages: vi.fn(async () => []),
    readPage: vi.fn(async () => ({})),
  };
});

vi.mock("~/lib/admin-api", () => ({
  adminActivityByClient: vi.fn(async () => []),
  adminBackup: vi.fn(async () => {
    if (h.actions.backupError) throw h.actions.backupError;
    return { blob: new Blob(), filename: "b.tar.gz" };
  }),
  adminCheckpoints: vi.fn(async () => []),
  adminCommit: vi.fn(async () => ({ committed: false, reason: "nothing" })),
  adminCompact: vi.fn(async () => ({ kind: "started", job: null })),
  adminCompactStatus: vi.fn(async () => null),
  adminDeletePage: vi.fn(async () => undefined),
  adminExportOkf: vi.fn(async () => ({ blob: new Blob(), filename: "e.tar.gz" })),
  adminPendingWrites: vi.fn(async () => []),
  adminProjects: vi.fn(async () => []),
  adminRestorePage: vi.fn(async () => undefined),
  adminReorg: vi.fn(async () => ({})),
  adminStatus: vi.fn(async () => ({})),
  adminWritePage: vi.fn(async () => undefined),
}));

vi.mock("~/lib/auth", () => ({
  authMe: () => ({ username: "ana" }),
  canAdminWrite: () => true,
  canManageUsers: () => false,
  canMutate: () => true,
  ensureTier: vi.fn(async () => "anonymous"),
  isAdminTier: () => true,
  recovery: vi.fn(async () => {
    if (h.auth.recoveryError) throw h.auth.recoveryError;
  }),
  signIn: vi.fn(async () => "anonymous"),
  signOut: vi.fn(async () => undefined),
  tier: () => "root",
  tierResolved: () => true,
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { bar?: unknown; children?: unknown }) => <div>{props.bar as never}{props.children as never}</div>,
}));

vi.mock("~/components/page-reader", () => ({
  PagePathBreadcrumb: () => <div />,
  PageReader: () => <div />,
}));

// O card de compact (na tela de /ops) traz a máquina de poll; o que se prova
// aqui é o mapeamento de erro do Backup, não o poll.
vi.mock("~/screens/compact-job", () => ({
  CompactCard: () => <div data-testid="compact-card" />,
}));

import { ApiError } from "~/lib/api";
import { switchLocale } from "~/lib/i18n";

import { Route as LoginRoute } from "~/routes/login";
import { ActivityScreen } from "./activity";
import { BackupsScreen } from "./backups";
import { ConfigScreen } from "./config";
import { ScopeOverviewScreen } from "./scope-overview";
import { ScopePageScreen } from "./scope-page";
import { ServerOpsScreen } from "./server-ops";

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

const tick = () => new Promise((r) => setTimeout(r, 0));
async function flush(times = 6): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

async function mount(make: () => JSX.Element): Promise<void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(make, host);
  await flush();
}

const text = () => document.body.textContent ?? "";

/** Valor nativo + evento de input (o caminho do jsdom para campos Solid). */
function fill(selector: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  expect(input, `campo ${selector}`).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
  h.errors = [];
  h.actions = {};
  h.auth.recoveryError = null;
  switchLocale("en");
  vi.clearAllMocks();
});

describe("B-F3: cada tela com engineErrorText/EngineError mostra o texto localizado", () => {
  it("scope-page (leitor, r4-F7): o 404 do engine vira 'Página não encontrada.'", async () => {
    switchLocale("pt-BR");
    h.errors = [
      {
        match: (key) => key[0] === "page",
        error: new ApiError(404, "page not found"),
      },
    ];
    await mount(() => (
      <ScopePageScreen editing={false} path="notes/a.md" project="projA" workspace="wsA" />
    ));
    expect(text()).toContain("Página não encontrada.");
    expect(text()).not.toContain("page not found");
  });

  it("scope-overview (r8-F7): o 404 do overview vira texto do catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [
      {
        match: (key) => key[0] === "project-overview",
        error: new ApiError(404, "page not found"),
      },
    ];
    await mount(() => <ScopeOverviewScreen project="projA" workspace="wsA" />);
    expect(text()).toContain("Página não encontrada.");
    expect(text()).not.toContain("page not found");
  });

  it("login (recovery, r12-F10): 'invalid credentials' vira 'Credenciais inválidas.'", async () => {
    switchLocale("pt-BR");
    // O `recovery` de `~/lib/auth` lança `Error` puro com a mensagem do
    // engine — a classificação é pelo texto, não pelo tipo.
    h.auth.recoveryError = new Error("invalid credentials");
    const AuthFrame = LoginRoute.options.component as () => JSX.Element;
    await mount(AuthFrame);

    document.querySelector<HTMLElement>('[data-testid="recovery-trigger"]')!.click();
    await flush();
    fill("#recovery-token", "token-de-teste");
    fill("#recovery-new-password", "senha-forte-123");
    fill("#recovery-confirm-password", "senha-forte-123");
    await flush();
    document.querySelector<HTMLElement>('[data-testid="recovery-submit"]')!.click();
    await flush();

    const alert = document.querySelector('[role="alert"]');
    expect(alert, "o alerta de erro existe").not.toBeNull();
    expect(alert?.textContent).toContain("Credenciais inválidas.");
    expect(text()).not.toContain("invalid credentials");
  });

  it("config: o 404 do adminStatus vira texto do catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [
      {
        match: (key) => key[0] === "admin" && key[1] === "status",
        error: new ApiError(404, "page not found"),
      },
    ];
    await mount(() => <ConfigScreen />);
    expect(text()).toContain("Página não encontrada.");
    expect(text()).not.toContain("page not found");
  });

  it("backups: o 404 dos checkpoints vira texto do catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [
      {
        match: (key) => key[0] === "admin" && key[1] === "checkpoints",
        error: new ApiError(404, "page not found"),
      },
    ];
    await mount(() => <BackupsScreen />);
    expect(text()).toContain("Página não encontrada.");
    expect(text()).not.toContain("page not found");
  });

  it("server-ops: a recusa root-only do Backup vira texto do catálogo no alerta", async () => {
    switchLocale("pt-BR");
    h.actions.backupError = new ApiError(
      403,
      "admin operation is root-only in multi-user mode",
    );
    await mount(() => <ServerOpsScreen />);

    // O cartão Backup (h2 "Backup") tem o seu botão Executar.
    const heading = Array.from(document.querySelectorAll("h2")).find(
      (element) => element.textContent?.trim() === "Backup",
    );
    expect(heading, "cartão Backup renderizado").toBeTruthy();
    const section = heading!.closest("section")!;
    const run = Array.from(section.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Executar",
    );
    expect(run, "botão Executar do cartão").toBeTruthy();
    run!.click();
    await flush();

    const alert = section.querySelector('[role="alert"]');
    expect(alert, "o alerta do cartão existe").not.toBeNull();
    expect(alert?.textContent).toContain(
      "Operação administrativa somente para root no modo multiusuário.",
    );
    expect(text()).not.toContain("root-only in multi-user mode");
  });

  it("activity: o 404 da atividade por cliente vira texto do catálogo", async () => {
    switchLocale("pt-BR");
    h.errors = [
      {
        match: (key) => key[0] === "admin" && key[1] === "activity-by-client",
        error: new ApiError(404, "page not found"),
      },
    ];
    await mount(() => <ActivityScreen />);
    expect(text()).toContain("Página não encontrada.");
    expect(text()).not.toContain("page not found");
  });
});