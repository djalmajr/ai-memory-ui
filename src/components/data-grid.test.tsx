import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buttonVariants } from "~/components/button";
import { DataGrid } from "~/components/data-grid";
import { TablePager } from "~/components/table-pager";
import { cn } from "~/lib/utils";

// jsdom não tem ResizeObserver, que a ScrollArea usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

// jsdom (29) não implementa a API de captura de ponteiro; a alça de
// ordenação chama setPointerCapture no pointerdown.
Element.prototype.setPointerCapture ??= function () {};
Element.prototype.releasePointerCapture ??= function () {};
Element.prototype.hasPointerCapture ??= function () {
  return false;
};

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

type Row = { agent: string; name: string };

const columns = [
  {
    id: "name",
    label: "Name",
    search: (row: Row) => row.name,
    cell: (row: Row) => row.name,
  },
  {
    id: "agent",
    label: "Agent",
    class: "w-28",
    filter: {
      emptyLabel: "No agents",
      label: "Agent",
      value: (row: Row) => row.agent,
    },
    cell: (row: Row) => row.agent,
  },
];

function mountGrid(items: Row[]) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <DataGrid<Row>
        columns={columns}
        empty="EMPTY-TRUE"
        emptyFiltered="EMPTY-FILTERED"
        items={items}
      />
    ),
    host,
  );
  return { dispose, host };
}

describe("DataGrid: vazio de verdade x sem resultado da busca", () => {
  it("sem itens, mostra o vazio de verdade", async () => {
    const { dispose, host } = mountGrid([]);
    await tick();
    expect(host.textContent).toContain("EMPTY-TRUE");
    expect(host.textContent).not.toContain("EMPTY-FILTERED");
    dispose();
  });

  it("com itens mas busca sem casamento, mostra o vazio filtrado", async () => {
    const { dispose, host } = mountGrid([{ agent: "pi", name: "alpha" }]);
    await tick();
    expect(host.textContent).toContain("alpha");
    const input = host.querySelector<HTMLInputElement>("input")!;
    input.value = "zzz-nao-existe";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    await tick();
    expect(host.textContent).toContain("EMPTY-FILTERED");
    expect(host.textContent).not.toContain("EMPTY-TRUE");
    dispose();
  });
});

describe("DataGrid: filtro de faceta sem opções", () => {
  it("sem linhas, o popover mostra a mensagem de vazio em vez de um painel em branco", async () => {
    const { dispose, host } = mountGrid([]);
    await tick();
    const trigger = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Agent"),
    )!;
    trigger.click();
    await tick();
    await tick();
    expect(document.body.textContent).toContain("No agents");
    dispose();
  });

  it("com linhas, o popover lista as opções das linhas carregadas", async () => {
    const { dispose, host } = mountGrid([
      { agent: "pi", name: "alpha" },
      { agent: "codex", name: "beta" },
    ]);
    await tick();
    const trigger = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Agent"),
    )!;
    trigger.click();
    await tick();
    await tick();
    expect(document.body.textContent).toContain("pi");
    expect(document.body.textContent).toContain("codex");
    dispose();
  });
});

describe("DataGrid: gatilhos da barra são o outline do botão Restaurar", () => {
  // A mesma composição que o Button faz em button.tsx: cn(buttonVariants(...), class).
  // cn (twMerge) remove o que o outline substitui, ex.: border-transparent e font-medium.
  const outlineClasses = (dashed = false) =>
    new Set(
      cn(buttonVariants({ variant: "outline" }), dashed ? "border-dashed font-normal" : "font-normal").split(
        /\s+/,
      ),
    );

  function expectOutline(trigger: Element | undefined, dashed = false) {
    expect(trigger, "trigger should be rendered").toBeTruthy();
    const classes = new Set((trigger as HTMLElement).className.split(/\s+/));
    const expected = outlineClasses(dashed);
    for (const token of expected) expect(classes.has(token), `missing ${token}`).toBe(true);
    expect([...classes].sort()).toEqual([...expected].sort());
    // A classe à mão antiga tinha hover e anel próprios, sem fundo.
    expect(classes.has("hover:bg-background")).toBe(false);
    expect(classes.has("focus-visible:ring-2")).toBe(false);
  }

  const triggerByText = (host: HTMLElement, text: string) =>
    Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes(text));

  it("Colunas, Ordenar e faceta usam buttonVariants outline (faceta tracejada)", async () => {
    const { dispose, host } = mountGrid([{ agent: "pi", name: "alpha" }]);
    await tick();
    expectOutline(triggerByText(host, "Columns"));
    expectOutline(triggerByText(host, "Sort"));
    expectOutline(triggerByText(host, "Agent"), true);
    dispose();
  });

  it("filtro de escolha (GridFilter) também é outline tracejado", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <DataGrid<Row>
          columns={columns}
          empty="EMPTY"
          filters={[{ label: "Kind", options: [{ label: "One", value: "one" }], value: "one", onChange: () => undefined }]}
          items={[{ agent: "pi", name: "alpha" }]}
        />
      ),
      host,
    );
    await tick();
    expectOutline(triggerByText(host, "Kind"), true);
    dispose();
  });
});

describe("DataGrid: slot trailing no grupo da direita, antes de Ordenar", () => {
  it("trailing fica no cluster direito e precede o botão Ordenar no DOM", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <DataGrid<Row>
          columns={columns}
          empty="EMPTY"
          items={[{ agent: "pi", name: "alpha" }]}
          trailing={<span data-testid="trailing-slot">TRAIL</span>}
        />
      ),
      host,
    );
    await tick();
    const toolbar = host.querySelector('[role="toolbar"]')!;
    const [leftCluster, rightCluster] = Array.from(toolbar.children);
    const slot = host.querySelector('[data-testid="trailing-slot"]')!;
    expect(rightCluster!.contains(slot)).toBe(true);
    expect(leftCluster!.contains(slot)).toBe(false);
    const sort = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("Sort"))!;
    // Documento: trailing vem antes de Ordenar (compareDocumentPosition 4 = following).
    expect(slot.compareDocumentPosition(sort) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    dispose();
  });
});

describe("DataGrid: ordenação por várias colunas", () => {
  type SortRow = { agent: string; name: string; score: number };

  const sortColumns = [
    {
      id: "name",
      label: "Name",
      cell: (row: SortRow) => row.name,
      sortValue: (row: SortRow) => row.name,
    },
    {
      id: "agent",
      label: "Agent",
      cell: (row: SortRow) => row.agent,
      sortValue: (row: SortRow) => row.agent,
    },
    {
      id: "score",
      label: "Score",
      cell: (row: SortRow) => String(row.score),
      sortValue: (row: SortRow) => row.score,
    },
  ];

  const sortItems: SortRow[] = [
    { agent: "codex", name: "beta", score: 3 },
    { agent: "pi", name: "alpha", score: 10 },
    { agent: "pi", name: "alpha", score: 2 },
    { agent: "codex", name: "alpha", score: 7 },
  ];

  function mountSortGrid(items: SortRow[] = sortItems) {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => <DataGrid<SortRow> columns={sortColumns} empty="EMPTY" items={items} />,
      host,
    );
    return { dispose, host };
  }

  const sortTrigger = (host: HTMLElement) =>
    Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("Sort"))!;

  const openSortPopover = async (host: HTMLElement) => {
    sortTrigger(host).click();
    await tick();
    await tick();
  };

  const clickButtonByText = async (text: string) => {
    const button = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === text,
    )!;
    expect(button, `button ${text}`).toBeTruthy();
    button.click();
    await tick();
    await tick();
  };

  const sortRowsInPopover = () =>
    Array.from(document.querySelectorAll("[data-sort-row]")) as HTMLElement[];

  const rowButtons = (row: HTMLElement) => Array.from(row.querySelectorAll("button"));

  // A alça é o único button com data-sort-handle; remover leva aria-label
  // "Remove…"; direção leva o texto Ascendente/Descendente. Sobra o seletor
  // de coluna (mostra o rótulo da coluna).
  const columnSelectTrigger = (row: HTMLElement) =>
    rowButtons(row).find(
      (b) =>
        !b.hasAttribute("data-sort-handle") &&
        !(b.getAttribute("aria-label") ?? "").startsWith("Remove") &&
        !/Ascending|Descending/.test(b.textContent ?? ""),
    )!;

  const headerButton = (host: HTMLElement, label: string) =>
    Array.from(host.querySelectorAll("th button")).find((b) =>
      b.textContent?.includes(label),
    ) as HTMLButtonElement;

  const rowTexts = (host: HTMLElement) =>
    Array.from(host.querySelectorAll("tbody tr")).map((tr) => tr.textContent ?? "");

  const announcement = () => document.querySelector('[aria-live="polite"]')?.textContent ?? "";

  const shiftClickHeader = async (host: HTMLElement, label: string) => {
    headerButton(host, label).dispatchEvent(
      new MouseEvent("click", { bubbles: true, shiftKey: true }),
    );
    await tick();
  };

  const openColumnOptions = async (row: HTMLElement) => {
    columnSelectTrigger(row).click();
    await tick();
    await tick();
    return Array.from(document.querySelectorAll('[role="option"]')).map((o) =>
      o.textContent?.trim(),
    );
  };

  const clickOption = async (label: string) => {
    const option = Array.from(document.querySelectorAll('[role="option"]')).find(
      (o) => o.textContent?.trim() === label,
    )! as HTMLElement;
    expect(option, `option ${label}`).toBeTruthy();
    option.click();
    await tick();
    await tick();
  };

  // O gatilho do seletor de direção mostra o valor atual (Ascending/
  // Descendente); o de coluna mostra o rótulo da coluna.
  const directionSelectTrigger = (row: HTMLElement) =>
    rowButtons(row).find((b) => /^(Ascending|Descending)$/.test((b.textContent ?? "").trim()))!;

  // Eventos de ponteiro para a alça: pointerId fixo para o guard de arrasto.
  const pointer = (type: string, init: PointerEventInit = {}) =>
    new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, ...init });

  // jsdom não faz layout: com rects zerados todas as linhas empatam e o alvo
  // do arrasto seria sempre a primeira. Mocka a geometria (linhas de 40px
  // empilhadas) para o alvo por clientY ser determinístico.
  const mockRowRects = (rows: HTMLElement[]) => {
    rows.forEach((row, position) => {
      const top = position * 40;
      row.getBoundingClientRect = () => ({ top, height: 40, bottom: top + 40 }) as DOMRect;
    });
  };

  it("Adicionar acrescenta no fim até esgotar; o badge mostra a quantidade", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    expect(sortRowsInPopover()).toHaveLength(0);

    await clickButtonByText("Add");
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual(["Name"]);
    expect(sortTrigger(host).textContent).toContain("1");

    await clickButtonByText("Add");
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Name",
      "Agent",
    ]);
    expect(sortTrigger(host).textContent).toContain("2");

    await clickButtonByText("Add");
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Name",
      "Agent",
      "Score",
    ]);
    expect(sortTrigger(host).textContent).toContain("3");

    // Esgotou: o botão desabilita e o motivo sai em tooltip i18n.
    const add = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Add",
    )!;
    expect(add.disabled).toBe(true);
    const wrapper = add.closest("span") as HTMLElement;
    wrapper.dispatchEvent(new MouseEvent("mouseenter"));
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(document.body.textContent).toContain("Every sortable column is already in the sort.");
    dispose();
  });

  it("seletor de coluna de cada linha só oferece colunas não usadas mais a atual", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add");
    await clickButtonByText("Add");

    // Com Name e Agent usados, a linha do Agent oferece Agent (atual) e
    // Score (não usada) — e nunca Name, usado em outra linha.
    expect(await openColumnOptions(sortRowsInPopover()[1]!)).toEqual(["Agent", "Score"]);
    await clickOption("Agent"); // mantém a coluna e fecha o seletor

    // Remove o Agent: ele volta a ser opção não usada na linha do Name.
    // A linha é re-consultada: o re-render após a troca de coluna recria o nó.
    (sortRowsInPopover()[1]!.querySelector('button[aria-label^="Remove"]') as HTMLElement).click();
    await tick();
    await tick();
    expect(await openColumnOptions(sortRowsInPopover()[0]!)).toEqual(["Name", "Agent", "Score"]);
    dispose();
  });

  it("trocar coluna sem repetir: muda o critério no lugar", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await openColumnOptions(sortRowsInPopover()[0]!);
    await clickOption("Agent");
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual(["Agent"]);
    expect(sortTrigger(host).textContent).toContain("1");
    // Sem coluna repetida: adicionar agora traz a primeira não usada (Name).
    await clickButtonByText("Add");
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Agent",
      "Name",
    ]);
    dispose();
  });

  it("mover pelo teclado troca a ordem e anuncia a nova posição", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add");
    await clickButtonByText("Add");

    const handle = document.querySelector('[data-sort-handle="agent"]') as HTMLElement;
    expect(handle, "handle do segundo critério").toBeTruthy();
    handle.focus();
    handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    await tick();

    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Agent",
      "Name",
    ]);
    expect(announcement()).toBe("Sort by Agent moved to position 1 of 2.");
    // O foco segue a linha movida.
    expect((document.activeElement as HTMLElement)?.getAttribute("data-sort-handle")).toBe("agent");

    // Seta para cima no topo não move nem muda o anúncio.
    document
      .querySelector('[data-sort-handle="agent"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    await tick();
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Agent",
      "Name",
    ]);
    expect(announcement()).toBe("Sort by Agent moved to position 1 of 2.");

    // ArrowDown volta à posição original.
    document
      .querySelector('[data-sort-handle="agent"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await tick();
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Name",
      "Agent",
    ]);
    expect(announcement()).toBe("Sort by Agent moved to position 2 of 2.");
    dispose();
  });

  it("Limpar remove todos os critérios", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add");
    await clickButtonByText("Add");
    expect(sortTrigger(host).textContent).toContain("2");

    await clickButtonByText("Clear");
    expect(sortRowsInPopover()).toHaveLength(0);
    expect(sortTrigger(host).textContent?.match(/\d/)).toBeNull();
    expect(document.body.textContent).toContain("No sorting applied");
    dispose();
  });

  it("cabeçalho mostra o número da prioridade ao lado da seta", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add");
    await clickButtonByText("Add");
    expect(headerButton(host, "Name").textContent).toContain("1");
    expect(headerButton(host, "Agent").textContent).toContain("2");
    expect(headerButton(host, "Score").textContent).not.toContain("3");

    // Com um só critério, o número não aparece (a seta já basta).
    await clickButtonByText("Clear");
    await clickButtonByText("Add");
    expect(headerButton(host, "Name").textContent).not.toContain("1");
    dispose();
  });

  it("clique simples troca a ordenação para só a coluna (cicla asc → desc → sem)", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    const original = rowTexts(host);

    const nameHeader = headerButton(host, "Name");
    nameHeader.click();
    await tick();
    expect(rowTexts(host)).toEqual(["alphapi10", "alphapi2", "alphacodex7", "betacodex3"]);

    nameHeader.click();
    await tick();
    expect(rowTexts(host)).toEqual(["betacodex3", "alphapi10", "alphapi2", "alphacodex7"]);

    nameHeader.click();
    await tick();
    expect(rowTexts(host)).toEqual(original);
    expect(sortTrigger(host).textContent?.match(/\d/)).toBeNull();

    // Com dois critérios, o clique simples troca para só a coluna clicada.
    nameHeader.click();
    await tick();
    await shiftClickHeader(host, "Agent");
    expect(sortTrigger(host).textContent).toContain("2");
    headerButton(host, "Score").click();
    await tick();
    expect(sortTrigger(host).textContent).toContain("1");
    expect(rowTexts(host)).toEqual(["alphapi2", "betacodex3", "alphacodex7", "alphapi10"]);
    dispose();
  });

  it("números comparam numericamente no clique simples", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    headerButton(host, "Score").click();
    await tick();
    // 2 < 3 < 7 < 10 — não a ordem lexicográfica ("10" < "2").
    expect(rowTexts(host)).toEqual(["alphapi2", "betacodex3", "alphacodex7", "alphapi10"]);
    dispose();
  });

  it("Shift+clique acrescenta no fim e cicla a direção sem mexer nas outras", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();

    headerButton(host, "Name").click();
    await tick();

    // Acrescenta Agent no fim, crescente.
    await shiftClickHeader(host, "Agent");
    expect(sortTrigger(host).textContent).toContain("2");
    expect(rowTexts(host)).toEqual(["alphacodex7", "alphapi10", "alphapi2", "betacodex3"]);

    // Shift+clique de novo cicla a direção dela no lugar (Agent desc).
    await shiftClickHeader(host, "Agent");
    expect(sortTrigger(host).textContent).toContain("2");
    expect(rowTexts(host)).toEqual(["alphapi10", "alphapi2", "alphacodex7", "betacodex3"]);

    // Terceiro clique remove Agent; Name asc permanece intacto (estável).
    await shiftClickHeader(host, "Agent");
    expect(sortTrigger(host).textContent).toContain("1");
    expect(rowTexts(host)).toEqual(["alphapi10", "alphapi2", "alphacodex7", "betacodex3"]);
    dispose();
  });

  it("Esc no meio do arrasto limpa o estado: ponteiro após reabrir não reordena", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent

    // Pressiona a alça com o ponteiro; Esc fecha o popover antes do
    // pointerup, desmontando a alça no meio do arrasto.
    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    expect(handle, "alça do primeiro critério").toBeTruthy();
    handle.dispatchEvent(pointer("pointerdown", { buttons: 1 }));
    const panel = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(panel, "painel do popover").toBeTruthy();
    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    await tick();
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    // Reabre e pressiona o ponteiro sobre a segunda linha (mesmo pointerId,
    // botão pressionado): o estado limpo no fechamento impede o arrasto
    // fantasma do critério preso.
    await openSortPopover(host);
    mockRowRects(sortRowsInPopover());
    const second = document.querySelector('[data-sort-handle="agent"]') as HTMLElement;
    expect(second, "alça do segundo critério").toBeTruthy();
    second.dispatchEvent(pointer("pointermove", { buttons: 1, clientY: 60 }));
    await tick();
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Name",
      "Agent",
    ]);

    // Hover puro (sem botão pressionado) também não reordena.
    second.dispatchEvent(pointer("pointermove", { buttons: 0 }));
    await tick();
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Name",
      "Agent",
    ]);
    dispose();
  });

  it("press/release sem movimento não anuncia; arrasto real anuncia a posição final", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent

    // Press + release na alça sem nenhum movimento: a posição não muda e o
    // anúncio continua vazio (o defeito anunciava "posição 1 de 2").
    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    handle.dispatchEvent(pointer("pointerdown", { buttons: 1 }));
    handle.dispatchEvent(pointer("pointerup", {}));
    await tick();
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Name",
      "Agent",
    ]);
    expect(announcement()).toBe("");

    // pointercancel antes de mover também não anuncia.
    handle.dispatchEvent(pointer("pointerdown", { buttons: 1 }));
    handle.dispatchEvent(pointer("pointercancel", {}));
    await tick();
    expect(announcement()).toBe("");

    // Arrasto real: o pointermove leva Name para a segunda posição (a linha
    // sob o ponteiro) e o anúncio traz a posição final.
    mockRowRects(sortRowsInPopover());
    handle.dispatchEvent(pointer("pointerdown", { buttons: 1 }));
    handle.dispatchEvent(pointer("pointermove", { buttons: 1, clientY: 60 }));
    await tick();
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Agent",
      "Name",
    ]);
    const moved = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    moved.dispatchEvent(pointer("pointerup", {}));
    await tick();
    expect(announcement()).toBe("Sort by Name moved to position 2 of 2.");
    dispose();
  });

  it("guarda do ponteiro: hover sem botão e pointerId estranho não reordena; o ponteiro ativo reordena", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent
    mockRowRects(sortRowsInPopover());

    // Arrasto ativo: ponteiro 1 pressiona a alça do Name.
    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    expect(handle, "alça do primeiro critério").toBeTruthy();
    handle.dispatchEvent(pointer("pointerdown", { buttons: 1 }));

    // Mesmo pointerId, mas sem botão pressionado (hover): não reordena.
    // Sem a metade `buttons` da guarda, este passo reordenaria.
    handle.dispatchEvent(pointer("pointermove", { buttons: 0, clientY: 60 }));
    await tick();
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Name",
      "Agent",
    ]);

    // Botão pressionado, mas ponteiro de outro id: não reordena. Sem a
    // metade `pointerId` da guarda, este passo reordenaria.
    handle.dispatchEvent(pointer("pointermove", { buttons: 1, pointerId: 2, clientY: 60 }));
    await tick();
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Name",
      "Agent",
    ]);

    // O ponteiro ativo, com botão, sobre a segunda linha: reordena — a
    // guarda não bloqueia o arrasto legítimo.
    handle.dispatchEvent(pointer("pointermove", { buttons: 1, clientY: 60 }));
    await tick();
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Agent",
      "Name",
    ]);
    dispose();
  });

  it("anúncio repetido: Limpar zera a região e mover de novo muta com texto idêntico", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent

    // Primeiro arrasto real: Name para a posição 2 e anuncia.
    mockRowRects(sortRowsInPopover());
    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    handle.dispatchEvent(pointer("pointerdown", { buttons: 1 }));
    handle.dispatchEvent(pointer("pointermove", { buttons: 1, clientY: 60 }));
    await tick();
    const moved = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    moved.dispatchEvent(pointer("pointerup", {}));
    await tick();
    expect(announcement()).toBe("Sort by Name moved to position 2 of 2.");

    // Limpar zera o anúncio: o texto velho não sobrevive à edição.
    await clickButtonByText("Clear");
    expect(announcement()).toBe("");

    // Recria os mesmos critérios e repete o mesmo movimento: o texto do
    // anúncio é idêntico ao de antes do Limpar. A região aria-live precisa
    // mutar de novo (o sinal do Solid suprime escrita igual à atual).
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent
    expect(announcement()).toBe("");
    const live = document.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(live, "região aria-live").toBeTruthy();
    let mutations = 0;
    const observer = new MutationObserver((records) => {
      mutations += records.length;
    });
    observer.observe(live, { childList: true, characterData: true, subtree: true });

    mockRowRects(sortRowsInPopover());
    const handle2 = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    handle2.dispatchEvent(pointer("pointerdown", { buttons: 1 }));
    handle2.dispatchEvent(pointer("pointermove", { buttons: 1, clientY: 60 }));
    await tick();
    const moved2 = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    moved2.dispatchEvent(pointer("pointerup", {}));
    await tick();
    observer.disconnect();

    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Agent",
      "Name",
    ]);
    expect(announcement()).toBe("Sort by Name moved to position 2 of 2.");
    expect(mutations, "a região aria-live mutou no movimento repetido").toBeGreaterThan(0);
    dispose();
  });

  it("dois ponteiros: o segundo não sequestra o arrasto e o release do certo ponteiro não o cancela", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent
    mockRowRects(sortRowsInPopover());

    // Ponteiro 1 pressiona a alça do Name: arrasto ativo, pointerId 1.
    const nameHandle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    expect(nameHandle, "alça do primeiro critério").toBeTruthy();
    nameHandle.dispatchEvent(pointer("pointerdown", { buttons: 1, pointerId: 1 }));

    // Ponteiro 2 pressiona a alça do Agent: ignorado — o estado de arrasto
    // pertence ao ponteiro 1. Sem a guarda de start, o estado compartilhado
    // seria sobrescrito e o ponteiro 2 passaria a arrastar o Agent.
    const agentHandle = document.querySelector('[data-sort-handle="agent"]') as HTMLElement;
    agentHandle.dispatchEvent(pointer("pointerdown", { buttons: 1, pointerId: 2 }));

    // Ponteiro 2 tenta arrastar o Agent para o topo: nada muda.
    agentHandle.dispatchEvent(pointer("pointermove", { buttons: 1, pointerId: 2, clientY: 20 }));
    await tick();
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Name",
      "Agent",
    ]);

    // Ponteiro 2 solta na alça do Agent: o arrasto do ponteiro 1 permanece
    // (o release só limpa o estado do próprio ponteiro) e nada é anunciado.
    agentHandle.dispatchEvent(pointer("pointerup", { pointerId: 2 }));
    await tick();
    expect(announcement()).toBe("");

    // Ponteiro 1 conclui o arrasto legítimo: Name vai para a posição 2.
    // Sem a checagem de pointerId no end, o release do ponteiro 2 já teria
    // limpado o estado e este passo não reordenaria.
    nameHandle.dispatchEvent(pointer("pointermove", { buttons: 1, pointerId: 1, clientY: 60 }));
    await tick();
    expect(sortRowsInPopover().map(columnSelectTrigger).map((b) => b.textContent)).toEqual([
      "Agent",
      "Name",
    ]);
    const moved = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    moved.dispatchEvent(pointer("pointerup", { pointerId: 1 }));
    await tick();
    expect(announcement()).toBe("Sort by Name moved to position 2 of 2.");
    dispose();
  });

  it("adicionar critério zera o anúncio", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent
    mockRowRects(sortRowsInPopover());

    // Movimento real anuncia; o anúncio não pode sobreviver ao Add.
    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    handle.dispatchEvent(pointer("pointerdown", { buttons: 1 }));
    handle.dispatchEvent(pointer("pointermove", { buttons: 1, clientY: 60 }));
    await tick();
    const moved = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    moved.dispatchEvent(pointer("pointerup", {}));
    await tick();
    expect(announcement()).toBe("Sort by Name moved to position 2 of 2.");

    await clickButtonByText("Add"); // Score
    expect(announcement()).toBe("");
    dispose();
  });

  it("trocar direção zera o anúncio", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent
    mockRowRects(sortRowsInPopover());

    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    handle.dispatchEvent(pointer("pointerdown", { buttons: 1 }));
    handle.dispatchEvent(pointer("pointermove", { buttons: 1, clientY: 60 }));
    await tick();
    const moved = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    moved.dispatchEvent(pointer("pointerup", {}));
    await tick();
    expect(announcement()).toBe("Sort by Name moved to position 2 of 2.");

    directionSelectTrigger(sortRowsInPopover()[0]!).click();
    await tick();
    await tick();
    await clickOption("Descending");
    expect(announcement()).toBe("");
    dispose();
  });

  it("remover critério zera o anúncio", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent
    mockRowRects(sortRowsInPopover());

    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    handle.dispatchEvent(pointer("pointerdown", { buttons: 1 }));
    handle.dispatchEvent(pointer("pointermove", { buttons: 1, clientY: 60 }));
    await tick();
    const moved = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    moved.dispatchEvent(pointer("pointerup", {}));
    await tick();
    expect(announcement()).toBe("Sort by Name moved to position 2 of 2.");

    (sortRowsInPopover()[0]!.querySelector('button[aria-label^="Remove"]') as HTMLElement).click();
    await tick();
    await tick();
    expect(announcement()).toBe("");
    dispose();
  });

  it("seletor de direção muda a ordem das linhas com desempate pelo segundo critério", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent

    // Name asc + Agent asc: o grupo "alpha" ordena por Agent (codex antes de
    // pi) e "beta" fica no fim.
    expect(rowTexts(host)).toEqual(["alphacodex7", "alphapi10", "alphapi2", "betacodex3"]);

    // Descendente no seletor da linha Name: "beta" sobe ao topo e o grupo
    // "alpha" desce mantendo o desempate por Agent.
    directionSelectTrigger(sortRowsInPopover()[0]!).click();
    await tick();
    await tick();
    await clickOption("Descending");
    expect(rowTexts(host)).toEqual(["betacodex3", "alphacodex7", "alphapi10", "alphapi2"]);

    // Crescente de volta restaura a ordem anterior.
    directionSelectTrigger(sortRowsInPopover()[0]!).click();
    await tick();
    await tick();
    await clickOption("Ascending");
    expect(rowTexts(host)).toEqual(["alphacodex7", "alphapi10", "alphapi2", "betacodex3"]);
    dispose();
  });
});

describe("TablePager: seta desabilitada usa o token de desabilitado", () => {
  it("próxima/última desabilitadas têm disabled:text-muted-foreground", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <TablePager
          onPage={() => undefined}
          onPageSize={() => undefined}
          page={1}
          pageSize={15}
          total={3}
        />
      ),
      host,
    );
    await tick();
    const next = host.querySelector<HTMLButtonElement>('button[aria-label="Next page"]')!;
    expect(next.disabled).toBe(true);
    expect(next.className).toContain("disabled:text-muted-foreground");
    const prev = host.querySelector<HTMLButtonElement>('button[aria-label="Previous page"]')!;
    expect(prev.disabled).toBe(true);
    expect(prev.className).toContain("disabled:text-muted-foreground");
    dispose();
  });
});
