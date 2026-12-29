import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import type { Editor } from "@tiptap/core";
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
// O jsdom não mede texto: cada caractere tem 1px, numa linha só.
Range.prototype.getClientRects ??= function (this: Range) {
  return [new DOMRect(this.startOffset, 0, this.endOffset - this.startOffset, 20)] as unknown as DOMRectList;
};
Element.prototype.scrollIntoView ??= function () {};
// O handler de mousedown do ProseMirror consulta o ponto: o jsdom não tem.
document.elementFromPoint ??= () => null;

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

const visual = (host: HTMLElement) =>
  host.querySelector<HTMLElement>('[data-testid="markdown-editor"] [contenteditable]')!;
const editorOf = (host: HTMLElement): Editor => (visual(host) as unknown as { editor: Editor }).editor;
const bar = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-testid="editor-selection-bar"]');
const barButton = (host: HTMLElement, label: string) =>
  bar(host)?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const tab = (host: HTMLElement, label: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

function mockRects(host: HTMLElement) {
  const wrap = visual(host).closest(".relative")!;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return this === wrap ? new DOMRect(0, 0, 600, 400) : new DOMRect(0, 0, 600, 20);
  });
}

function textPosition(editor: Editor, needle: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text) {
      const at = node.text.indexOf(needle);
      if (at >= 0) found = pos + at;
    }
    return true;
  });
  if (found < 0) throw new Error(`texto não encontrado: ${needle}`);
  return found;
}

function selectText(host: HTMLElement, needle: string): { from: number; to: number } {
  const editor = editorOf(host);
  const found = textPosition(editor, needle);
  const range = { from: found, to: found + needle.length };
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, range.from, range.to)));
  editor.view.focus();
  return range;
}

const lastVisualWrite = (onChange: ReturnType<typeof vi.fn>) =>
  onChange.mock.calls.filter(([, by]) => by === "visual").at(-1)?.[0] as string;

describe("editor-selection-bar: aparece e formata", () => {
  it("selecionar mostra a barra e o negrito liga e desliga sem perder a seleção", async () => {
    const mounted = mount("Os preços são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    const range = selectText(mounted.host, "preços");
    await tick();
    expect(bar(mounted.host)).not.toBeNull();
    expect(bar(mounted.host)!.getAttribute("role")).toBe("toolbar");
    const bold = barButton(mounted.host, "Bold")!;
    expect(bold.getAttribute("aria-pressed")).toBe("false");
    expect(bold.getAttribute("tabindex")).toBe("-1");
    bold.click();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Os **preços** são altos.");
    expect(bar(mounted.host)).not.toBeNull();
    expect(barButton(mounted.host, "Bold")!.getAttribute("aria-pressed")).toBe("true");
    expect([editorOf(mounted.host).state.selection.from, editorOf(mounted.host).state.selection.to]).toEqual([range.from, range.to]);
    barButton(mounted.host, "Bold")!.click();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Os preços são altos.");
    expect(barButton(mounted.host, "Bold")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("itálico, riscado e código ligam pela barra", async () => {
    const mounted = mount("Os preços são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    selectText(mounted.host, "preços");
    await tick();
    barButton(mounted.host, "Italic")!.click();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Os *preços* são altos.");
    barButton(mounted.host, "Italic")!.click();
    await tick();
    barButton(mounted.host, "Strikethrough")!.click();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Os ~~preços~~ são altos.");
    barButton(mounted.host, "Strikethrough")!.click();
    await tick();
    barButton(mounted.host, "Code")!.click();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Os `preços` são altos.");
  });

  it("durante o arraste não mostra e ao soltar mostra", async () => {
    const mounted = mount("Os preços são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    selectText(mounted.host, "preços");
    await tick();
    expect(bar(mounted.host)).not.toBeNull();
    visual(mounted.host).dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    await tick();
    expect(bar(mounted.host)).toBeNull();
    window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    await tick();
    expect(bar(mounted.host)).not.toBeNull();
  });

  it("cursor vazio não mostra a barra", async () => {
    const mounted = mount("Os preços são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    await tick();
    expect(bar(mounted.host)).toBeNull();
  });
});

describe("editor-selection-bar: link", () => {
  it("cria o link completando https:// e Enter aplica", async () => {
    const mounted = mount("Os preços são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    selectText(mounted.host, "preços");
    await tick();
    barButton(mounted.host, "Link")!.click();
    await tick();
    const input = bar(mounted.host)!.querySelector<HTMLInputElement>('input[aria-label="Address"]')!;
    input.focus();
    input.value = "exemplo.com";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    await tick();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Os [preços](https://exemplo.com) são altos.");
    expect(bar(mounted.host)).not.toBeNull();
    expect(barButton(mounted.host, "Link")!.getAttribute("aria-pressed")).toBe("true");
  });

  it("link existente vem preenchido e a troca é inteira", async () => {
    const mounted = mount("Os [preços](https://antigo.test) são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    selectText(mounted.host, "pre");
    await tick();
    barButton(mounted.host, "Link")!.click();
    await tick();
    const input = bar(mounted.host)!.querySelector<HTMLInputElement>('input[aria-label="Address"]')!;
    expect(input.value).toBe("https://antigo.test");
    expect(bar(mounted.host)!.querySelector<HTMLButtonElement>('button[aria-label="Remove"]')).not.toBeNull();
    input.value = "novo.test";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    await tick();
    bar(mounted.host)!.querySelector<HTMLButtonElement>('button[aria-label="Apply"]')!.click();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Os [preços](https://novo.test) são altos.");
  });

  it("Aplicar e Remover são alcançados pelo Tab a partir do campo", async () => {
    const mounted = mount("Os [preços](https://antigo.test) são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    selectText(mounted.host, "preços");
    await tick();
    barButton(mounted.host, "Link")!.click();
    await tick();
    for (const name of ["Apply", "Remove"]) {
      expect(bar(mounted.host)!.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!.tabIndex, name).toBe(0);
    }
  });

  it("sair do editor tira todos os ouvintes que a barra pôs na janela", async () => {
    const live = new Set<unknown>();
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    vi.spyOn(window, "addEventListener").mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (type === "mouseup") live.add(listener);
      add(type, listener, options);
    });
    vi.spyOn(window, "removeEventListener").mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
      if (type === "mouseup") live.delete(listener);
      remove(type, listener, options);
    });
    const mounted = mount("Texto.\n");
    await ready(mounted);
    expect(live.size).toBeGreaterThan(0);
    disposers.pop()!();
    expect(live.size).toBe(0);
  });

  it("Remover tira o link e mantém o texto", async () => {
    const mounted = mount("Os [preços](https://exemplo.test) são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    selectText(mounted.host, "preços");
    await tick();
    barButton(mounted.host, "Link")!.click();
    await tick();
    bar(mounted.host)!.querySelector<HTMLButtonElement>('button[aria-label="Remove"]')!.click();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Os preços são altos.");
    expect(barButton(mounted.host, "Link")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("recusa javascript: com aviso e sem mudar o texto", async () => {
    const mounted = mount("Os preços são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    selectText(mounted.host, "preços");
    await tick();
    barButton(mounted.host, "Link")!.click();
    await tick();
    const input = bar(mounted.host)!.querySelector<HTMLInputElement>('input[aria-label="Address"]')!;
    const writes = mounted.onChange.mock.calls.length;
    input.value = "javascript:alert(1)";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    await tick();
    bar(mounted.host)!.querySelector<HTMLButtonElement>('button[aria-label="Apply"]')!.click();
    await tick();
    expect(mounted.onChange.mock.calls).toHaveLength(writes);
    expect(bar(mounted.host)!.querySelector('[role="alert"]')?.textContent).toContain("not a link the reader shows");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(bar(mounted.host)!.querySelector<HTMLInputElement>('input[aria-label="Address"]')).not.toBeNull();
  });

  it("Esc no campo volta para a barra sem mudar o texto", async () => {
    const mounted = mount("Os preços são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    selectText(mounted.host, "preços");
    await tick();
    barButton(mounted.host, "Link")!.click();
    await tick();
    const input = bar(mounted.host)!.querySelector<HTMLInputElement>('input[aria-label="Address"]')!;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await tick();
    expect(bar(mounted.host)!.querySelector<HTMLInputElement>('input[aria-label="Address"]')).toBeNull();
    expect(barButton(mounted.host, "Link")).not.toBeNull();
    expect(mounted.onChange).not.toHaveBeenCalled();
  });
});

describe("editor-selection-bar: quando não aparece", () => {
  it("bloco de código e visual travado não mostram", async () => {
    const code = mount("```\ncode\n```\n");
    await ready(code);
    mockRects(code.host);
    const codeEditor = editorOf(code.host);
    const at = textPosition(codeEditor, "code");
    codeEditor.view.dispatch(codeEditor.state.tr.setSelection(TextSelection.create(codeEditor.state.doc, at, at + 4)));
    codeEditor.view.focus();
    await tick();
    expect(bar(code.host)).toBeNull();

    const locked = mount("# Foto\n\n![alt](imagem.png)\n");
    await ready(locked);
    mockRects(locked.host);
    tab(locked.host, "Visual").click();
    await tick();
    // Sem despachar seleção num editor só-leitura: a barra depende do gate
    // `visualEditable`, que já esconde tudo.
    expect(bar(locked.host)).toBeNull();
  });

  it("na aba Markdown não mostra", async () => {
    const mounted = mount("Os preços são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    selectText(mounted.host, "preços");
    await tick();
    expect(bar(mounted.host)).not.toBeNull();
    tab(mounted.host, "Markdown").click();
    await tick();
    expect(bar(mounted.host)).toBeNull();
  });
});

describe("editor-selection-bar: teclado", () => {
  it("Alt+F10 foca a barra, setas andam e Esc devolve o foco com a mesma seleção", async () => {
    const mounted = mount("Os preços são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    const range = selectText(mounted.host, "preços");
    await tick();
    visual(mounted.host).dispatchEvent(new KeyboardEvent("keydown", { key: "F10", altKey: true, bubbles: true, cancelable: true }));
    await tick();
    expect(document.activeElement).toBe(barButton(mounted.host, "Bold"));
    bar(mounted.host)!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    await tick();
    expect(document.activeElement).toBe(barButton(mounted.host, "Italic"));
    bar(mounted.host)!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
    await tick();
    expect(document.activeElement).toBe(barButton(mounted.host, "Bold"));
    bar(mounted.host)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await tick();
    expect(document.activeElement).toBe(visual(mounted.host));
    expect([editorOf(mounted.host).state.selection.from, editorOf(mounted.host).state.selection.to]).toEqual([range.from, range.to]);
  });
});

describe("editor-selection-bar: sublinhado desligado", () => {
  it("Cmd+U não muda o texto", async () => {
    const mounted = mount("Os preços são altos.\n");
    await ready(mounted);
    selectText(mounted.host, "preços");
    await tick();
    const before = visual(mounted.host).innerHTML;
    visual(mounted.host).dispatchEvent(new KeyboardEvent("keydown", { key: "u", ctrlKey: true, bubbles: true, cancelable: true }));
    await tick();
    expect(visual(mounted.host).innerHTML).toBe(before);
    expect(visual(mounted.host).querySelector("u")).toBeNull();
    expect(mounted.onChange).not.toHaveBeenCalled();
  });
});
