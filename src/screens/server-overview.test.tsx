import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// "Requer atenção" (Visão geral do servidor): o quadro faz fan-out por
// projeto (`loadAttention` → `pendingForProject`). Uma recusa de UM projeto
// não pode derrubar o quadro inteiro: o 400 de escopo ambíguo (o caso do prd:
// `project '…' is ambiguous in workspace '…'`) vira linha própria com a
// mensagem do engine (`engineErrorText`); 404 segue ignorado em silêncio;
// 401/403 e erro de rede (não-`ApiError`) seguem derrubando o bloco.
//
// O mock de `useQuery` exercita o `queryFn` REAL da chave `["admin",
// "attention"]` sobre as APIs mockadas (o quadro é o único bloco com o
// fan-out próprio); os demais blocos recebem dado fixo e saem do escopo.

const AMBIGUOUS = "project 'beta' is ambiguous in workspace 'default': two projects share the name";

const h = vi.hoisted(() => ({
  /** Resposta de `/admin/pending-writes` por `workspace/project`. */
  writes: new Map<string, { error?: unknown; pending?: unknown[] }>(),
  // Só os campos que a tela lê do `status` (counts/providers) importam aqui.
  status: {
    counts: { observations: 0, pages_all: 0, pages_latest: 0, sessions: 0 },
    providers: {
      embedding: { dim: null, model: null, provider: null, status: "ok" },
      llm: { dim: null, model: null, provider: null, status: "ok" },
    },
  },
}));

vi.mock("~/lib/admin-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/admin-api")>();
  return {
    ...actual,
    adminActivityByClient: vi.fn(async () => []),
    adminCheckpoints: vi.fn(async () => []),
    adminPendingWrites: vi.fn(async (scope: { project: string; workspace: string }) => {
      const answer = h.writes.get(`${scope.workspace}/${scope.project}`);
      if (answer?.error !== undefined) throw answer.error;
      return answer?.pending ?? [];
    }),
    adminProjects: vi.fn(async () =>
      [...h.writes.keys()].map((key) => {
        const [workspace, project] = key.split("/") as [string, string];
        return { last_updated: null, page_count: 1, project_name: project, workspace_name: workspace };
      }),
    ),
    adminStatus: vi.fn(async () => h.status),
  };
});

vi.mock("~/lib/query", async () => {
  const { createSignal } = await import("solid-js");
  const ATTENTION = JSON.stringify(["admin", "attention"]);
  return {
    useQuery: (factory: () => { queryFn?: () => Promise<unknown>; queryKey?: unknown[] }) => {
      const cfg = factory();
      const key = JSON.stringify(cfg.queryKey ?? []);
      const refetch = vi.fn(async () => undefined);
      if (key !== ATTENTION) {
        // Blocos de contexto (status, checkpoints, atividade): dado fixo.
        const data = key === JSON.stringify(["admin", "status"]) ? h.status : [];
        return { data, error: null, isError: false, isPending: false, refetch };
      }
      // O quadro exercita o `loadAttention` real sobre as APIs mockadas; o
      // resultado assenta via signal (o getter é rastreado pelo `<For>`).
      const [state, setState] = createSignal<{
        data: unknown;
        error: unknown;
        isError: boolean;
        isPending: boolean;
      }>({ data: undefined, error: null, isError: false, isPending: true });
      void (cfg.queryFn as () => Promise<unknown>)()
        .then((data) => setState({ data, error: null, isError: false, isPending: false }))
        .catch((error: unknown) => setState({ data: undefined, error, isError: true, isPending: false }));
      return {
        get data() {
          return state().data;
        },
        get error() {
          return state().error;
        },
        get isError() {
          return state().isError;
        },
        get isFetching() {
          return false;
        },
        get isPending() {
          return state().isPending;
        },
        refetch,
      };
    },
    useInvalidate: () => vi.fn(),
  };
});

vi.mock("~/lib/auth", () => ({
  authMe: () => ({ username: "ana" }),
  canAdminWrite: () => true,
  canManageUsers: () => true,
  canMutate: () => true,
  ensureTier: vi.fn(async () => "anonymous"),
  isAdminTier: () => true,
  tier: () => "root",
  tierResolved: () => true,
}));

vi.mock("@tanstack/solid-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,
    Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
  };
});

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { ApiError } from "~/lib/api";
import { switchLocale } from "~/lib/i18n";

import { ServerOverviewScreen } from "~/screens/server-overview";

const tick = () => new Promise((r) => setTimeout(r, 0));

async function mount(): Promise<void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(() => <ServerOverviewScreen />, host);
  for (let i = 0; i < 6; i += 1) await tick();
}

/** A seção do quadro "Requer atenção" — o h2 nomeia o bloco (locator escopado). */
function attentionSection(): HTMLElement {
  const heading = Array.from(document.querySelectorAll("h2")).find(
    (element) => element.textContent?.trim() === "Requer atenção",
  );
  expect(heading, "h2 do quadro").toBeTruthy();
  const section = heading!.closest("section") as HTMLElement | null;
  expect(section, "seção do quadro").toBeTruthy();
  return section!;
}

/** Linhas do quadro: divs cujos filhos diretos incluem o ponto de estado. */
function attentionRows(section: HTMLElement): HTMLElement[] {
  return Array.from(section.querySelectorAll("div")).filter((element) =>
    element.querySelector(":scope > span[aria-hidden]"),
  );
}

function rowByText(section: HTMLElement, needle: string): HTMLElement {
  const row = attentionRows(section).find((element) => element.textContent?.includes(needle));
  expect(row, `linha com ${needle}`).toBeTruthy();
  return row!;
}

function dotOf(row: HTMLElement): HTMLElement {
  const dot = row.querySelector<HTMLElement>(":scope > span[aria-hidden]");
  expect(dot, "ponto da linha").toBeTruthy();
  return dot!;
}

afterEach(() => {
  document.body.innerHTML = "";
  h.writes.clear();
  switchLocale("en");
  vi.clearAllMocks();
});

describe("Visão geral · Requer atenção: falha de um projeto não derruba o quadro", () => {
  it("400 de um projeto vira linha de falha com a mensagem do engine; 404 some; a pendência do outro projeto segue com Revisar", async () => {
    switchLocale("pt-BR");
    h.writes.set("default/alpha", { pending: [{ id: "1" }, { id: "2" }] });
    h.writes.set("default/beta", { error: new ApiError(400, AMBIGUOUS) });
    h.writes.set("default/gamma", {
      error: new ApiError(404, "project 'gamma' not found in workspace 'default'"),
    });
    await mount();
    const section = attentionSection();
    const body = section.textContent ?? "";

    // A: linha de pendência continua no quadro, com o link de revisão.
    expect(body).toContain("default/alpha");
    expect(body).toContain("aguardando revisão");
    const review = Array.from(section.querySelectorAll("a")).filter(
      (anchor) => anchor.textContent?.trim() === "Revisar",
    );
    expect(review).toHaveLength(1);

    // B: linha de falha — título com o escopo e a mensagem do engine
    // (`engineErrorText` anexa o original num 4xx fora do mapa).
    expect(body).toContain("Não foi possível consultar as propostas de default/beta");
    expect(body).toContain(AMBIGUOUS);
    const failedRow = rowByText(section, "default/beta");
    expect(failedRow.querySelector("a"), "linha de falha sem link Revisar").toBeNull();
    // Tom de erro (não o de aviso): ponto e mensagem destrutivos.
    expect(dotOf(failedRow).classList.contains("bg-destructive")).toBe(true);
    expect(
      Array.from(failedRow.querySelectorAll("span")).some((element) => element.classList.contains("text-destructive")),
      "mensagem em text-destructive",
    ).toBe(true);

    // C: 404 — nenhuma linha, nem no ponto nem no texto.
    expect(body).not.toContain("gamma");

    // O quadro não cai no estado vazio.
    expect(body).not.toContain("Nenhuma proposta pendente.");

    // Controle de tom: a linha de pendência segue com o ponto de aviso.
    expect(dotOf(rowByText(section, "default/alpha")).classList.contains("bg-warning")).toBe(true);
  });

  it("401 derruba o bloco inteiro: estado de erro, sem linhas nem Revisar", async () => {
    switchLocale("pt-BR");
    h.writes.set("default/alpha", { error: new ApiError(401, "session expired") });
    await mount();
    const section = attentionSection();
    const alert = section.querySelector('[role="alert"]');
    expect(alert, "estado de erro do bloco").not.toBeNull();
    expect(alert!.textContent).toContain("Não foi possível carregar");
    expect(alert!.textContent).toContain("Tentar novamente");
    expect(section.textContent).not.toContain("Revisar");
    expect(section.textContent).not.toContain("Nenhuma proposta pendente.");
  });

  it("403 derruba o bloco inteiro (sessão sem permissão é estado global)", async () => {
    switchLocale("pt-BR");
    h.writes.set("default/alpha", { error: new ApiError(403, "forbidden") });
    await mount();
    const section = attentionSection();
    expect(section.querySelector('[role="alert"]'), "estado de erro do bloco").not.toBeNull();
    expect(section.textContent).not.toContain("Revisar");
  });

  it("erro que não é ApiError (rede) derruba o bloco inteiro", async () => {
    switchLocale("pt-BR");
    h.writes.set("default/alpha", { error: new TypeError("Failed to fetch") });
    await mount();
    const section = attentionSection();
    expect(section.querySelector('[role="alert"]'), "estado de erro do bloco").not.toBeNull();
    expect(section.textContent).not.toContain("Revisar");
    expect(section.textContent).not.toContain("Não foi possível consultar as propostas");
  });

  it("só linha de falha: o quadro mostra a linha, não o estado vazio", async () => {
    switchLocale("pt-BR");
    h.writes.set("default/beta", { error: new ApiError(500, "internal error") });
    await mount();
    const section = attentionSection();
    const body = section.textContent ?? "";
    expect(body).toContain("Não foi possível consultar as propostas de default/beta");
    // 5xx fora do mapa mantém só o rótulo genérico (causa de infraestrutura).
    expect(body).toContain("O servidor recusou a operação.");
    expect(body).not.toContain("internal error");
    expect(body).not.toContain("Nenhuma proposta pendente.");
  });
});
