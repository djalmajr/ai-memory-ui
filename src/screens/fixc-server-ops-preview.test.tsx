import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Fatia C, item 5 — a mesma classe em /ops (server-ops.tsx):
//
// - busca sem resultado na grade de checkpoints afirma "não há commits"
//   (J3-F1): a grade ganha `emptyFiltered` — o vazio filtrado é
//   "Nenhum resultado para o filtro.", o de lista vazia continua sendo
//   "O wiki ainda não tem commits.";
// - a prévia do reorg mostrava o `JSON.stringify` cru (r3-F8): agora é um
//   resumo legível (dry-run/executado + contagem de sessões) e o JSON fica
//   no quadro recolhido "Detalhes técnicos" — o mesmo tratamento da prévia do
//   Mover em scope-sessions.tsx.

const h = vi.hoisted(() => ({
  checkpoints: [] as Array<Record<string, unknown>>,
  reorgReport: null as unknown,
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const key = (cfg.queryKey ?? []) as string[];
    const base = {
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
    if (key[0] === "admin" && key[1] === "projects") return { ...base, data: [] };
    return { ...base, data: undefined };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/admin-api", () => ({
  adminBackup: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminCheckpoints: vi.fn(async () => h.checkpoints),
  adminCommit: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminCompact: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminCompactStatus: vi.fn(async () => null),
  adminExportOkf: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminProjects: vi.fn(async () => []),
  adminReorg: vi.fn(async () => h.reorgReport),
}));

vi.mock("~/lib/api", () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.name = "ApiError";
      this.status = status;
    }
  },
}));

vi.mock("~/lib/auth", () => ({
  canAdminWrite: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

// O cartão de compact (CompactCard) tem máquina de poll própria; fora do
// escopo deste teste — o cartão é renderizado vazio.
vi.mock("~/screens/compact-job", () => ({
  CompactCard: () => <div />,
}));

import { ServerOpsScreen } from "./server-ops";

// jsdom não tem ResizeObserver, que a ScrollArea usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

// jsdom não tem IntersectionObserver, que o rastreador de posição do
// @dnd-kit/dom usa durante o arrasto.
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
} as unknown as typeof IntersectionObserver;

// jsdom não implementa elementFromPoint; o Scroller do @dnd-kit/dom o usa.
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () {
  return null;
};

// jsdom (29) não implementa a API de captura de ponteiro; a alça de
// ordenação chama setPointerCapture no pointerdown.
Element.prototype.setPointerCapture ??= function () {};
Element.prototype.releasePointerCapture ??= function () {};
Element.prototype.hasPointerCapture ??= function () {
  return false;
};

// jsdom não tem Web Animations; o @dnd-kit/dom usa getAnimations/animate.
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

async function mountScreen() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <ServerOpsScreen />, host);
  await flush();
  return { dispose, host };
}

const buttonsByText = (root: ParentNode, text: string) =>
  Array.from(root.querySelectorAll("button")).filter(
    (button) => (button.textContent ?? "").trim() === text,
  );

const sectionByTitle = (title: string) =>
  Array.from(document.querySelectorAll("section")).find(
    (section) => section.querySelector("h2")?.textContent?.trim() === title,
  );

afterEach(() => {
  document.body.innerHTML = "";
  h.checkpoints = [];
  h.reorgReport = null;
  vi.clearAllMocks();
});

describe("server-ops-actions: o vazio filtrado dos checkpoints e a prévia legível do reorg", () => {
  it("a busca sem resultado diz 'no results for the filter', não 'no commits yet'", async () => {
    h.checkpoints = [
      { oid: "a".repeat(40), short_oid: "aaaaaaaa", summary: "write-page: notes/a.md", time: 1765000000 },
    ];
    const { dispose } = await mountScreen();

    const checkpointsCard = sectionByTitle("Checkpoints");
    expect(checkpointsCard, "cartão Checkpoints").toBeTruthy();
    buttonsByText(checkpointsCard!, "Run")[0]!.click();
    await flush();
    expect(
      checkpointsCard!.textContent?.includes("aaaaaaaa"),
      "o commit carregado aparece na grade",
    ).toBe(true);

    const search = checkpointsCard!.querySelector<HTMLInputElement>('input[placeholder="Search…"]');
    expect(search, "campo de busca da grade").toBeTruthy();
    search!.value = "zzz-nao-existe";
    search!.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();

    expect(
      checkpointsCard!.textContent?.includes("No results for the filter."),
      "vazio filtrado: o filtro não encontrou, não é a ausência de commits",
    ).toBe(true);
    expect(
      checkpointsCard!.textContent?.includes("The wiki has no commits yet."),
      "o vazio de lista não se mistura com o filtrado",
    ).toBe(false);
    dispose();
  });

  it("a lista de checkpoints vazia continua dizendo 'no commits yet'", async () => {
    h.checkpoints = [];
    const { dispose } = await mountScreen();

    const checkpointsCard = sectionByTitle("Checkpoints");
    buttonsByText(checkpointsCard!, "Run")[0]!.click();
    await flush();
    expect(
      checkpointsCard!.textContent?.includes("The wiki has no commits yet."),
      "sem filtro, o vazio nomeado permanece",
    ).toBe(true);
    dispose();
  });

  it("a prévia do reorg é resumo legível + JSON no quadro recolhido (dry-run)", async () => {
    h.reorgReport = { dry_run: true, plan: { moves: [] }, sessions_moved: 0 };
    const { dispose } = await mountScreen();

    const reorgCard = sectionByTitle("Reorg");
    expect(reorgCard, "cartão Reorg").toBeTruthy();
    buttonsByText(reorgCard!, "Run")[0]!.click();
    await flush();

    expect(
      reorgCard!.textContent?.includes("Dry-run: no writes to the engine."),
      "resumo legível do dry-run",
    ).toBe(true);
    expect(
      reorgCard!.textContent?.includes("0 sessions would move."),
      "contagem de sessões do plano",
    ).toBe(true);

    const trigger = buttonsByText(reorgCard!, "Technical details")[0];
    const details = trigger?.closest('[data-slot="collapsible"]');
    expect(trigger, "gatilho de detalhes técnicos").toBeTruthy();
    expect(details, "JSON no collapsible").toBeTruthy();
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    expect(details!.querySelector("pre")?.textContent).toContain('"dry_run": true');

    const strayPre = Array.from(reorgCard!.querySelectorAll("pre")).filter(
      (pre) => !pre.closest('[data-slot="collapsible"]'),
    );
    expect(strayPre, "nenhum <pre> cru fora do collapsible").toHaveLength(0);
    dispose();
  });

  it("a prévia do reorg executado diz 'executado' e conta as sessões movidas", async () => {
    h.reorgReport = { dry_run: false, sessions_moved: 2 };
    const { dispose } = await mountScreen();

    const reorgCard = sectionByTitle("Reorg");
    buttonsByText(reorgCard!, "Run")[0]!.click();
    await flush();

    expect(
      reorgCard!.textContent?.includes("Reorg executed on the engine."),
      "resumo da execução real",
    ).toBe(true);
    expect(
      reorgCard!.textContent?.includes("2 sessions moved."),
      "contagem no plural",
    ).toBe(true);
    dispose();
  });
});