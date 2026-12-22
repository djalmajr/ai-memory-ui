import { render as solidRender } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buttonVariants } from "~/components/ui/button";
import { DataGrid } from "~/components/data-grid";
import { TablePager } from "~/components/table-pager";
import { cn } from "~/lib/utils";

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

// jsdom não implementa elementFromPoint; o Scroller do @dnd-kit/dom o usa
// para achar elementos roláveis durante o arrasto.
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

// jsdom não tem Web Animations; o @dnd-kit/dom usa getAnimations/animate
// nas transições de ordenação e na animação de drop (inclusive em
// document.getAnimations, via forceFinishAnimations).
Element.prototype.getAnimations ??= function () {
  return [];
};
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= function () {
  return [];
};
Element.prototype.animate ??= function () {
  return { finished: Promise.resolve(), cancel() {} } as unknown as Animation;
};

// jsdom has no native popover top layer. Mirror its attribute lifecycle so
// keyboard focus and cleanup run against the same element state as a browser.
if (!HTMLElement.prototype.showPopover) {
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
  HTMLElement.prototype.hidePopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
}

const disposers: Array<() => void> = [];
function render(...args: Parameters<typeof solidRender>) {
  let disposed = false;
  const dispose = solidRender(...args);
  const tracked = () => {
    if (disposed) return;
    disposed = true;
    dispose();
  };
  disposers.push(tracked);
  return tracked;
}

const tick = async () => {
  flush();
  await new Promise((r) => setTimeout(r, 0));
  flush();
};

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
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

describe("DataGrid: a última coluna visível não pode ser ocultada (F11)", () => {
  async function openColumns(host: HTMLElement) {
    const trigger = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Columns"),
    )!;
    expect(trigger, "Columns trigger").toBeTruthy();
    trigger.click();
    await tick();
    await tick();
    return document.querySelector('[data-slot="popover-content"]')!;
  }

  const columnButton = (scope: ParentNode, label: string) =>
    Array.from(scope.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(label),
    )!;

  it("escondendo uma das duas, a restante fica marcada e desabilitada", async () => {
    const { dispose, host } = mountGrid([{ agent: "pi", name: "alpha" }]);
    await tick();
    let popover = await openColumns(host);
    // As duas colunas visíveis: nenhuma travada ainda.
    expect(columnButton(popover, "Name").disabled).toBe(false);
    expect(columnButton(popover, "Agent").disabled).toBe(false);

    // Esconde Agent → resta só Name, que vira a última visível e trava.
    columnButton(popover, "Agent").click();
    await tick();
    await tick();
    popover = document.querySelector('[data-slot="popover-content"]')!;
    const nameBtn = columnButton(popover, "Name");
    expect(nameBtn.disabled).toBe(true);
    // Continua marcada (ainda visível).
    expect(nameBtn.getAttribute("data-checked")).toBe("");
    dispose();
  });

  it("com uma coluna visível, o botão já nasce desabilitado", async () => {
    const { dispose, host } = mountGrid([{ agent: "pi", name: "alpha" }]);
    await tick();
    let popover = await openColumns(host);
    // Esconde as duas em sequência: a segunda vira a última e trava.
    columnButton(popover, "Agent").click();
    await tick();
    await tick();
    popover = document.querySelector('[data-slot="popover-content"]')!;
    // Agora só Name visível → desabilitado; clicar não esconde.
    const nameBtn = columnButton(popover, "Name");
    expect(nameBtn.disabled).toBe(true);
    nameBtn.click();
    await tick();
    await tick();
    popover = document.querySelector('[data-slot="popover-content"]')!;
    // Name continua visível (a grade ainda tem a coluna de dados).
    expect(columnButton(popover, "Name").getAttribute("data-checked")).toBe("");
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
    // O arrasto ativo cria um placeholder clonado da linha (feedback do
    // dnd-kit); as asserções olham só as linhas reais.
    Array.from(
      document.querySelectorAll("[data-sort-row]:not([data-dnd-placeholder])"),
    ) as HTMLElement[];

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
      row.getBoundingClientRect = () =>
        ({ top, left: 0, right: 200, bottom: top + 40, width: 200, height: 40, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    });
  };

  // Arrasto sintético pelo @dnd-kit/dom: o PointerSensor escuta pointerdown
  // na alça (pointerType "mouse" ativa sem restrição de distância), e
  // pointermove/pointerup no documento, filtrando pelo pointerId. Entre os
  // passos o dnd-kit agenda pelo requestAnimationFrame e espera o renderer;
  // dragFlush denta frames e microtasks para o arrasto terminar cada passo.
  const dragFlush = async () => {
    for (let step = 0; step < 3; step++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (typeof requestAnimationFrame === "function") {
        await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
      }
    }
  };

  const pressHandle = (handle: HTMLElement, clientY = 20, pointerId = 1) => {
    handle.dispatchEvent(
      pointer("pointerdown", {
        button: 0,
        buttons: 1,
        clientX: 10,
        clientY,
        pointerId,
        pointerType: "mouse",
      }),
    );
  };

  const moveTo = (clientY: number, pointerId = 1) => {
    document.dispatchEvent(
      pointer("pointermove", {
        button: 0,
        buttons: 1,
        clientX: 10,
        clientY,
        pointerId,
        pointerType: "mouse",
      }),
    );
  };

  // Arrasta em passos intermediários, como um ponteiro real: cada dragmove
  // do dnd-kit reordena a lista ao vivo conforme a linha sob o ponteiro.
  const dragTo = async (clientY: number, pointerId = 1) => {
    const start = 20;
    const steps = 5;
    for (let step = 1; step <= steps; step++) {
      moveTo(start + ((clientY - start) * step) / steps, pointerId);
      await dragFlush();
    }
  };

  const releasePointer = (type = "pointerup", pointerId = 1) => {
    document.dispatchEvent(
      pointer(type, {
        button: 0,
        buttons: 0,
        clientX: 10,
        clientY: 20,
        pointerId,
        pointerType: "mouse",
      }),
    );
  };

  const popoverOrder = () =>
    sortRowsInPopover().map((row) => columnSelectTrigger(row).textContent);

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
    const wrapper = add.closest<HTMLElement>('[data-slot="tooltip-trigger"]')!;
    // Depois do clique em "Add", a dica só volta quando o mouse sai e entra.
    wrapper.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true }));
    wrapper.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(document.querySelector('[role="tooltip"]:not([hidden])')?.textContent).toContain(
      "Every sortable column is already in the sort.",
    );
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

  it("cabeçalho anuncia aria-sort em todos os estados", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    const head = () => host.querySelector("th")!;
    expect(head().getAttribute("aria-sort")).toBe("none");
    headerButton(host, "Name").click();
    await tick();
    expect(head().getAttribute("aria-sort")).toBe("ascending");
    headerButton(host, "Name").click();
    await tick();
    expect(head().getAttribute("aria-sort")).toBe("descending");
    headerButton(host, "Name").click();
    await tick();
    expect(head().getAttribute("aria-sort")).toBe("none");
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

  it("Esc no meio do arrasto já reordenado cancela: a ordem volta, nada é anunciado e o próximo arrasto funciona", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent
    mockRowRects(sortRowsInPopover());

    // Arrasto real: Name desce para a segunda posição — a lista reordena ao
    // vivo, sinal e tabela junto.
    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    expect(handle, "alça do primeiro critério").toBeTruthy();
    pressHandle(handle);
    await dragFlush();
    await dragTo(60);
    expect(popoverOrder(), "a reordenação é ao vivo").toEqual(["Agent", "Name"]);

    // Esc fecha o popover com o ponteiro ainda pressionado: o fechamento
    // cancela o arrasto (o pointerup seguinte não anuncia nada).
    const panel = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(panel, "painel do popover").toBeTruthy();
    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    await tick();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    releasePointer();
    await dragFlush();

    // Reabre: o arrasto cancelado devolveu a ordem à de antes — nada foi
    // anunciado, porque para quem opera nada mudou.
    await openSortPopover(host);
    expect(popoverOrder()).toEqual(["Name", "Agent"]);
    expect(announcement()).toBe("");
    expect(rowTexts(host)).toEqual([
      "alphacodex7",
      "alphapi10",
      "alphapi2",
      "betacodex3",
    ]);

    // Um arrasto legítimo seguinte funciona: o cancelamento não prendeu
    // estado nenhum.
    mockRowRects(sortRowsInPopover());
    const nextHandle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    expect(nextHandle, "alça do primeiro critério").toBeTruthy();
    pressHandle(nextHandle);
    await dragFlush();
    await dragTo(60);
    releasePointer();
    await dragFlush();
    expect(popoverOrder()).toEqual(["Agent", "Name"]);
    expect(announcement()).toBe("Sort by Name moved to position 2 of 2.");
    dispose();
  });

  it("pointercancel no meio do arrasto cancela: a ordem volta, nada é anunciado e o próximo arrasto funciona", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent
    mockRowRects(sortRowsInPopover());

    // Arrasto real com reorder ao vivo no meio (Name desce para a posição 2
    // no sinal e nos nós) e pointercancel: o dragend cancelado devolve a
    // ordem à de antes e nada é anunciado.
    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    expect(handle, "alça do primeiro critério").toBeTruthy();
    pressHandle(handle);
    await dragFlush();
    await dragTo(60);
    releasePointer("pointercancel");
    await dragFlush();

    expect(popoverOrder()).toEqual(["Name", "Agent"]);
    expect(announcement()).toBe("");

    // O arrasto seguinte inicia limpo e comita.
    mockRowRects(sortRowsInPopover());
    const nextHandle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    pressHandle(nextHandle);
    await dragFlush();
    await dragTo(60);
    releasePointer();
    await dragFlush();
    expect(popoverOrder()).toEqual(["Agent", "Name"]);
    expect(announcement()).toBe("Sort by Name moved to position 2 of 2.");
    dispose();
  });

  it("press/release sem movimento não anuncia; pointercancel antes de mover também não", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent
    mockRowRects(sortRowsInPopover());

    // Press + release na alça sem nenhum movimento: a posição não muda e o
    // anúncio continua vazio (o defeito anunciava "posição 1 de 2").
    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    expect(handle, "alça do primeiro critério").toBeTruthy();
    pressHandle(handle);
    await dragFlush();
    releasePointer();
    await dragFlush();
    expect(popoverOrder()).toEqual(["Name", "Agent"]);
    expect(announcement()).toBe("");

    // pointercancel antes de mover também não anuncia.
    pressHandle(handle);
    await dragFlush();
    releasePointer("pointercancel");
    await dragFlush();
    expect(popoverOrder()).toEqual(["Name", "Agent"]);
    expect(announcement()).toBe("");
    dispose();
  });

  it("teclado na fronteira da lista não reseta a página (página > 1 permanece)", async () => {
    // 16 itens > DEFAULT_PAGE_SIZE (15): a página 2 existe e o reset de
    // página é observável — um setSort com array novo volta para a 1.
    const manyItems: SortRow[] = Array.from({ length: 16 }, (_, position) => ({
      agent: `agent-${String(position).padStart(2, "0")}`,
      name: `item-${String(position).padStart(2, "0")}`,
      score: position,
    }));
    const { dispose, host } = mountSortGrid(manyItems);
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name — o setSort do Add zera a página
    const nextPage = Array.from(document.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-label") === "Next page",
    )!;
    expect(nextPage, "botão próxima página").toBeTruthy();
    nextPage.click();
    await tick();
    await tick();
    expect(rowTexts(host).join("")).toContain("item-15");

    // Com um critério, a única alça é ao mesmo tempo o topo e o fim: ↑/↓
    // batem na fronteira e não podem chamar setSort (o array novo resetaria
    // a página para 1).
    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    expect(handle, "alça do critério").toBeTruthy();
    handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    await tick();
    handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await tick();
    expect(rowTexts(host).join("")).toContain("item-15");
    expect(rowTexts(host).join("")).not.toContain("item-00");
    dispose();
  });

  it("arrasto na própria linha não reseta a página (página > 1 permanece)", async () => {
    // O mesmo critério arrastado sobre a própria linha não pode chamarse
    // setSort: o array novo resetaria a página para 1 mesmo sem mudança.
    const manyItems: SortRow[] = Array.from({ length: 16 }, (_, position) => ({
      agent: `agent-${String(position).padStart(2, "0")}`,
      name: `item-${String(position).padStart(2, "0")}`,
      score: position,
    }));
    const { dispose, host } = mountSortGrid(manyItems);
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    const nextPage = Array.from(document.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-label") === "Next page",
    )!;
    expect(nextPage, "botão próxima página").toBeTruthy();
    nextPage.click();
    await tick();
    await tick();
    expect(rowTexts(host).join("")).toContain("item-15");

    mockRowRects(sortRowsInPopover());
    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    expect(handle, "alça do critério").toBeTruthy();
    pressHandle(handle, 20); // centro da própria linha
    await dragFlush();
    moveTo(20); // mesmo alvo: target === from
    await dragFlush();
    releasePointer();
    await dragFlush();

    expect(rowTexts(host).join("")).toContain("item-15");
    expect(rowTexts(host).join("")).not.toContain("item-00");
    expect(announcement()).toBe("");
    dispose();
  });

  it("trocar a ordenação na página 2 volta para a página 1", async () => {
    // O efeito de reset de página acompanha o sinal de ordenação: um clique
    // no cabeçalho (setSort com array novo) volta para a página 1.
    const manyItems: SortRow[] = Array.from({ length: 16 }, (_, position) => ({
      agent: `agent-${String(position).padStart(2, "0")}`,
      name: `item-${String(position).padStart(2, "0")}`,
      score: position,
    }));
    const { dispose, host } = mountSortGrid(manyItems);
    await tick();
    const nextPage = Array.from(host.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-label") === "Next page",
    )!;
    expect(nextPage, "botão próxima página").toBeTruthy();
    nextPage.click();
    await tick();
    await tick();
    expect(rowTexts(host).join("")).toContain("item-15");

    headerButton(host, "Name").click();
    await tick();
    expect(rowTexts(host).join("")).toContain("item-00");
    dispose();
  });

  it("anúncio repetido fora do Limpar: mover de novo com texto idêntico muta a região aria-live", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add"); // Name
    await clickButtonByText("Add"); // Agent

    // Anúncio via teclado: Name desce para a posição 2.
    const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    handle.focus();
    handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await tick();
    expect(announcement()).toBe("Sort by Name moved to position 2 of 2.");

    // Fecha e recria os critérios pelos cabeçalhos (clique simples +
    // shift+clique) — esses caminhos não zeram o anúncio, então o sinal
    // continua com o texto de antes.
    const panel = document.querySelector('[role="dialog"]') as HTMLElement;
    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    await tick();
    headerButton(host, "Name").click();
    await tick();
    await shiftClickHeader(host, "Agent");
    await tick();
    await openSortPopover(host);
    expect(announcement()).toBe("Sort by Name moved to position 2 of 2.");

    // O mesmo movimento pelo teclado produz o mesmo texto: a região
    // aria-live precisa mutar de novo (o sinal do Solid suprime escrita
    // igual à atual — sem o reset + microtask em announceSortMove, nada
    // mutaria aqui).
    const live = document.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(live, "região aria-live").toBeTruthy();
    let mutations = 0;
    const observer = new MutationObserver((records) => {
      mutations += records.length;
    });
    observer.observe(live, { childList: true, characterData: true, subtree: true });

    const handle2 = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
    handle2.focus();
    handle2.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await tick();
    observer.disconnect();

    expect(popoverOrder()).toEqual(["Agent", "Name"]);
    expect(announcement()).toBe("Sort by Name moved to position 2 of 2.");
    expect(mutations, "a região aria-live mutou no movimento repetido").toBeGreaterThan(0);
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
    pressHandle(handle);
    await dragFlush();
    await dragTo(60);
    releasePointer();
    await dragFlush();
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
    pressHandle(handle2);
    await dragFlush();
    await dragTo(60);
    releasePointer();
    await dragFlush();
    observer.disconnect();

    expect(popoverOrder()).toEqual(["Agent", "Name"]);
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
    pressHandle(nameHandle, 20, 1);
    await dragFlush();

    // Ponteiro 2 pressiona a alça do Agent: ignorado — o dnd-kit rejeita um
    // segundo ponteiro enquanto há operação ativa (e o segundo toque não é
    // primário). O arrasto pertence ao ponteiro 1.
    const agentHandle = document.querySelector('[data-sort-handle="agent"]') as HTMLElement;
    pressHandle(agentHandle, 60, 2);
    await dragFlush();

    // Ponteiro 2 tenta arrastar o Agent para o topo: o filtro de pointerId
    // do dnd-kit ignora — nada muda.
    moveTo(20, 2);
    await dragFlush();
    expect(popoverOrder()).toEqual(["Name", "Agent"]);

    // Ponteiro 2 solta: o arrasto do ponteiro 1 permanece (o release só
    // trata o próprio ponteiro) e nada é anunciado.
    releasePointer("pointerup", 2);
    await dragFlush();
    expect(announcement()).toBe("");

    // Ponteiro 1 conclui o arrasto legítimo: Name vai para a posição 2.
    await dragTo(60, 1);
    expect(popoverOrder()).toEqual(["Agent", "Name"]);
    releasePointer("pointerup", 1);
    await dragFlush();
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
    pressHandle(handle);
    await dragFlush();
    await dragTo(60);
    releasePointer();
    await dragFlush();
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
    pressHandle(handle);
    await dragFlush();
    await dragTo(60);
    releasePointer();
    await dragFlush();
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
    pressHandle(handle);
    await dragFlush();
    await dragTo(60);
    releasePointer();
    await dragFlush();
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

  it("Esc na seleção fecha só a seleção, não o popover de ordenação", async () => {
    const { dispose, host } = mountSortGrid();
    await tick();
    await openSortPopover(host);
    await clickButtonByText("Add");
    directionSelectTrigger(sortRowsInPopover()[0]!).click();
    await tick();
    await tick();
    const selectContent = document.querySelector<HTMLElement>('[data-slot="select-content"]')!;
    selectContent.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    await tick();
    expect(sortTrigger(host).getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector('[data-slot="select-content"]')?.hasAttribute("hidden")).toBe(true);
    dispose();
  });

  // Espia addEventListener/removeEventListener de document e window e conta
  // os ouvintes ativos por alvo:tipo. O arrasto (@dnd-kit/dom) deixa
  // ouvintes em document/window durante a operação e injeta <style> no head
  // (StyleInjector); fechar o popover e desmontar o DataGrid precisam
  // devolver tudo ao baseline capturado antes do mount — sem os onCleanup de
  // manager.destroy()/dragEntity.destroy() os contadores ficam acima de zero.
  const trackDocumentWindowListeners = () => {
    const counts = new Map<string, number>();
    const wrap = (target: EventTarget, name: string) => {
      const add = target.addEventListener.bind(target);
      const remove = target.removeEventListener.bind(target);
      vi.spyOn(target, "addEventListener").mockImplementation((type, listener, options) => {
        const key = `${name}:${type}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
        add(type, listener, options);
      });
      vi.spyOn(target, "removeEventListener").mockImplementation((type, listener, options) => {
        const key = `${name}:${type}`;
        counts.set(key, (counts.get(key) ?? 0) - 1);
        remove(type, listener, options);
      });
    };
    wrap(document, "document");
    wrap(window, "window");
    return {
      liveListeners: () =>
        [...counts.entries()]
          .filter(([, count]) => count !== 0)
          .map(([key, count]) => `${key}=${String(count)}`),
      // Os que a operação de arrasto registra; o ui-sdk também ouve
      // `pointermove`/`scroll`, então a comparação é com o retrato de antes.
      drag: () =>
        ["pointermove", "pointerup", "pointercancel", "dragstart", "scroll", "selectionchange"].map(
          (type) => `${type}=${String(counts.get(`document:${type}`) ?? 0)}`,
        ),
      count: (key: string) => counts.get(key) ?? 0,
      headStyles: () => document.head.querySelectorAll("style").length,
    };
  };

  it("abrir → arrastar → fechar → desmontar: ouvintes de document/window voltam ao baseline", async () => {
    const tracker = trackDocumentWindowListeners();
    const stylesBefore = tracker.headStyles();
    const { dispose, host } = mountSortGrid();
    let beforeDrag: string[] = [];
    try {
      await tick();
      await openSortPopover(host);
      await clickButtonByText("Add"); // Name
      await clickButtonByText("Add"); // Agent
      // Cada linha registra um Draggable: o sensor do PointerSensor patcha o
      // window (touchmove) — o patch só sai quando dragEntity.destroy() roda.
      expect(tracker.liveListeners()).toContain("window:touchmove=1");

      mockRowRects(sortRowsInPopover());
      const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
      expect(handle, "alça do primeiro critério").toBeTruthy();
      beforeDrag = tracker.drag();
      pressHandle(handle);
      await dragFlush();
      await dragTo(60);
      releasePointer();
      await dragFlush();
      // Arrasto concluído: os ouvintes da operação saíram do document
      // (pointermove/up/cancel, dragstart, scroll, selectionchange).
      expect(tracker.drag(), "ouvintes do arrasto").toEqual(beforeDrag);
      expect(tracker.liveListeners()).not.toContain("document:selectionchange=1");

      // Fechar o popover desmonta as linhas: o onCleanup de cada linha
      // destrói o Draggable e libera o patch do window. Sem ele, o
      // touchmove ficaria em 1 (vazamento do mutante R-DESTROY-row).
      const panel = document.querySelector('[role="dialog"]') as HTMLElement;
      expect(panel, "painel do popover").toBeTruthy();
      panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await tick();
      await tick();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(tracker.count("window:touchmove"), "fechar devolve os ouvintes das linhas").toBe(0);
      expect(tracker.drag(), "ouvintes do arrasto").toEqual(beforeDrag);

      // O arrasto injetou <style> no head (StyleInjector); eles só saem no
      // manager.destroy() — a asserção final abaixo os cobra.
      expect(tracker.headStyles(), "o manager injetou estilos durante o arrasto").toBeGreaterThan(stylesBefore);
    } finally {
      dispose();
    }
    // Desmontar sem onCleanup(() => manager.destroy()) deixaria os estilos
    // no head (mutante R-DESTROY-manager).
    await tick();
    expect(tracker.count("window:touchmove"), "desmontar não deixa ouvintes das linhas").toBe(0);
    expect(tracker.drag(), "ouvintes do arrasto").toEqual(beforeDrag);
    expect(tracker.headStyles(), "desmontar remove os estilos do manager").toBe(stylesBefore);
  });

  it("desmontar o DataGrid com o popover aberto limpa entidades e manager", async () => {
    const tracker = trackDocumentWindowListeners();
    const stylesBefore = tracker.headStyles();
    const { dispose, host } = mountSortGrid();
    let beforeDrag: string[] = [];
    try {
      await tick();
      await openSortPopover(host);
      await clickButtonByText("Add"); // Name
      await clickButtonByText("Add"); // Agent
      mockRowRects(sortRowsInPopover());
      const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
      expect(handle, "alça do primeiro critério").toBeTruthy();
      beforeDrag = tracker.drag();
      pressHandle(handle);
      await dragFlush();
      await dragTo(60);
      releasePointer();
      await dragFlush();
      // Sem fechar o popover: as linhas (e seus Draggables) seguem vivas.
      expect(tracker.liveListeners()).toContain("window:touchmove=1");
      expect(tracker.headStyles(), "o manager injetou estilos durante o arrasto").toBeGreaterThan(stylesBefore);
    } finally {
      dispose();
    }
    // O desmontar destrói as linhas (onCleanup por linha) e o manager
    // (onCleanup do componente): nenhum ouvinte nem estilo sobrevive.
    await tick();
    expect(tracker.count("window:touchmove"), "desmontar não deixa ouvintes das linhas").toBe(0);
    expect(tracker.drag(), "ouvintes do arrasto").toEqual(beforeDrag);
    expect(tracker.headStyles(), "desmontar remove os estilos do manager").toBe(stylesBefore);
  });

  it("desmontar no meio do arrasto cancela a operação e remove os ouvintes do documento", async () => {
    const tracker = trackDocumentWindowListeners();
    const stylesBefore = tracker.headStyles();
    const { dispose, host } = mountSortGrid();
    let beforeDrag: string[] = [];
    try {
      await tick();
      await openSortPopover(host);
      await clickButtonByText("Add"); // Name
      await clickButtonByText("Add"); // Agent
      mockRowRects(sortRowsInPopover());
      const handle = document.querySelector('[data-sort-handle="name"]') as HTMLElement;
      expect(handle, "alça do primeiro critério").toBeTruthy();
      beforeDrag = tracker.drag();
      pressHandle(handle);
      await dragFlush();
      await dragTo(60);
      // Ramo: o ponteiro ainda está pressionado — a operação de arrasto está
      // ativa no momento do desmontar (sem pointerup de encerramento).
      expect(tracker.drag(), "o arrasto registrou ouvintes").not.toEqual(beforeDrag);
    } finally {
      dispose();
    }
    // manager.destroy() para a operação ativa: os ouvintes da operação saem
    // do document e os estilos injetados saem do head. Sem o onCleanup do
    // manager (mutante R-DESTROY-manager) pointermove/up/cancel e dragstart
    // ficariam presos no document para sempre.
    await tick();
    expect(tracker.count("window:touchmove"), "desmontar no meio do arrasto não deixa ouvintes das linhas").toBe(0);
    expect(tracker.drag(), "ouvintes do arrasto").toEqual(beforeDrag);
    expect(tracker.headStyles(), "desmontar remove os estilos do manager").toBe(stylesBefore);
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
