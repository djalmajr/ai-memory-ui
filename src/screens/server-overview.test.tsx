import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// "Requer atenção" (Visão geral do servidor): o quadro faz fan-out por
// projeto (`loadAttention` → `pendingForProject`). Uma recusa de UM projeto
// não pode derrubar o quadro inteiro: o 400 de escopo ambíguo (o caso do prd:
// `project '…' is ambiguous in workspace '…'`) vira linha própria com a
// mensagem do engine (`engineErrorText`); 404 segue ignorado em silêncio;
// 401/403 e erro de rede (não-`ApiError`) seguem derrubando o bloco.
//
// Os testes montam a tela com o `QueryClient` REAL (wrapper `~/lib/query` de
// verdade) sobre as APIs mockadas — caminho de produção, inclusive o refetch
// (F1: as linhas precisam re-renderizar quando o cache muda).

const AMBIGUOUS = "project 'beta' is ambiguous in workspace 'default': two projects share the name";

// A área de rolagem da tabela observa o próprio tamanho, e o jsdom não tem isso.
vi.stubGlobal(
  "ResizeObserver",
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

const h = vi.hoisted(() => ({
  /** Resposta de `/admin/pending-writes` por `workspace/project`. */
  writes: new Map<string, { error?: unknown; pending?: unknown[] }>(),
  client: null as unknown as QueryClient,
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
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  h.client = client;
  render(
    () => (
      <QueryClientProvider client={client}>
        <ServerOverviewScreen />
      </QueryClientProvider>
    ),
    host,
  );
  for (let i = 0; i < 20; i += 1) await tick();
}

function tabNamed(name: string): HTMLElement {
  const tab = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]')).find((element) =>
    element.textContent?.startsWith(name),
  );
  expect(tab, `aba ${name}`).toBeTruthy();
  return tab!;
}

/** O painel da aba "Requer atenção", montado mesmo fora da frente. */
function attentionSection(): HTMLElement {
  const panel = document.getElementById(tabNamed("Requer atenção").getAttribute("aria-controls") ?? "");
  expect(panel, "painel da aba").toBeTruthy();
  return panel!;
}

/** Linhas da tabela, na ordem da tela. */
function attentionRows(section: HTMLElement): HTMLTableRowElement[] {
  return Array.from(section.querySelectorAll<HTMLTableRowElement>("tbody tr"));
}

function rowByText(section: HTMLElement, needle: string): HTMLTableRowElement {
  const row = attentionRows(section).find((element) => element.textContent?.includes(needle));
  expect(row, `linha com ${needle}`).toBeTruthy();
  return row!;
}

/** O número da coluna "Propostas pendentes". */
function countOf(section: HTMLElement, needle: string): string | undefined {
  return rowByText(section, needle).cells[1]?.textContent?.trim();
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
    expect(countOf(section, "default/alpha")).toBe("2");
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
    expect(countOf(section, "default/beta"), "sem número inventado").toBe("—");
    // A falha vem antes das filas.
    expect(attentionRows(section)[0]).toBe(failedRow);
    expect(
      Array.from(failedRow.querySelectorAll("span")).some((element) => element.classList.contains("text-destructive")),
      "mensagem em text-destructive",
    ).toBe(true);

    // C: 404 — nenhuma linha, nem no ponto nem no texto.
    expect(body).not.toContain("gamma");

    // O quadro não cai no estado vazio.
    expect(body).not.toContain("Nenhuma proposta pendente.");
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

  // F1: com o QueryClient real, um refetch que troca o estado do projeto tem
  // de re-renderizar a linha (leitura untracked no callback do `<For>`
  // congelava o DOM na versão a78b1c4 — `STRICT_READ_UNTRACKED`).

  it("refetch real: pendência vira linha de falha, sem Revisar", async () => {
    switchLocale("pt-BR");
    h.writes.set("default/alpha", { pending: [{ id: "1" }] });
    await mount();
    const section = attentionSection();
    expect(section.textContent).toContain("default/alpha");
    h.writes.set("default/alpha", { error: new ApiError(400, AMBIGUOUS) });
    await h.client.refetchQueries({ queryKey: ["admin", "attention"] });
    for (let i = 0; i < 6; i += 1) await tick();
    const data = h.client.getQueryData<Array<{ kind: string }>>(["admin", "attention"]);
    expect(data?.[0]?.kind).toBe("failed");
    expect(section.textContent).toContain("Não foi possível consultar as propostas de default/alpha");
    expect(countOf(section, "default/alpha")).toBe("—");
    expect(section.querySelector("a"), "sem link Revisar após virar falha").toBeNull();
  });

  it("refetch real: falha vira pendência com Revisar", async () => {
    switchLocale("pt-BR");
    h.writes.set("default/alpha", { error: new ApiError(400, AMBIGUOUS) });
    await mount();
    const section = attentionSection();
    expect(section.textContent).toContain("Não foi possível consultar as propostas de default/alpha");
    h.writes.set("default/alpha", { pending: [{ id: "1" }, { id: "2" }] });
    await h.client.refetchQueries({ queryKey: ["admin", "attention"] });
    for (let i = 0; i < 6; i += 1) await tick();
    const data = h.client.getQueryData<Array<{ kind: string }>>(["admin", "attention"]);
    expect(data?.[0]?.kind).toBe("pending");
    expect(countOf(section, "default/alpha")).toBe("2");
    expect(section.textContent).not.toContain("Não foi possível consultar");
    expect(section.querySelector("a"), "link Revisar volta").not.toBeNull();
  });

  it("refetch real: contagem atualiza de 1 para 2", async () => {
    switchLocale("pt-BR");
    h.writes.set("default/alpha", { pending: [{ id: "1" }] });
    await mount();
    const section = attentionSection();
    expect(countOf(section, "default/alpha")).toBe("1");
    h.writes.set("default/alpha", { pending: [{ id: "1" }, { id: "2" }] });
    await h.client.refetchQueries({ queryKey: ["admin", "attention"] });
    for (let i = 0; i < 6; i += 1) await tick();
    expect(countOf(section, "default/alpha")).toBe("2");
  });

  it("é a tabela padrão: filas maiores primeiro, e no limite da consulta o número é 200+", async () => {
    switchLocale("pt-BR");
    const queue = (size: number) => ({
      pending: Array.from({ length: size }, (_, index) => ({ id: String(index) })),
    });
    h.writes.set("default/alpha", queue(3));
    h.writes.set("default/beta", queue(200));
    h.writes.set("default/gamma", queue(199));
    await mount();
    const section = attentionSection();
    expect(section.querySelector("thead")?.textContent).toContain("Propostas pendentes");
    expect(attentionRows(section).map((row) => [row.cells[0].textContent, row.cells[1].textContent])).toEqual([
      ["default/beta", "200+"],
      ["default/gamma", "199"],
      ["default/alpha", "3"],
    ]);
    expect(rowByText(section, "default/beta").querySelector("a")?.textContent).toBe("Revisar");
  });

  it("uma aba por bloco: abre no resumo, e a aba da fila mostra quantos projetos esperam", async () => {
    switchLocale("pt-BR");
    h.writes.set("default/alpha", { pending: [{ id: "1" }] });
    h.writes.set("default/beta", { pending: [{ id: "1" }] });
    await mount();
    const selected = () => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
    expect(selected()).toBe("Resumo");
    expect(attentionSection().hidden).toBe(true);
    expect(tabNamed("Requer atenção").textContent).toBe("Requer atenção2");
    tabNamed("Requer atenção").click();
    for (let i = 0; i < 6; i += 1) await tick();
    expect(selected()).toBe("Requer atenção2");
    expect(attentionSection().hidden).toBe(false);
  });

  it("o número da aba não conta projeto cuja consulta falhou", async () => {
    switchLocale("pt-BR");
    h.writes.set("default/alpha", { pending: [{ id: "1" }] });
    h.writes.set("default/beta", { error: new ApiError(500, "internal error") });
    await mount();
    expect(attentionRows(attentionSection())).toHaveLength(2);
    expect(tabNamed("Requer atenção").textContent).toBe("Requer atenção1");
  });

  it("ordena a coluna pelo número e busca pelo projeto", async () => {
    switchLocale("pt-BR");
    const queue = (size: number) => ({
      pending: Array.from({ length: size }, (_, index) => ({ id: String(index) })),
    });
    h.writes.set("default/alpha", queue(3));
    h.writes.set("default/beta", queue(200));
    h.writes.set("default/gamma", queue(20));
    await mount();
    const section = attentionSection();
    const counts = () => attentionRows(section).map((row) => row.cells[1].textContent);
    const header = Array.from(section.querySelectorAll<HTMLElement>("thead th")).find((cell) =>
      cell.textContent?.includes("Propostas pendentes"),
    );
    header!.querySelector("button")!.click();
    for (let i = 0; i < 6; i += 1) await tick();
    expect(counts()).toEqual(["3", "20", "200+"]);

    const search = section.querySelector("input")!;
    search.value = "gam";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    for (let i = 0; i < 6; i += 1) await tick();
    expect(counts()).toEqual(["20"]);
  });
});

describe("Visão geral · LLM + Embeddings diz o estado em palavras", () => {
  afterEach(() => {
    h.status.providers.llm.status = "ok";
    h.status.providers.embedding.status = "ok";
  });

  it.each([
    ["unknown", "ok", "Sem uso · OK"],
    ["error", "disabled", "Com erro · Desligado"],
    ["unknown", "unknown", "Sem uso"],
  ])("%s e %s", async (llm, embedding, shown) => {
    switchLocale("pt-BR");
    h.status.providers.llm.status = llm;
    h.status.providers.embedding.status = embedding;
    await mount();
    expect(document.body.textContent).toContain(`LLM + Embeddings${shown}`);
    expect(document.body.textContent).not.toContain("unknown");
  });
});
