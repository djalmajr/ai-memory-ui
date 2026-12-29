import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import type { Editor } from "@tiptap/core";
import { EditorView } from "@codemirror/view";
import { TextSelection } from "@tiptap/pm/state";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MarkdownEditor } from "~/components/markdown-editor";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Range.prototype.getClientRects ??= function (this: Range) {
  return [new DOMRect(this.startOffset, 0, this.endOffset - this.startOffset, 20)] as unknown as DOMRectList;
};
Element.prototype.scrollIntoView ??= function () {};

const tick = async () => {
  flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
};

const disposers: Array<() => void> = [];

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function mount(initial: string) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const onChange = vi.fn();
  const onLoaded = vi.fn();
  const dispose = render(
    () => (
      <QueryClientProvider client={new QueryClient()}>
        <MarkdownEditor
          initial={initial}
          onChange={onChange}
          onLoaded={onLoaded}
          pagePath="notes/page.md"
          project="beta"
          workspace="default"
        />
      </QueryClientProvider>
    ),
    host,
  );
  disposers.push(dispose);
  return { host, onChange, onLoaded };
}

async function ready({ host, onLoaded }: ReturnType<typeof mount>): Promise<void> {
  await vi.waitFor(
    () => {
      flush();
      expect(host.querySelector('[data-testid="markdown-editor"] [contenteditable]')).not.toBeNull();
      expect(onLoaded).toHaveBeenCalled();
    },
    { timeout: 5000 },
  );
  await tick();
}

const visual = (host: HTMLElement) =>
  host.querySelector<HTMLElement>('[data-testid="markdown-editor"] [contenteditable]')!;
const button = (host: HTMLElement, label: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const hasButton = (host: HTMLElement, label: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) !== null;
const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')];
const menuItem = (label: string) =>
  menuItems().find((item) => item.textContent?.trim() === label) as HTMLElement | undefined;

function editorOf(host: HTMLElement): Editor {
  return (visual(host) as unknown as { editor: Editor }).editor;
}

function placeInCell(editor: Editor, index: number) {
  const positions: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "tableCell" || node.type.name === "tableHeader") positions.push(pos);
    return true;
  });
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(positions[index]! + 1), 1)),
  );
}

const FITTING = "# Título\n\nTexto.\n";
const IMAGE = "# Foto\n\n![alt](imagem.png)\n";

describe("editor-table-controls: botão Tabela", () => {
  it("fora de tabela, insere 3x3 com cabeçalho e põe o cursor na primeira célula", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    button(mounted.host, "Table").click();
    await tick();
    const table = visual(mounted.host).querySelector("table");
    expect(table).not.toBeNull();
    expect(table!.querySelectorAll("tr")).toHaveLength(3);
    expect(table!.querySelectorAll("th")).toHaveLength(3);
    expect(editorOf(mounted.host).state.selection.$from.parent.type.name).toBe("paragraph");
    const writes = mounted.onChange.mock.calls.filter(([, by]) => by === "visual");
    expect(writes.at(-1)?.[0]).toContain("|");
  });

  it("dentro de tabela, o mesmo botão abre o menu e a ação insere linha", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    button(mounted.host, "Table").click();
    await tick();
    button(mounted.host, "Table").click();
    await vi.waitFor(() => expect(menuItem("Insert row below")).toBeDefined());
    menuItem("Insert row below")!.click();
    await tick();
    expect(visual(mounted.host).querySelectorAll("table tr")).toHaveLength(4);
  });

  it("no cabeçalho, o menu não oferece inserir linha acima", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    button(mounted.host, "Table").click();
    await tick();
    button(mounted.host, "Table").click();
    await vi.waitFor(() => expect(menuItem("Insert row below")).toBeDefined());
    expect(menuItem("Insert row above")).toBeUndefined();
  });

  it("Tab na última célula cria uma linha, via teclado", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    button(mounted.host, "Table").click();
    await tick();
    placeInCell(editorOf(mounted.host), 8);
    visual(mounted.host).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
    );
    await tick();
    expect(visual(mounted.host).querySelectorAll("table tr")).toHaveLength(4);
  });

  it("Enter na última linha cria uma linha, via teclado", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    button(mounted.host, "Table").click();
    await tick();
    placeInCell(editorOf(mounted.host), 6);
    visual(mounted.host).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    await tick();
    expect(visual(mounted.host).querySelectorAll("table tr")).toHaveLength(4);
  });
});

describe("editor-table-controls: alças", () => {
  it("só aparecem com o cursor na tabela e o visual editável", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    expect(hasButton(mounted.host, "Column")).toBe(false);
    button(mounted.host, "Table").click();
    await tick();
    await vi.waitFor(() => expect(button(mounted.host, "Column")).toBeDefined());
    expect(hasButton(mounted.host, "Row")).toBe(true);
    expect(hasButton(mounted.host, "Add column")).toBe(true);
    expect(hasButton(mounted.host, "Add row")).toBe(true);
    expect(button(mounted.host, "Add column").getAttribute("tabindex")).toBe("-1");
  });

  it("nenhuma alça entra na ordem do Tab", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    button(mounted.host, "Table").click();
    await tick();
    for (const label of ["Column", "Row", "Add column", "Add row"]) {
      expect(button(mounted.host, label).getAttribute("tabindex"), label).toBe("-1");
    }
    expect(button(mounted.host, "Table").getAttribute("tabindex")).not.toBe("-1");
  });

  it("acompanham a célula do cursor, também com ele dentro do texto", async () => {
    const mounted = mount("| A | B |\n|---|---|\n| um | dois |\n");
    await ready(mounted);
    const cells = [...visual(mounted.host).querySelectorAll("th, td")];
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const index = cells.indexOf(this);
      if (index >= 0) return new DOMRect(100 + (index % 2) * 200, 50 + Math.floor(index / 2) * 40, 200, 40);
      return this.closest("table") || this.matches(".tableWrapper") ? new DOMRect(100, 50, 400, 80) : new DOMRect(0, 0, 600, 400);
    });
    const at = (label: string) => {
      const { left, top } = button(mounted.host, label).closest<HTMLElement>("[style]")!.style;
      return [left, top];
    };
    placeInCell(editorOf(mounted.host), 0);
    await tick();
    expect([at("Column"), at("Row")]).toEqual([["188px", "38px"], ["88px", "58px"]]);
    placeInCell(editorOf(mounted.host), 3);
    await tick();
    expect([at("Column"), at("Row")]).toEqual([["388px", "38px"], ["88px", "98px"]]);
  });

  it("o + da borda direita acrescenta uma coluna no fim", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    button(mounted.host, "Table").click();
    await tick();
    await vi.waitFor(() => expect(button(mounted.host, "Add column")).toBeDefined());
    button(mounted.host, "Add column").click();
    await tick();
    expect(visual(mounted.host).querySelectorAll("table th")).toHaveLength(4);
  });

  it("com o cursor na tabela, somem enquanto o visual está travado e voltam depois", async () => {
    const TABLE = "| A | B |\n|---|---|\n| 1 | 2 |\n";
    const mounted = mount(TABLE);
    await ready(mounted);
    button(mounted.host, "Split").click();
    await tick();
    const handles = () => ["Column", "Row", "Add column", "Add row"].map((label) => hasButton(mounted.host, label));
    const write = async (text: string) => {
      const cm = EditorView.findFromDOM(
        mounted.host.querySelector<HTMLElement>('[data-testid="markdown-source"] .cm-content')!,
      )!;
      cm.dispatch({ changes: { from: 0, insert: text, to: cm.state.doc.length } });
      await tick();
      placeInCell(editorOf(mounted.host), 0);
      await tick();
    };
    const settled = async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
      await tick();
    };
    placeInCell(editorOf(mounted.host), 0);
    await tick();
    expect(handles()).toEqual([true, true, true, true]);
    await write(`${TABLE}\n![alt](imagem.png)\n`);
    expect(handles(), "cálculo pendente").toEqual([false, false, false, false]);
    await settled();
    expect(handles(), "não cabe").toEqual([false, false, false, false]);
    await write(TABLE);
    await settled();
    expect(handles(), "cabe de novo").toEqual([true, true, true, true]);
  });

  it("as alças somem na aba Markdown e no visual travado", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    button(mounted.host, "Table").click();
    await tick();
    await vi.waitFor(() => expect(button(mounted.host, "Column")).toBeDefined());
    button(mounted.host, "Markdown").click();
    await tick();
    expect(hasButton(mounted.host, "Column")).toBe(false);
    expect(button(mounted.host, "Table").disabled).toBe(true);

    const locked = mount(IMAGE);
    await ready(locked);
    expect(hasButton(locked.host, "Column")).toBe(false);
    expect(button(locked.host, "Table").disabled).toBe(true);
  });
});
