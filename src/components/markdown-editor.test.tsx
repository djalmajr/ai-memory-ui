import { EditorView } from "@codemirror/view";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MarkdownEditor } from "~/components/markdown-editor";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
// O jsdom não mede texto: cada caractere tem 1px, numa linha só.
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
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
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

const tab = (host: HTMLElement, label: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const format = (host: HTMLElement, label: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const visual = (host: HTMLElement) =>
  host.querySelector<HTMLElement>('[data-testid="markdown-editor"] [contenteditable]')!;
const statuses = (host: HTMLElement) => [...host.querySelectorAll('[role="status"]')];

function replaceRaw(host: HTMLElement, text: string): void {
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>('[data-testid="markdown-source"] .cm-content')!)!;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
}

const FITTING = "# Título\n\nTexto com [[a]] e [[b/c.md|rótulo]].\n";
const IMAGE = "# Foto\n\n![alt](imagem.png)\n";

describe("MarkdownEditor: página que cabe abre no Visual", () => {
  it("opens in Visual, without warning, editable, and onLoaded keeps [[links]]", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    expect(tab(mounted.host, "Visual").getAttribute("aria-selected")).toBe("true");
    expect(statuses(mounted.host)).toHaveLength(0);
    expect(visual(mounted.host).getAttribute("contenteditable")).toBe("true");
    expect(format(mounted.host, "Heading").disabled).toBe(false);
    expect(mounted.onLoaded.mock.calls[0]?.[0]).toContain("[[a]]");
    expect(mounted.onLoaded.mock.calls[0]?.[0]).not.toContain("\\[\\[");
  });

  it("editing in Visual keeps [[links]] in what the editor writes", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    format(mounted.host, "Heading").click();
    await tick();
    const visualWrites = mounted.onChange.mock.calls.filter(([, by]) => by === "visual");
    expect(visualWrites.length).toBeGreaterThan(0);
    expect(visualWrites.at(-1)?.[0]).toContain("[[a]]");
    expect(visualWrites.at(-1)?.[0]).not.toContain("\\[\\[");
  });
});

describe("MarkdownEditor: página que não cabe abre no Markdown", () => {
  it("opens in Markdown with the warning, read-only Visual, disabled format buttons", async () => {
    const mounted = mount(IMAGE);
    await ready(mounted);
    expect(tab(mounted.host, "Markdown").getAttribute("aria-selected")).toBe("true");
    expect(statuses(mounted.host)).toHaveLength(1);
    expect(statuses(mounted.host)[0].textContent).toContain("does not keep");
    expect(visual(mounted.host).getAttribute("contenteditable")).toBe("false");
    expect(format(mounted.host, "Heading").disabled).toBe(true);
    // Visual e Dividido continuam disponíveis, só para leitura.
    tab(mounted.host, "Visual").click();
    await tick();
    expect(tab(mounted.host, "Visual").getAttribute("aria-selected")).toBe("true");
    expect(statuses(mounted.host)).toHaveLength(1);
    const before = visual(mounted.host).innerHTML;
    format(mounted.host, "Heading").click();
    await tick();
    expect(visual(mounted.host).innerHTML).toBe(before);
    expect(visual(mounted.host).querySelector("h2")).toBeNull();
    tab(mounted.host, "Split").click();
    await tick();
    expect(statuses(mounted.host)).toHaveLength(1);
    expect(visual(mounted.host).getAttribute("contenteditable")).toBe("false");
  });

  it("entering Visual right after pasting an image in the source locks the visual panel", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    tab(mounted.host, "Markdown").click();
    await tick();
    replaceRaw(mounted.host, IMAGE);
    await tick();
    tab(mounted.host, "Visual").click();
    await tick();
    expect(statuses(mounted.host)).toHaveLength(1);
    expect(visual(mounted.host).getAttribute("contenteditable")).toBe("false");
    expect(format(mounted.host, "Heading").disabled).toBe(true);
    const before = visual(mounted.host).innerHTML;
    const writes = mounted.onChange.mock.calls.length;
    format(mounted.host, "Heading").click();
    await tick();
    expect(visual(mounted.host).innerHTML).toBe(before);
    expect(mounted.onChange.mock.calls).toHaveLength(writes);
  });

  it("removing the image in Markdown restores visual editing", async () => {
    const mounted = mount(IMAGE);
    await ready(mounted);
    expect(tab(mounted.host, "Markdown").getAttribute("aria-selected")).toBe("true");
    replaceRaw(mounted.host, "# List\n\n- one\n");
    await tick();
    tab(mounted.host, "Visual").click();
    await tick();
    expect(statuses(mounted.host)).toHaveLength(0);
    expect(visual(mounted.host).getAttribute("contenteditable")).toBe("true");
    expect(format(mounted.host, "Heading").disabled).toBe(false);
  });
});

describe("MarkdownEditor: no Dividido o encaixe recalcula após 300 ms", () => {
  it("locks the visual panel while the split calculation is pending, then follows the source", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    tab(mounted.host, "Split").click();
    await tick();
    expect(visual(mounted.host).getAttribute("contenteditable")).toBe("true");
    replaceRaw(mounted.host, IMAGE);
    await tick();
    expect(visual(mounted.host).getAttribute("contenteditable")).toBe("false");
    await new Promise((resolve) => setTimeout(resolve, 400));
    await tick();
    expect(statuses(mounted.host)).toHaveLength(1);
    expect(visual(mounted.host).getAttribute("contenteditable")).toBe("false");
    replaceRaw(mounted.host, FITTING);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await tick();
    expect(statuses(mounted.host)).toHaveLength(0);
    expect(visual(mounted.host).getAttribute("contenteditable")).toBe("true");
  });
});

describe("MarkdownEditor: o desfazer do Visual não apaga o que veio da fonte", () => {
  const undo = async (host: HTMLElement) => {
    visual(host).dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
    await tick();
  };
  const sourceText = (host: HTMLElement) =>
    EditorView.findFromDOM(host.querySelector<HTMLElement>('[data-testid="markdown-source"] .cm-content')!)!.state.doc.toString();
  const NEW = "# List\n\n- one\n\nTexto novo com [[a]].\n";

  it.each([
    ["the page had an image", IMAGE],
    ["the page always fitted", FITTING],
  ])("%s: undo in Visual keeps the text written in Markdown", async (_name, initial) => {
    const mounted = mount(initial);
    await ready(mounted);
    tab(mounted.host, "Markdown").click();
    await tick();
    replaceRaw(mounted.host, NEW);
    await tick();
    tab(mounted.host, "Visual").click();
    await tick();
    await undo(mounted.host);
    expect(sourceText(mounted.host)).toBe(NEW);
    expect(visual(mounted.host).textContent).toContain("Texto novo");
    // O que foi feito no Visual continua podendo ser desfeito.
    format(mounted.host, "Heading").click();
    await tick();
    expect(visual(mounted.host).querySelector("h2")).not.toBeNull();
    await undo(mounted.host);
    expect(visual(mounted.host).querySelector("h2")).toBeNull();
    expect(sourceText(mounted.host)).toContain("Texto novo com [[a]].");
  });

  it("a change made in Visual before the source changed is not brought back over it", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    format(mounted.host, "Heading").click();
    await tick();
    tab(mounted.host, "Markdown").click();
    await tick();
    replaceRaw(mounted.host, NEW);
    await tick();
    tab(mounted.host, "Visual").click();
    await tick();
    await undo(mounted.host);
    expect(sourceText(mounted.host)).toContain("Texto novo com [[a]].");
  });
});

describe("MarkdownEditor: cálculo pendente no Dividido", () => {
  it("disables the format buttons meanwhile, and leaving to Markdown cancels it", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    tab(mounted.host, "Split").click();
    await tick();
    expect(format(mounted.host, "Heading").disabled).toBe(false);
    replaceRaw(mounted.host, IMAGE);
    await tick();
    expect(format(mounted.host, "Heading").disabled).toBe(true);
    tab(mounted.host, "Markdown").click();
    await tick();
    await new Promise((resolve) => setTimeout(resolve, 400));
    await tick();
    expect(statuses(mounted.host), "nothing is calculated after leaving").toHaveLength(0);
    tab(mounted.host, "Visual").click();
    await tick();
    expect(statuses(mounted.host)).toHaveLength(1);
  });
});

describe("MarkdownEditor: tarefas", () => {
  const TASKS = "# Tarefas\n\n- [ ] comprar\n- [ ] pagar\n";

  it("abre no Visual editável e marcar a caixa grava - [x] num passo do desfazer", async () => {
    const mounted = mount(TASKS);
    await ready(mounted);
    expect(tab(mounted.host, "Visual").getAttribute("aria-selected")).toBe("true");
    expect(visual(mounted.host).getAttribute("contenteditable")).toBe("true");
    const boxes = [...visual(mounted.host).querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes).toHaveLength(2);
    expect(boxes[0].getAttribute("aria-label")).toContain("comprar");
    boxes[0].checked = true;
    boxes[0].dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    const writes = mounted.onChange.mock.calls.filter(([, by]) => by === "visual");
    expect(writes.at(-1)?.[0]).toContain("- [x] comprar");
    expect(writes.at(-1)?.[0]).toContain("- [ ] pagar");
    visual(mounted.host).dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }),
    );
    await tick();
    expect(visual(mounted.host).querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
  });

  it("o botão de tarefas cria uma lista de tarefas", async () => {
    const mounted = mount("# T\n\nTexto.\n");
    await ready(mounted);
    visual(mounted.host).focus();
    format(mounted.host, "Task list").click();
    await tick();
    expect(visual(mounted.host).querySelector('ul[data-type="taskList"]')).not.toBeNull();
    const writes = mounted.onChange.mock.calls.filter(([, by]) => by === "visual");
    expect(writes.at(-1)?.[0]).toContain("- [ ]");
  });

  it("com tabela na página, o botão de tarefas fica habilitado no Visual", async () => {
    // A recusa dentro da célula é do `toggleTaskListAtCursor`
    // (editor-tasks.test.ts); aqui só o botão no lugar certo.
    const mounted = mount("# T\n\n| A |\n|---|\n| 1 |\n");
    await ready(mounted);
    expect(format(mounted.host, "Task list").disabled).toBe(false);
  });

  it("visual travado: a caixa não marca e o botão fica desabilitado", async () => {
    const mounted = mount("# Foto\n\n![alt](imagem.png)\n\n- [ ] comprar\n");
    await ready(mounted);
    expect(tab(mounted.host, "Markdown").getAttribute("aria-selected")).toBe("true");
    expect(format(mounted.host, "Task list").disabled).toBe(true);
    tab(mounted.host, "Visual").click();
    await tick();
    const box = visual(mounted.host).querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    expect(box.checked).toBe(false);
  });
});

describe("MarkdownEditor: o parágrafo do fim da página", () => {
  it.each([
    ["a table", "# T\n\n| A |\n|---|\n| 1 |"],
    ["a list", "# T\n\n- one\n- two"],
    ["code", "```\ncode\n```"],
  ])("a page that ends in %s has it before the first click, and nothing counts as a change", async (_name, text) => {
    const mounted = mount(text);
    await ready(mounted);
    const last = visual(mounted.host).lastElementChild!;
    expect([last.tagName, last.textContent]).toEqual(["P", ""]);
    expect(mounted.onChange).not.toHaveBeenCalled();
    tab(mounted.host, "Markdown").click();
    await tick();
    const source = mounted.host.querySelector<HTMLElement>('[data-testid="markdown-source"] .cm-content')!;
    expect(EditorView.findFromDOM(source)!.state.doc.toString()).toBe(text);
  });
});
