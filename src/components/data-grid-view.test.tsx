import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { DataGrid } from "~/components/data-grid";

// Persistência da visão do DataGrid (`persistKey` + sessionStorage) e o
// indicador discreto de carregamento (`busy`). Decisões 1 e 2 do brief A1:
// a visão (ordenação, colunas ocultas, tamanho de página) sobrevive a
// desmontar/montar; a busca não entra no storage; valor inválido é ignorado
// sem lançar erro.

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
async function flush(times = 6): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

const VIEW_KEY_PREFIX = "ai-memory-ui.grid-view.";

type Row = { name: string; score: number };

const items: Row[] = [
  { name: "beta", score: 2 },
  { name: "alpha", score: 1 },
];

const columns = [
  {
    id: "name",
    label: "Name",
    search: (row: Row) => row.name,
    sortValue: (row: Row) => row.name,
    cell: (row: Row) => row.name,
  },
  {
    id: "score",
    label: "Score",
    sortValue: (row: Row) => row.score,
    cell: (row: Row) => String(row.score),
  },
  {
    id: "note",
    label: "Note",
    cell: (row: Row) => `n-${row.score}`,
  },
];

function mountGrid(props: { busy?: boolean; persistKey?: string; scrollClass?: string } = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <DataGrid<Row>
        busy={props.busy}
        columns={columns}
        empty="EMPTY"
        items={items}
        persistKey={props.persistKey}
        scrollClass={props.scrollClass}
      />
    ),
    host,
  );
  return { dispose, host };
}

const firstRowText = (host: HTMLElement) =>
  host.querySelector("tbody tr")?.textContent ?? "";

const sortBadge = (host: HTMLElement) => {
  const trigger = Array.from(host.querySelectorAll("button")).find((b) =>
    b.textContent?.startsWith("Sort"),
  );
  return (trigger?.textContent ?? "").replace("Sort", "");
};

const headerLabels = (host: HTMLElement) =>
  Array.from(host.querySelectorAll("th")).map((th) => th.textContent?.trim() ?? "");

async function clickHeader(host: HTMLElement, title: string) {
  const button = host.querySelector<HTMLButtonElement>(`th button[title="${title}"]`);
  expect(button, `cabeçalho ordenável ${title}`).toBeTruthy();
  button!.click();
  await flush();
}

async function openColumnsPopover(host: HTMLElement) {
  const trigger = Array.from(host.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("Columns"),
  );
  expect(trigger, "gatilho Colunas").toBeTruthy();
  trigger!.click();
  await flush();
  return document.querySelector('[data-slot="popover-content"]')!;
}

async function hideColumn(host: HTMLElement, label: string) {
  const popover = await openColumnsPopover(host);
  const button = Array.from(popover.querySelectorAll("button")).find((b) =>
    b.textContent?.includes(label),
  );
  expect(button, `coluna ${label} no popover`).toBeTruthy();
  button!.click();
  await flush();
}

const pageSizeTrigger = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]');

async function setPageSize(host: HTMLElement, size: string) {
  const trigger = pageSizeTrigger(host);
  expect(trigger, "gatilho do tamanho de página").toBeTruthy();
  trigger!.click();
  await flush();
  const option = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
    (option) => option.textContent?.trim() === size,
  );
  expect(option, `opção ${size} no listbox`).toBeTruthy();
  option!.click();
  await flush();
}

function setSearch(host: HTMLElement, value: string) {
  const input = host.querySelector<HTMLInputElement>('input[placeholder="Search…"]');
  expect(input, "campo de busca").toBeTruthy();
  input!.value = value;
  input!.dispatchEvent(new Event("input", { bubbles: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
  sessionStorage.clear();
});

describe("DataGrid: a visão persiste sob persistKey (sessionStorage)", () => {
  it("ordenação, coluna oculta e tamanho de página sobrevivem a desmontar e montar de novo", async () => {
    const first = mountGrid({ persistKey: "a1-round" });
    await flush();
    await clickHeader(first.host, "Name");
    await hideColumn(first.host, "Score");
    await setPageSize(first.host, "30");
    setSearch(first.host, "alp");
    await flush();

    // A busca NÃO entra no storage (é assunto da URL — decisão 2).
    const stored = JSON.parse(
      sessionStorage.getItem(VIEW_KEY_PREFIX + "a1-round") ?? "{}",
    ) as Record<string, unknown>;
    expect(stored.sort).toEqual([{ desc: false, id: "name" }]);
    expect(stored.hidden).toEqual({ score: true });
    expect(stored.pageSize).toBe(30);

    first.dispose();
    await flush();

    const second = mountGrid({ persistKey: "a1-round" });
    await flush();
    // Ordenação restaurada: alpha primeiro (crescente por Name).
    expect(firstRowText(second.host)).toContain("alpha");
    expect(sortBadge(second.host)).toBe("1");
    // Coluna oculta continua oculta.
    expect(headerLabels(second.host)).not.toContain("Score");
    // Tamanho de página restaurado.
    expect(pageSizeTrigger(second.host)?.textContent?.trim()).toContain("30");
    // Busca não volta: o campo nasce vazio.
    expect(
      second.host.querySelector<HTMLInputElement>('input[placeholder="Search…"]')?.value,
    ).toBe("");
    second.dispose();
  });

  it("JSON quebrado no storage é ignorado sem lançar erro", async () => {
    sessionStorage.setItem(VIEW_KEY_PREFIX + "a1-broken", "{não é json");
    const { dispose, host } = mountGrid({ persistKey: "a1-broken" });
    await flush();
    expect(host.textContent).toContain("beta");
    expect(sortBadge(host)).toBe("");
    expect(headerLabels(host)).toEqual(["Name", "Score", "Note"]);
    expect(pageSizeTrigger(host)?.textContent?.trim()).toContain("15");
    dispose();
  });

  it("critério de coluna que não existe mais é descartado", async () => {
    sessionStorage.setItem(
      VIEW_KEY_PREFIX + "a1-ghost",
      JSON.stringify({
        hidden: {},
        pageSize: 15,
        sort: [
          { desc: true, id: "coluna-que-sumiu" },
          { desc: false, id: "name" },
        ],
      }),
    );
    const { dispose, host } = mountGrid({ persistKey: "a1-ghost" });
    await flush();
    // Só o critério válido sobrevive: badge 1 e ordem por name crescente.
    expect(sortBadge(host)).toBe("1");
    expect(firstRowText(host)).toContain("alpha");
    dispose();
  });

  it("tamanho de página fora das opções cai no padrão", async () => {
    sessionStorage.setItem(
      VIEW_KEY_PREFIX + "a1-size",
      JSON.stringify({ hidden: {}, pageSize: 7, sort: [] }),
    );
    const { dispose, host } = mountGrid({ persistKey: "a1-size" });
    await flush();
    expect(pageSizeTrigger(host)?.textContent?.trim()).toContain("15");
    dispose();
  });

  it("esconder todas as colunas ocultáveis no storage é ignorado (a grade nunca fica sem coluna)", async () => {
    sessionStorage.setItem(
      VIEW_KEY_PREFIX + "a1-hideall",
      JSON.stringify({
        hidden: { name: true, note: true, score: true },
        pageSize: 15,
        sort: [],
      }),
    );
    const { dispose, host } = mountGrid({ persistKey: "a1-hideall" });
    await flush();
    expect(headerLabels(host)).toEqual(["Name", "Score", "Note"]);
    dispose();
  });

  it("sem persistKey a grade não escreve nada no storage", async () => {
    const { dispose, host } = mountGrid();
    await flush();
    await clickHeader(host, "Name");
    expect(sessionStorage.length).toBe(0);
    dispose();
  });

  it("trocar o persistKey (navegação entre escopos) lê a visão da chave destino sem misturar as duas", async () => {
    // Visão da chave B já gravada: name descendente.
    sessionStorage.setItem(
      VIEW_KEY_PREFIX + "a1-keyB",
      JSON.stringify({ hidden: {}, pageSize: 15, sort: [{ desc: true, id: "name" }] }),
    );
    const [key, setKey] = createSignal("a1-keyA");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <DataGrid<Row> columns={columns} empty="EMPTY" items={items} persistKey={key()} />
      ),
      host,
    );
    await flush();
    // A: sem visão gravada → ordem original (beta primeiro).
    expect(firstRowText(host)).toContain("beta");

    // Ordena por name crescente na chave A.
    await clickHeader(host, "Name");
    expect(firstRowText(host)).toContain("alpha");
    expect(sortBadge(host)).toBe("1");

    // Navega para o escopo B: a visão de B (desc) entra.
    setKey("a1-keyB");
    await flush();
    expect(firstRowText(host)).toContain("beta");
    expect(sortBadge(host)).toBe("1");

    // A visão de A não foi sobrescrita pela de B na troca (a escrita
    // escalonada não vaza para a chave nova).
    const storedA = JSON.parse(
      sessionStorage.getItem(VIEW_KEY_PREFIX + "a1-keyA") ?? "{}",
    ) as { sort?: unknown };
    expect(storedA.sort).toEqual([{ desc: false, id: "name" }]);

    // Voltar para A devolve a visão de A.
    setKey("a1-keyA");
    await flush();
    expect(firstRowText(host)).toContain("alpha");

    dispose();
  });
});

describe("DataGrid: scrollClass alcanza o viewport", () => {
  it("a classe de altura chega ao elemento que rola", async () => {
    const { dispose, host } = mountGrid({ scrollClass: "max-h-40" });
    await flush();
    const viewport = host.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
    expect(viewport.className).toContain("max-h-40");
    dispose();
  });
});

describe("DataGrid: indicador discreto de carregamento (busy)", () => {
  it("busy marca a grade como ocupada e mostra o indicador girando", async () => {
    const { dispose, host } = mountGrid({ busy: true });
    await flush();
    expect(host.querySelector('[aria-busy="true"]'), "aria-busy na grade").toBeTruthy();
    expect(host.querySelector(".animate-spin"), "indicador girando").toBeTruthy();
    dispose();
  });

  it("sem busy não há aria-busy nem indicador", async () => {
    const { dispose, host } = mountGrid();
    await flush();
    expect(host.querySelector('[aria-busy="true"]')).toBeNull();
    expect(host.querySelector(".animate-spin")).toBeNull();
    dispose();
  });
});