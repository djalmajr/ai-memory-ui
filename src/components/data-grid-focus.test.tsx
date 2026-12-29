import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render as solidRender } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DataGrid, type GridColumn } from "~/components/data-grid";
import { useQuery } from "~/lib/query";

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

type Row = { id: string; name: string };

const a: Row = { id: "a", name: "alpha" };
const b: Row = { id: "b", name: "beta" };
const c: Row = { id: "c", name: "gamma" };
const fresh: Row = { id: "fresh", name: "fresh" };

const columns: GridColumn<Row>[] = [
  {
    id: "name",
    label: "Name",
    search: (row) => row.name,
    sortValue: (row) => row.name,
    cell: (row) => row.name,
  },
  {
    id: "action",
    label: "Action",
    hideable: false,
    headerHidden: true,
    cell: (row) => (
      <button type="button" data-row-action={row.id}>
        Open {row.id}
      </button>
    ),
  },
];

function mountGrid(initial: Row[]) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const [items, setItems] = createSignal<Row[]>(initial);
  const opened: Row[] = [];
  render(
    () => (
      <DataGrid<Row>
        columns={columns}
        empty="EMPTY"
        items={items()}
        onRow={(row) => {
          opened.push(row);
        }}
      />
    ),
    host,
  );
  return {
    host,
    opened,
    setItems,
    rowByName: (name: string) =>
      [...host.querySelectorAll<HTMLElement>("tbody tr")].find((tr) => tr.textContent?.includes(name)),
    actionById: (id: string) => host.querySelector<HTMLElement>(`[data-row-action="${id}"]`),
  };
}

describe("DataGrid: foco acompanha a linha", () => {
  it("linha nova no topo não muda a linha focada", async () => {
    const grid = mountGrid([a, b, c]);
    await tick();
    const focused = grid.rowByName("beta")!;
    focused.focus();
    expect(document.activeElement).toBe(focused);
    grid.setItems([fresh, a, b, c]);
    await tick();
    expect(document.activeElement, "focus stays on the same row element").toBe(focused);
    expect(focused.textContent).toContain("beta");
  });

  it("linha focada sobe e desce sem perder o foco", async () => {
    const grid = mountGrid([a, b, c]);
    await tick();
    const focused = grid.rowByName("beta")!;
    focused.focus();
    grid.setItems([c, b, a]);
    await tick();
    expect(document.activeElement).toBe(focused);
    grid.setItems([b, a, c]);
    await tick();
    expect(document.activeElement).toBe(focused);
  });

  it("foco num botão dentro da linha volta ao mesmo botão", async () => {
    const grid = mountGrid([a, b, c]);
    await tick();
    const action = grid.actionById("b")!;
    action.focus();
    expect(document.activeElement).toBe(action);
    grid.setItems([fresh, a, b, c]);
    await tick();
    expect(document.activeElement, "focus returns to the same control").toBe(action);
  });

  it("linha focada removida não devolve o foco", async () => {
    const grid = mountGrid([a, b, c]);
    await tick();
    const focused = grid.rowByName("beta")!;
    focused.focus();
    grid.setItems([a, c]);
    await tick();
    expect(document.activeElement).not.toBe(focused);
    expect(focused.isConnected).toBe(false);
  });

  it("foco levado para fora no mesmo momento não é devolvido à linha", async () => {
    const grid = mountGrid([a, b, c]);
    await tick();
    const outside = document.createElement("button");
    outside.textContent = "outside";
    document.body.appendChild(outside);
    const focused = grid.rowByName("beta")!;
    focused.focus();
    grid.setItems([fresh, a, b, c]);
    outside.focus();
    await tick();
    expect(document.activeElement).toBe(outside);
  });

  it("ordenação pelo cabeçalho mantém o foco na linha", async () => {
    const grid = mountGrid([c, a, b]);
    await tick();
    const focused = grid.rowByName("beta")!;
    focused.focus();
    const headerButton = [...grid.host.querySelectorAll<HTMLButtonElement>("thead button")].find(
      (button) => button.textContent?.includes("Name"),
    )!;
    headerButton.click();
    await tick();
    expect(document.activeElement, "focus stays on the row after sorting").toBe(focused);
  });
});

describe("DataGrid: duas tabelas na mesma tela", () => {
  it("quem foi para a outra tabela e saiu não volta para a primeira", async () => {
    const first = mountGrid([a, b, c]);
    const second = mountGrid([a, b, c]);
    await tick();
    first.rowByName("beta")!.focus();
    const other = second.rowByName("beta")!;
    other.focus();
    expect(document.activeElement).toBe(other);
    other.blur();
    expect(document.activeElement).toBe(document.body);
    first.setItems([fresh, a, b, c]);
    await tick();
    expect(document.activeElement, "the first table does not take the focus back").toBe(document.body);
  });
});

describe("DataGrid: foco com a consulta real", () => {
  // Critério 2: sem sinais — a consulta de sessões refaz com uma nova no
  // topo e o foco (e o Enter) continuam na mesma sessão.
  it("sessões: nova no topo mantém o foco e o Enter na mesma sessão", async () => {
    const client = new QueryClient();
    let sessions = [
      { session_id: "s1" },
      { session_id: "s2" },
      { session_id: "s3" },
    ];
    const opened: string[] = [];
    const host = document.createElement("div");
    document.body.appendChild(host);
    function Screen() {
      const query = useQuery(() => ({
        queryKey: ["focus-sessions"],
        queryFn: async () => ({ sessions }),
        reconcile: "session_id",
      }));
      return (
        <DataGrid
          columns={[
            {
              id: "id",
              label: "Session",
              cell: (row: { session_id: string }) => row.session_id,
            },
          ]}
          empty="EMPTY"
          items={query.data?.sessions ?? []}
          onRow={(row) => {
            opened.push(row.session_id);
          }}
        />
      );
    }
    render(
      () => (
        <QueryClientProvider client={client}>
          <Screen />
        </QueryClientProvider>
      ),
      host,
    );
    await tick();
    const focused = [...host.querySelectorAll<HTMLElement>("tbody tr")].find((tr) =>
      tr.textContent?.includes("s2"),
    )!;
    focused.focus();
    expect(document.activeElement).toBe(focused);
    sessions = [{ session_id: "s0" }, { session_id: "s1" }, { session_id: "s2" }, { session_id: "s3" }];
    await client.invalidateQueries({ queryKey: ["focus-sessions"] });
    await tick();
    expect(document.activeElement, "focus stays on the same session row").toBe(focused);
    focused.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await tick();
    expect(opened).toEqual(["s2"]);
  });

  // Critério 3: "Requer atenção" — a linha focada muda de posição e
  // continua focada, com a chave composta workspace/project.
  it("atenção: troca de posição mantém o foco na mesma linha", async () => {
    type AttentionRow = { kind: "pending"; pending: number; project: string; workspace: string };
    const client = new QueryClient();
    let rows: AttentionRow[] = [
      { kind: "pending", pending: 1, project: "alpha", workspace: "ws-a" },
      { kind: "pending", pending: 5, project: "beta", workspace: "ws-b" },
    ];
    const host = document.createElement("div");
    document.body.appendChild(host);
    function Screen() {
      const query = useQuery<AttentionRow[]>(() => ({
        queryKey: ["focus-attention"],
        queryFn: async () => rows,
        reconcile: (row: AttentionRow) => JSON.stringify([row.workspace, row.project]),
      }));
      return (
        <DataGrid
          columns={[
            {
              id: "scope",
              label: "Scope",
              cell: (row: AttentionRow) => `${row.workspace}/${row.project}`,
            },
          ]}
          empty="EMPTY"
          items={query.data ?? []}
          onRow={() => {}}
        />
      );
    }
    render(
      () => (
        <QueryClientProvider client={client}>
          <Screen />
        </QueryClientProvider>
      ),
      host,
    );
    await tick();
    const focused = [...host.querySelectorAll<HTMLElement>("tbody tr")].find((tr) =>
      tr.textContent?.includes("ws-b/beta"),
    )!;
    focused.focus();
    expect(document.activeElement).toBe(focused);
    rows = [
      { kind: "pending", pending: 5, project: "beta", workspace: "ws-b" },
      { kind: "pending", pending: 1, project: "alpha", workspace: "ws-a" },
    ];
    await client.invalidateQueries({ queryKey: ["focus-attention"] });
    await tick();
    expect(document.activeElement, "focus stays on the same attention row").toBe(focused);
    expect(focused.textContent).toContain("ws-b/beta");
  });
});
