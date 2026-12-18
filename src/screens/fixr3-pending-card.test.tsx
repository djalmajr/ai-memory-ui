import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// F6 (rodada 3): a regression achada pelo e2e-cli
// (`scope-writes.e2e.ts`, teste `scope-pending-approve-reject`) — o cartão de
// proposta não monta depois de aprovar, sair e voltar: o clique chega na
// linha, as consultas de detalhe/diff saem e voltam 200, mas o `<li>` do
// cartão nunca entra no DOM.
//
// A causa (bissecção em `src/screens/fixr3-pending-card.test.tsx` + eventos
// do Solid via `DEV.attribution`): a condição do `Show` da grade lia
// `list$.data` — o nó do projection de `~/lib/query` — ANTES da retenção.
// Com a condição dependente do projection e o `Show` montado na troca de
// chave (status), a transição do Solid 2 ficava num hold que não soltava: o
// commit do ramo keyed do cartão (o `<li>`) era estagiado e nunca entrava no
// DOM. A correção inverte a ordem do OR — a retenção responde primeiro e o
// projection só é lido antes da primeira carga do escopo
// (`heldForScope() !== undefined || list$.data !== undefined`).
//
// Este teste usa a camada de consulta REAL (`~/lib/query` + QueryClient com
// os defaults de produção de `src/index.tsx`) — os mocks de `useQuery` dos
// outros testes são síncronos e não exercitavam o caminho. A sequência
// espelha o e2e: aprovar a primeira proposta, sair e voltar (o QueryClient
// persiste), estagiar a segunda (o engine só a nasce após a primeira
// decisão), trocar o Status para "all" (chave nova) e tocar a linha "update".
//
// Sem a correção, o `<li>` não aparece (o teste falha); com ela, monta com o
// motivo e os botões de decisão.

const h = vi.hoisted(() => ({
  proposals: [] as Array<Record<string, unknown>>,
  calls: [] as string[],
}));

function proposal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    confidence: 0.9,
    decided_at: null,
    id: `prop-${Math.random().toString(36).slice(2, 8)}`,
    kind: "semantic",
    operation: "create",
    project_id: "pA",
    run_id: "runA",
    staged_at: 1,
    status: "pending",
    target_path: "notes/a.md",
    title: "Curator Report",
    workspace_id: "wsA",
    ...overrides,
  };
}

vi.mock("~/lib/admin-api", () => ({
  adminApprovePendingWrite: async (_scope: unknown, id: string) => {
    h.calls.push(`approve:${id}`);
    const found = h.proposals.find((item) => item.id === id);
    if (found) found.status = "approved";
    return { page_id: `p-${id}`, status: "approved" };
  },
  adminPendingWrite: async (_scope: unknown, id: string) => {
    h.calls.push(`detail:${id}`);
    return {
      artifact_path: null,
      body_markdown: "# corpo\n",
      checkpoint: null,
      decision_reason: null,
      edit_mode: "rewrite",
      rationale: "por que",
      staged_by_actor_user: "user:root",
      summary: h.proposals.find((item) => item.id === id),
    };
  },
  adminPendingWriteDiff: async (_scope: unknown, id: string) => {
    h.calls.push(`diff:${id}`);
    return { diff: "--- before\n+++ after\n", proposal_id: id };
  },
  adminPendingWrites: async (_scope: unknown, options: { status?: string } = {}) => {
    const status = options.status;
    h.calls.push(`list:${status ?? "all"}`);
    return h.proposals.filter((item) =>
      status === undefined || status === "all" ? true : item.status === status,
    );
  },
  adminRejectPendingWrite: async () => {
    throw new Error("not used");
  },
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

import { ScopePendingScreen } from "./scope-pending";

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

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function flush(times = 10): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

/** Espera até a condição valer (poll de macrotasks) ou estoura o prazo. */
async function until(predicate: () => boolean, label: string, timeoutMs = 3000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`until: prazo estourado — ${label}`);
    await tick();
  }
}

function makeClient(): QueryClient {
  // Os defaults de produção (`src/index.tsx`).
  return new QueryClient({
    defaultOptions: { queries: { gcTime: 5 * 60 * 1000, retry: 1, staleTime: 15 * 1000 } },
  });
}

async function mountScreen(
  client: QueryClient,
): Promise<{ dispose: () => void; host: HTMLElement }> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        <ScopePendingScreen project="projA" workspace="wsA" />
      </QueryClientProvider>
    ),
    host,
  );
  return { dispose, host };
}

function rowByTitle(title: string, host: HTMLElement): HTMLElement {
  const row = Array.from(host.querySelectorAll<HTMLElement>("tr")).find((element) =>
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

/** Abre o filtro "Status" da barra e escolhe a opção (a chave da consulta muda). */
async function clickStatus(host: HTMLElement, option: string): Promise<void> {
  const trigger = Array.from(host.querySelectorAll<HTMLElement>("button")).find((button) =>
    button.textContent?.includes("Status"),
  );
  expect(trigger, "gatilho do filtro Status").toBeTruthy();
  trigger!.click();
  await flush();
  const popover = document.querySelector('[data-slot="popover-content"]');
  expect(popover, "popover do filtro").toBeTruthy();
  const button = Array.from(popover!.querySelectorAll<HTMLElement>("button")).find(
    (element) => element.textContent?.trim() === option,
  );
  expect(button, `opção ${option}`).toBeTruthy();
  button!.click();
  await flush();
}

afterEach(() => {
  document.body.innerHTML = "";
  h.proposals = [];
  h.calls = [];
  vi.clearAllMocks();
});

describe("F6 (rodada 3): o cartão de proposta monta depois da troca de Status (e2e-cli regression)", () => {
  it("aprovar, sair, voltar, estagiar, Status=all e tocar a linha — o cartão monta", async () => {
    const client = makeClient();

    // Montagem 1: a fila pendente traz a primeira proposta.
    h.proposals = [proposal({ id: "prop-1", operation: "create", title: "Curator Report" })];
    const first = await mountScreen(client);
    await until(() => first.host.querySelector("tbody tr") !== null, "linha da 1ª proposta");

    // Tocar a linha: o cartão monta (controle — a 1ª instância funciona).
    rowByTitle("Curator Report", first.host).click();
    await flush();
    expect(first.host.querySelector("li"), "cartão da 1ª proposta").not.toBeNull();

    // Aprovar: diálogo → confirmar.
    buttonByExactText("Approve", first.host).click();
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog, "diálogo de aprovação").not.toBeNull();
    buttonByExactText("Approve", dialog!).click();
    await until(() => (first.host.textContent ?? "").includes("Approved"), "resultado aprovado");

    // Sair e voltar (a aplicação desmonta a tela; o QueryClient persiste).
    first.dispose();
    await flush();

    // Montagem 2: a fila pendente vem vazia (a proposta 1 foi aprovada).
    const second = await mountScreen(client);
    await until(
      () => (second.host.textContent ?? "").includes("No proposals for this filter"),
      "fila vazia na montagem 2",
    );

    // Estagiar a segunda proposta (o engine só a nasce após a 1ª decisão).
    h.proposals = [
      ...h.proposals,
      proposal({ id: "prop-2", operation: "update", title: "Curator Report" }),
    ];

    // Trocar o Status para "all": a chave nova busca as duas propostas.
    await clickStatus(second.host, "all");
    await until(
      () => second.host.querySelectorAll("tbody tr").length === 2,
      "as duas linhas no filtro all",
    );

    // Tocar a linha "update": o cartão DEVE montar — sem a correção, o
    // `<li>` nunca entra no DOM (o clique chega, detalhe/diff voltam 200 e o
    // ramo keyed fica num hold do Solid 2).
    const updateRow = Array.from(second.host.querySelectorAll<HTMLElement>("tbody tr")).find((row) =>
      row.textContent?.includes("update"),
    );
    expect(updateRow, "linha update").toBeTruthy();
    updateRow!.click();
    await flush();

    const card = second.host.querySelector("li");
    expect(card, "cartão da 2ª proposta (o <li> do e2e que não aparece)").not.toBeNull();
    expect(card!.textContent).toContain("Curator Report");
    // O cartão é fresco: o campo de motivo e o Rejeitar existem.
    expect(
      second.host.querySelector('input[placeholder="optional"]'),
      "campo de motivo",
    ).not.toBeNull();
    expect(buttonByExactText("Reject", second.host).textContent).toBe("Reject");
    expect(h.calls).toContain("detail:prop-2");
    expect(h.calls).toContain("diff:prop-2");

    second.dispose();
  });

  it("variante mínima: uma montagem — estagiar, trocar o Status, tocar — o cartão monta", async () => {
    // A bissecção da sonda mostrou que a aprovação, a remontagem e as
    // consultas do cartão são incidentais: o gatilho é a condição da grade
    // ler o projection ANTES da retenção + a troca de chave + o toque. Esta
    // variante mínima falha sem a correção e é a prova mais direta.
    h.proposals = [proposal({ id: "prop-1", operation: "create", title: "Primeira" })];
    const { dispose, host } = await mountScreen(makeClient());
    await until(() => host.querySelectorAll("tbody tr").length === 1, "linha 1");
    h.proposals = [
      ...h.proposals,
      proposal({ id: "prop-2", operation: "update", title: "Segunda" }),
    ];
    await clickStatus(host, "all");
    await until(() => host.querySelectorAll("tbody tr").length === 2, "as duas linhas");
    rowByTitle("Segunda", host).click();
    await flush();
    const cards = host.querySelectorAll("li");
    expect(cards.length, "o cartão monta após a troca de Status").toBe(1);
    expect(cards[0]?.textContent).toContain("Segunda");
    dispose();
  });
});