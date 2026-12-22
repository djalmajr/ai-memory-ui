import { render } from "@solidjs/web";

if (!HTMLElement.prototype.showPopover) {
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
  HTMLElement.prototype.hidePopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
}
Object.defineProperty(HTMLElement.prototype, "checkVisibility", {
  configurable: true,
  value: () => true,
});
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Regression achada pelo e2e-cli (rodada 2): em `scope-pending.tsx`, aprovar
// uma proposta e depois abrir outra deixa o cartão com o "aprovada" da
// anterior, e o Rejeitar some. A A1 manteve a grade montada, e o
// `<Show when={selected()}>` não remonta o `ProposalCard` ao trocar de
// proposta — o estado local do cartão (outcome, reason, ask, busy) persiste
// sobre a proposta nova. A correção é o `keyed` do Show (remonta por
// proposta); o mesmo vale para o `ObservationsDrawer` de `scope-sessions`
// (estado local: busca/ordenação/tipo).
//
// O teste aprova A, abre B SEM passar por `null` (a seleção vai de A direto
// para B) e afirma que o campo de motivo e o Rejeitar aparecem — antes do
// `keyed`, o cartão de B herdava o `outcome` aprovado de A: sem motivo, sem
// Rejeitar, com a mensagem de "aprovada" de A.

const state = vi.hoisted(() => ({
  observations: {} as Record<string, { records: Array<Record<string, unknown>>; total: number }>,
  projects: [] as Array<Record<string, unknown>>,
  proposals: [] as Array<Record<string, unknown>>,
  sessions: [] as Array<Record<string, unknown>>,
}));

vi.mock("~/lib/query", () => {
  const useQuery = (factory: () => { queryKey: unknown[] }) => {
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
    if (key[0] === "api" && key[1] === "sessions") {
      return { ...base, data: { sessions: state.sessions, total: state.sessions.length } };
    }
    if (key[0] === "management" && key[1] === "projects") {
      return { ...base, data: state.projects };
    }
    if (key[0] === "management" && key[1] === "sessions") {
      return { ...base, data: { sessions: state.sessions, total: state.sessions.length } };
    }
    if (key[0] === "management" && key[1] === "observations") {
      // A chave leva o session_id na posição 4: cada sessão tem suas
      // observações (o offset da posição 5 não muda a resposta aqui).
      const obs = state.observations[key[4]];
      return {
        ...base,
        data: obs === undefined ? undefined : { page_size: 50, records: obs.records, total: obs.total },
      };
    }
    return { ...base, data: undefined };
  };
  return { useQuery, useInvalidate: () => vi.fn() };
});

vi.mock("~/lib/management-api", () => ({
  isManagementRouteMissing: () => false,
  myProjects: vi.fn(async () => state.projects),
  mySessionObservations: vi.fn(async () => ({ page_size: 50, records: [], total: 0 })),
  mySessions: vi.fn(async () => ({ page_size: 50, sessions: [], total: 0 })),
  purgeMySession: vi.fn(async () => {
    throw new Error("not used");
  }),
}));

vi.mock("~/lib/admin-api", () => ({
  adminApprovePendingWrite: vi.fn(async (_scope: unknown, id: string) => ({
    page_id: `p-${id}`,
    status: "approved",
  })),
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

vi.mock("~/lib/scope-api", () => ({
  OBSERVATION_KINDS: [],
  labelIdentityKey: (value: string | null | undefined) => value ?? "",
  listSessionObservations: vi.fn(async () => ({
    elided_other_scope: 0,
    page_size: 50,
    records: [],
    total: 0,
  })),
  listSessions: vi.fn(async () => ({ sessions: [] })),
}));

vi.mock("~/lib/auth", () => ({
  canAdminWrite: () => true,
  canMutate: () => true,
  isAdminTier: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { MySessionsScreen } from "./my-sessions";
import { ScopePendingScreen } from "./scope-pending";
import { ScopeSessionsScreen } from "./scope-sessions";

// jsdom não tem ResizeObserver, que a ScrollArea/grade usa.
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

function rowByTitle(title: string): HTMLElement {
  const row = Array.from(document.querySelectorAll("tr")).find((element) =>
    element.textContent?.includes(title),
  );
  expect(row, `linha ${title}`).toBeTruthy();
  return row!;
}

function buttonByExactText(label: string, root: ParentNode = document): HTMLElement {
  const button = Array.from(root.querySelectorAll("button")).find(
    (element) => element.textContent?.trim() === label,
  );
  expect(button, `botão ${label}`).toBeTruthy();
  return button!;
}

const PROPOSAL_A = {
  confidence: 0.9,
  decided_at: null,
  id: "prop-A",
  kind: "semantic",
  operation: "update",
  project_id: "pA",
  run_id: "runA",
  staged_at: 1,
  status: "pending",
  target_path: "notes/a.md",
  title: "Proposta A",
  workspace_id: "wsA",
};

const PROPOSAL_B = {
  ...PROPOSAL_A,
  id: "prop-B",
  target_path: "notes/b.md",
  title: "Proposta B",
};

const SESSION_A = {
  actor_user: "user:root",
  agent_kind: "claude-code",
  cwd: "/tmp/a",
  ended_at: null,
  observation_count: 0,
  session_id: "sessaaaa000000000000000000000000000000000000000000000000000000000",
  started_at: "2026-12-01T07:00:00Z",
};

const SESSION_B = {
  ...SESSION_A,
  cwd: "/tmp/b",
  session_id: "sessbbbb000000000000000000000000000000000000000000000000000000000",
};

// F3 (rodada 3): o `MySessionsScreen` entra na mesma regressão do cartão de
// propostas — o `ObservationsDrawer` remonta por sessão (`Show` keyed);
// sem ele, o painel herdava o `offset` (página) da sessão anterior.
const PROJECT_WS = {
  last_activity: "",
  last_updated: "",
  observation_count: 0,
  open_session_count: 0,
  page_count: 0,
  project_id: "pA",
  project_name: "projA",
  session_count: 0,
  workspace_id: "wsA",
  workspace_name: "wsA",
};

function obsRecords(count: number): Array<Record<string, unknown>> {
  return Array.from({ length: count }, (_unused, i) => ({
    body: `corpo ${i}`,
    created_at: "2026-12-01T07:00:00Z",
    kind: "observation",
    title: `obs ${i}`,
  }));
}

function viewButtons(): HTMLElement[] {
  return Array.from(document.querySelectorAll('button[aria-label="View observations"]'));
}

afterEach(() => {
  document.body.innerHTML = "";
  state.observations = {};
  state.projects = [];
  state.proposals = [];
  state.sessions = [];
  vi.clearAllMocks();
});

describe("Regression e2e-cli (rodada 2): o cartão de detalhe remonta por proposta", () => {
  it("scope-pending: aprovar A e abrir B sem passar por null traz motivo e Rejeitar", async () => {
    state.proposals = [PROPOSAL_A, PROPOSAL_B];
    await mount(() => <ScopePendingScreen project="projA" workspace="wsA" />);

    // Cartão de A: aprovar (diálogo de confirmação → confirm).
    rowByTitle("Proposta A").click();
    await flush();
    buttonByExactText("Approve").click();
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog, "diálogo de aprovação").not.toBeNull();
    buttonByExactText("Approve", dialog!).click();
    await flush();
    // A proposta A ficou aprovada: o cartão mostra o resultado e a linha de
    // ação (motivo + Reject) some — é o estado esperado de A.
    expect(text()).toContain("Approved · page p-prop-A");
    expect(document.querySelector('input[placeholder="optional"]')).toBeNull();

    // Abrir B SEM passar por null: a seleção vai de A direto para B.
    rowByTitle("Proposta B").click();
    await flush();

    // O cartão de B é fresco: o campo de motivo e o Rejeitar aparecem e a
    // mensagem de "aprovada" de A não ficou. Sem o `keyed` do Show, o cartão
    // mantinha o `outcome` de A: sem motivo, sem Rejeitar.
    expect(text()).toContain("Proposta B");
    expect(document.querySelector('input[placeholder="optional"]'), "campo de motivo").not.toBeNull();
    expect(buttonByExactText("Reject").textContent, "botão Rejeitar").toBe("Reject");
    expect(text()).not.toContain("Approved · page p-prop-A");
  });
});

describe("Regression e2e-cli (rodada 2): o painel de observações remonta por sessão", () => {
  it("scope-sessions: trocar de sessão sem passar por null zera a busca do painel", async () => {
    state.sessions = [SESSION_A, SESSION_B];
    await mount(() => <ScopeSessionsScreen project="projA" workspace="wsA" />);

    // Painel de A: digita na busca do painel.
    rowByTitle("sessaaaa").click();
    await flush();
    const search = document.querySelector<HTMLInputElement>(
      'input[placeholder="filter text"]',
    );
    expect(search, "campo de busca do painel").not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(search!, "abc");
    search!.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    expect(search!.value).toBe("abc");

    // Trocar para B sem fechar o painel (a seleção vai de A direto para B —
    // em browser o overlay bloqueia o clique; o mecanismo provado é a troca
    // de seleção sem `null`, a mesma do cartão de propostas).
    rowByTitle("sessbbbb").click();
    await flush();

    // O painel de B é fresco: a busca voltou ao vazio (sem o `keyed`, o
    // campo mantinha "abc" da sessão anterior).
    const searchB = document.querySelector<HTMLInputElement>(
      'input[placeholder="filter text"]',
    );
    expect(searchB, "campo de busca do painel de B").not.toBeNull();
    expect(searchB!.value).toBe("");
  });
});

describe("Regression e2e-cli (rodada 3): o painel de my-sessions remonta por sessão", () => {
  it("my-sessions: trocar de sessão sem passar por null reinicia o offset do painel", async () => {
    state.projects = [PROJECT_WS];
    state.sessions = [SESSION_A, SESSION_B];
    // A tem duas páginas (total 120, 1 registro por página de 50); B tem uma.
    state.observations = {
      [SESSION_A.session_id]: { records: obsRecords(1), total: 120 },
      [SESSION_B.session_id]: { records: obsRecords(1), total: 1 },
    };
    await mount(() => <MySessionsScreen />);

    // Abre o painel de A e avança para a página 2 (offset 50).
    expect(viewButtons().length, "botões de ver observações").toBe(2);
    viewButtons()[0]!.click();
    await flush();
    const drawer = () => document.querySelector('[role="dialog"]');
    expect(drawer(), "painel de observações").not.toBeNull();
    expect(drawer()!.textContent).toContain("Page 1");
    const nextA = drawer()!.querySelector<HTMLButtonElement>('button[aria-label="next"]');
    expect(nextA, "botão next do painel").toBeTruthy();
    nextA!.click();
    await flush();
    expect(drawer()!.textContent).toContain("Page 2");

    // Troca para B SEM fechar o painel (A → B sem `null` — em browser o
    // overlay bloqueia o clique; o mecanismo provado é a troca de seleção).
    viewButtons()[1]!.click();
    await flush();

    // O painel de B é fresco: o offset volta a 0 — "Page 1". Sem o `keyed`
    // do Show, o painel mantinha a instância de A com offset=50 e mostraria
    // "Page 2" sobre as observações de B.
    expect(drawer()!.textContent).toContain("Page 1");
    expect(drawer()!.textContent, "sem a página herdada de A").not.toContain("Page 2");
    expect(drawer()!.textContent).toContain(SESSION_B.session_id);
  });
});