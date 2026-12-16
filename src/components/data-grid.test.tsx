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
