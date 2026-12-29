import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import type { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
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
const tab = (host: HTMLElement, label: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const handle = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-testid="editor-block-handle"]');
const announcer = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-testid="editor-block-announcer"]');
const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')] as HTMLElement[];
const menuItem = (label: string) => menuItems().find((item) => item.textContent?.trim() === label);

function mockRects(host: HTMLElement) {
  const wrap = visual(host).closest(".relative")!;
  const ed = visual(host);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this === wrap) return new DOMRect(0, 0, 600, 400);
    const index = [...ed.childNodes].indexOf(this as never);
    if (index >= 0) return new DOMRect(40, 10 + index * 30, 560, 20);
    return new DOMRect(0, 0, 600, 20);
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

function focusText(host: HTMLElement, needle: string): void {
  const editor = editorOf(host);
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, textPosition(editor, needle))));
  editor.view.focus();
}

const lastVisualWrite = (onChange: ReturnType<typeof vi.fn>) =>
  onChange.mock.calls.filter(([, by]) => by === "visual").at(-1)?.[0] as string;

function stubDropPos(host: HTMLElement, pos: number): void {
  vi.spyOn(editorOf(host).view, "posAtCoords").mockReturnValue({
    bottom: 20,
    inside: -1,
    left: 0,
    offset: 0,
    pos,
    top: 0,
  } as never);
}

function dragEvent(type: string, dataTransfer?: Record<string, unknown>, clientY = 0): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { clientY });
  if (dataTransfer) Object.assign(event, { dataTransfer });
  return event;
}

describe("editor-block-handle: aparece e some", () => {
  it("aparece para o bloco do cursor com o editor focado, à esquerda e sem cobrir o texto", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    document.body.insertAdjacentHTML("beforeend", "<style>p { line-height: 20px }</style>");
    expect(handle(mounted.host)).toBeNull();
    focusText(mounted.host, "Meio");
    await tick();
    const el = handle(mounted.host);
    expect(el).not.toBeNull();
    expect(el!.getAttribute("data-block-index")).toBe("1");
    expect(el!.getAttribute("aria-label")).toBe("Move block");
    expect(el!.parentElement!.style.left).toBe("12px");
    // Bloco em 40, linha de 20: o botão de 24 fica no meio dela.
    expect(el!.parentElement!.style.top).toBe("38px");
  });

  it("segue o ponteiro: mousemove mostra o bloco sob ele e sair esconde", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    stubDropPos(mounted.host, 1);
    const wrap = visual(mounted.host).closest(".relative")!;
    wrap.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 50, clientY: 15 }));
    await tick();
    expect(handle(mounted.host)?.getAttribute("data-block-index")).toBe("0");
    wrap.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true }));
    await tick();
    expect(handle(mounted.host)).toBeNull();
  });

  it("digitar esconde a alça e o ponteiro traz de volta", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Meio");
    await tick();
    expect(handle(mounted.host)).not.toBeNull();
    visual(mounted.host).dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true }));
    await tick();
    expect(handle(mounted.host)).toBeNull();
    stubDropPos(mounted.host, 1);
    const wrap = visual(mounted.host).closest(".relative")!;
    wrap.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 50, clientY: 15 }));
    await tick();
    expect(handle(mounted.host)).not.toBeNull();
  });
});

describe("editor-block-handle: menu", () => {
  it("as três ações existem; no primeiro bloco subir fica desabilitado e descer move e anuncia", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Antes");
    await tick();
    handle(mounted.host)!.click();
    await vi.waitFor(() => expect(menuItem("Move block up")).toBeDefined());
    expect(menuItem("Move block up")!.getAttribute("data-disabled")).not.toBeNull();
    expect(menuItem("Move block down")!.getAttribute("data-disabled")).toBeNull();
    expect(menuItem("Delete block")).toBeDefined();
    menuItem("Move block down")!.click();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Meio\n\nAntes\n\nDepois");
    expect(announcer(mounted.host)!.textContent).toBe("Block moved to position 2 of 3.");
    expect(document.activeElement).toBe(visual(mounted.host));
    expect(menuItems()).toHaveLength(0);
  });

  it("no último bloco descer fica desabilitado e excluir remove o bloco", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Depois");
    await tick();
    handle(mounted.host)!.click();
    await vi.waitFor(() => expect(menuItem("Delete block")).toBeDefined());
    expect(menuItem("Move block down")!.getAttribute("data-disabled")).not.toBeNull();
    expect(menuItem("Move block up")!.getAttribute("data-disabled")).toBeNull();
    menuItem("Delete block")!.click();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Antes\n\nMeio");
    expect(document.activeElement).toBe(visual(mounted.host));
  });

  it("Esc no menu fecha e devolve o foco ao texto", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Meio");
    await tick();
    handle(mounted.host)!.click();
    await vi.waitFor(() => expect(menuItem("Move block up")).toBeDefined());
    menuItem("Move block up")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await tick();
    expect(menuItems()).toHaveLength(0);
    expect(document.activeElement).toBe(visual(mounted.host));
  });

  it("menu aberto não segue o ponteiro: mousemove, mouseleave e ação agem no bloco aberto", async () => {
    const mounted = mount("Antes\n\nSegundo texto\n\nTerceiro texto");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Segundo texto");
    await tick();
    // Só o clique: o pin vem da abertura do menu, não do pointerdown.
    handle(mounted.host)!.click();
    await vi.waitFor(() => expect(menuItem("Move block up")).toBeDefined());
    // O ponteiro anda sobre o terceiro bloco, com o menu aberto.
    stubDropPos(mounted.host, textPosition(editorOf(mounted.host), "Terceiro texto"));
    const wrap = visual(mounted.host).closest(".relative")!;
    wrap.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 50, clientY: 75 }));
    await tick();
    expect(handle(mounted.host)?.getAttribute("data-block-index")).toBe("1");
    menuItem("Move block up")!.click();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Segundo texto\n\nAntes\n\nTerceiro texto");
  });

  it("um desfazer depois do menu devolve o bloco", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Meio");
    await tick();
    handle(mounted.host)!.click();
    await vi.waitFor(() => expect(menuItem("Move block up")).toBeDefined());
    menuItem("Move block up")!.click();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Meio\n\nAntes\n\nDepois");
    editorOf(mounted.host).commands.undo();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Antes\n\nMeio\n\nDepois");
  });
});

describe("editor-block-handle: arrastar pelo caminho real do ProseMirror", () => {
  it("dragstart na alça e drop abaixo do meio move o bloco para depois dele, num passo", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Antes");
    await tick();
    handle(mounted.host)!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    handle(mounted.host)!.dispatchEvent(dragEvent("dragstart", { effectAllowed: "", setData: () => {} }));
    await tick();
    expect(editorOf(mounted.host).view.dragging).not.toBeNull();
    // Blocos medidos em 10/40/70 com altura 20: y=85 está abaixo do meio de "Depois".
    stubDropPos(mounted.host, 1);
    visual(mounted.host).dispatchEvent(dragEvent("drop", { getData: () => "" }, 85));
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Meio\n\nDepois\n\nAntes");
    expect(editorOf(mounted.host).view.dragging).toBeNull();
    editorOf(mounted.host).commands.undo();
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Antes\n\nMeio\n\nDepois");
  });

  it("soltar abaixo do meio da tabela cai depois da tabela, nunca dentro", async () => {
    const mounted = mount("Antes\n\n| A |\n|---|\n| 1 |\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Antes");
    await tick();
    handle(mounted.host)!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    handle(mounted.host)!.dispatchEvent(dragEvent("dragstart", { effectAllowed: "", setData: () => {} }));
    // Tabela em top 40, altura 20: y=55 está abaixo do meio dela.
    stubDropPos(mounted.host, 1);
    visual(mounted.host).dispatchEvent(dragEvent("drop", { getData: () => "" }, 55));
    await tick();
    expect(editorOf(mounted.host).state.doc.child(0).type.name).toBe("table");
    expect(editorOf(mounted.host).state.doc.child(1).textContent).toBe("Antes");
  });

  it("soltar acima do meio do próprio bloco não muda o Markdown", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Meio");
    await tick();
    const writes = mounted.onChange.mock.calls.length;
    handle(mounted.host)!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    handle(mounted.host)!.dispatchEvent(dragEvent("dragstart", { effectAllowed: "", setData: () => {} }));
    // "Meio" em top 40, altura 20: y=45 está acima do meio.
    stubDropPos(mounted.host, 1);
    visual(mounted.host).dispatchEvent(dragEvent("drop", { getData: () => "" }, 45));
    await tick();
    expect(mounted.onChange.mock.calls).toHaveLength(writes);
  });

  it("pointerdown prende o bloco: mousemove sobre outro bloco não troca o alvo do arrasto", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Antes");
    await tick();
    handle(mounted.host)!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    // O ponteiro anda sobre "Depois" antes do dragstart.
    stubDropPos(mounted.host, textPosition(editorOf(mounted.host), "Depois"));
    const wrap = visual(mounted.host).closest(".relative")!;
    wrap.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 50, clientY: 75 }));
    await tick();
    expect(handle(mounted.host)?.getAttribute("data-block-index")).toBe("0");
    handle(mounted.host)!.dispatchEvent(dragEvent("dragstart", { effectAllowed: "", setData: () => {} }));
    // Solta abaixo do meio de "Meio" (top 40, altura 20): "Antes" vai depois de "Meio".
    stubDropPos(mounted.host, 1);
    visual(mounted.host).dispatchEvent(dragEvent("drop", { getData: () => "" }, 55));
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Meio\n\nAntes\n\nDepois");
  });

  it("a linha de drop aparece durante o arrasto e some ao soltar", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Antes");
    await tick();
    handle(mounted.host)!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    handle(mounted.host)!.dispatchEvent(dragEvent("dragstart", { effectAllowed: "", setData: () => {} }));
    const wrap = visual(mounted.host).closest(".relative")!;
    // A linha do editor só some enquanto a alça arrasta.
    expect(mounted.host.querySelector(".handle-dragging")).not.toBeNull();
    wrap.dispatchEvent(dragEvent("dragover", undefined, 55));
    await tick();
    const line = mounted.host.querySelector<HTMLElement>('[data-testid="editor-block-drop-line"]');
    expect(line).not.toBeNull();
    expect(line!.style.top).toBe("70px"); // borda entre "Meio" e "Depois"
    stubDropPos(mounted.host, 1);
    visual(mounted.host).dispatchEvent(dragEvent("drop", { getData: () => "" }, 55));
    await tick();
    expect(mounted.host.querySelector('[data-testid="editor-block-drop-line"]')).toBeNull();
    expect(mounted.host.querySelector(".handle-dragging")).toBeNull();
  });

  it("depois de soltar, o editor tem foco, a seleção volta ao texto e nada fica arrastável", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Antes");
    await tick();
    handle(mounted.host)!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    handle(mounted.host)!.dispatchEvent(dragEvent("dragstart", { effectAllowed: "", setData: () => {} }));
    stubDropPos(mounted.host, 1);
    visual(mounted.host).dispatchEvent(dragEvent("drop", { getData: () => "" }, 85));
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Meio\n\nDepois\n\nAntes");
    expect(document.activeElement).toBe(visual(mounted.host));
    expect(editorOf(mounted.host).state.selection).not.toBeInstanceOf(NodeSelection);
    expect(editorOf(mounted.host).view.dragging).toBeNull();
    expect(visual(mounted.host).querySelector('[draggable="true"]')).toBeNull();
  });

  it("pressionar a alça não abre o menu: ele cobriria o destino do arrasto", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Antes");
    await tick();
    const press = { bubbles: true, button: 0, cancelable: true, pointerType: "mouse" };
    handle(mounted.host)!.dispatchEvent(new PointerEvent("pointerdown", press));
    await tick();
    expect(menuItems()).toHaveLength(0);
    handle(mounted.host)!.dispatchEvent(new PointerEvent("pointerup", press));
    handle(mounted.host)!.click();
    await vi.waitFor(() => expect(menuItem("Move block down")).toBeDefined());
  });

  it("soltar na margem, ao lado do texto, também move o bloco", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Antes");
    await tick();
    handle(mounted.host)!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    handle(mounted.host)!.dispatchEvent(dragEvent("dragstart", { effectAllowed: "", setData: () => {} }));
    const wrap = visual(mounted.host).closest(".relative")!;
    const over = dragEvent("dragover", undefined, 55);
    wrap.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    wrap.dispatchEvent(dragEvent("drop", undefined, 55));
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Meio\n\nAntes\n\nDepois");
    expect(document.activeElement).toBe(visual(mounted.host));
  });

  it("dragend fora do editor cancela sem mudar o texto", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Meio");
    await tick();
    handle(mounted.host)!.dispatchEvent(dragEvent("dragstart", { effectAllowed: "", setData: () => {} }));
    await tick();
    expect(editorOf(mounted.host).view.dragging).not.toBeNull();
    handle(mounted.host)!.dispatchEvent(dragEvent("dragend"));
    await tick();
    expect(editorOf(mounted.host).view.dragging).toBeNull();
    expect(mounted.onChange).not.toHaveBeenCalled();
  });

  it("trocar de aba no meio do arrasto cancela sem mudar o texto", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Meio");
    await tick();
    handle(mounted.host)!.dispatchEvent(dragEvent("dragstart", { effectAllowed: "", setData: () => {} }));
    await tick();
    tab(mounted.host, "Markdown").click();
    await tick();
    expect(editorOf(mounted.host).view.dragging).toBeNull();
    expect(mounted.onChange).not.toHaveBeenCalled();
  });
});

describe("editor-block-handle: teclado", () => {
  const modShift = (host: HTMLElement, key: string) =>
    visual(host).dispatchEvent(
      new KeyboardEvent("keydown", { key, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }),
    );

  it("Mod-Shift-ArrowUp e ArrowDown movem o bloco do cursor e anunciam", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    focusText(mounted.host, "Meio");
    await tick();
    modShift(mounted.host, "ArrowUp");
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Meio\n\nAntes\n\nDepois");
    expect(announcer(mounted.host)!.textContent).toBe("Block moved to position 1 of 3.");
    modShift(mounted.host, "ArrowDown");
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Antes\n\nMeio\n\nDepois");
    expect(announcer(mounted.host)!.textContent).toBe("Block moved to position 2 of 3.");
  });

  it("no item de lista move só o item; sem vizinho move a lista inteira", async () => {
    const item = mount("Antes\n\n- um\n- dois\n\nDepois");
    await ready(item);
    focusText(item.host, "dois");
    await tick();
    modShift(item.host, "ArrowUp");
    await tick();
    expect(lastVisualWrite(item.onChange)).toBe("Antes\n\n- dois\n- um\n\nDepois");
    const fallback = mount("Antes\n\n- um\n- dois\n\nDepois");
    await ready(fallback);
    focusText(fallback.host, "um");
    await tick();
    modShift(fallback.host, "ArrowUp");
    await tick();
    expect(lastVisualWrite(fallback.onChange)).toBe("- um\n- dois\n\nAntes\n\nDepois");
  });

  it("tarefa: move o item com a marca e, sem vizinho, a lista inteira", async () => {
    const mounted = mount("Antes\n\n- [ ] um\n- [x] dois\n\nDepois");
    await ready(mounted);
    focusText(mounted.host, "dois");
    await tick();
    modShift(mounted.host, "ArrowUp");
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("Antes\n\n- [x] dois\n- [ ] um\n\nDepois");
    modShift(mounted.host, "ArrowUp");
    await tick();
    expect(lastVisualWrite(mounted.onChange)).toBe("- [x] dois\n- [ ] um\n\nAntes\n\nDepois");
  });

  it("no primeiro bloco o atalho é consumido mesmo sem para onde ir", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    focusText(mounted.host, "Antes");
    await tick();
    const handled = visual(mounted.host).dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }),
    );
    await tick();
    expect(handled).toBe(false); // preventDefault: o navegador não seleciona até o começo
    expect(mounted.onChange).not.toHaveBeenCalled();
  });

  it("em composição não faz nada", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    focusText(mounted.host, "Meio");
    await tick();
    (editorOf(mounted.host).view as unknown as { input: { composing: boolean } }).input.composing = true;
    modShift(mounted.host, "ArrowUp");
    await tick();
    (editorOf(mounted.host).view as unknown as { input: { composing: boolean } }).input.composing = false;
    expect(mounted.onChange).not.toHaveBeenCalled();
  });
});

describe("editor-block-handle: onde não aparece", () => {
  it("na aba Markdown e no visual travado a alça não aparece", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "Meio");
    await tick();
    expect(handle(mounted.host)).not.toBeNull();
    tab(mounted.host, "Markdown").click();
    await tick();
    expect(handle(mounted.host)).toBeNull();

    const locked = mount("# Foto\n\n![alt](imagem.png)\n");
    await ready(locked);
    mockRects(locked.host);
    tab(locked.host, "Visual").click();
    await tick();
    // Ponteiro sobre o bloco: a alça não pode aparecer pelo hover sozinho.
    stubDropPos(locked.host, 1);
    const wrap = visual(locked.host).closest(".relative")!;
    wrap.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 50, clientY: 15 }));
    await tick();
    expect(handle(locked.host)).toBeNull();
  });

  it("cursor no parágrafo vazio do fim não mostra alça para o bloco de cima", async () => {
    const mounted = mount("# T\n\n- um");
    await ready(mounted);
    mockRects(mounted.host);
    editorOf(mounted.host).view.dispatch(editorOf(mounted.host).state.tr.setMeta("addToHistory", false));
    await tick();
    const trailingPos = editorOf(mounted.host).state.doc.content.size - 1;
    editorOf(mounted.host).view.dispatch(
      editorOf(mounted.host).state.tr.setSelection(TextSelection.create(editorOf(mounted.host).state.doc, trailingPos)),
    );
    editorOf(mounted.host).view.focus();
    await tick();
    expect(handle(mounted.host)).toBeNull();
  });

  it("com o cursor dentro da tabela a alça não cobre as alças de linha e coluna", async () => {
    const mounted = mount("| A |\n|---|\n| 1 |\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "1");
    await tick();
    expect(handle(mounted.host)).toBeNull();
    // Só naquela tabela: outro bloco sob o ponteiro tem alça.
    stubDropPos(mounted.host, textPosition(editorOf(mounted.host), "Depois"));
    const wrap = visual(mounted.host).closest(".relative")!;
    wrap.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 50, clientY: 45 }));
    await tick();
    expect(handle(mounted.host)?.getAttribute("data-block-index")).toBe("1");
    wrap.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true }));
    focusText(mounted.host, "Depois");
    await tick();
    expect(handle(mounted.host)).not.toBeNull();
  });

  it("mover entre textos iguais ainda anuncia; arrasto cancelado não anuncia", async () => {
    const mounted = mount("X\n\nX\n\nDepois");
    await ready(mounted);
    mockRects(mounted.host);
    focusText(mounted.host, "X");
    await tick();
    handle(mounted.host)!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    handle(mounted.host)!.dispatchEvent(dragEvent("dragstart", { effectAllowed: "", setData: () => {} }));
    handle(mounted.host)!.dispatchEvent(dragEvent("dragend"));
    await tick();
    expect(announcer(mounted.host)!.textContent).toBe("");
    // O primeiro X desce: o Markdown fica igual, mas o movimento anuncia.
    focusText(mounted.host, "X");
    await tick();
    handle(mounted.host)!.click();
    await vi.waitFor(() => expect(menuItem("Move block down")).toBeDefined());
    const firstX = editorOf(mounted.host).state.doc.child(0);
    menuItem("Move block down")!.click();
    await tick();
    // O Markdown fica igual e o editor suprime o onUpdate (documento igual
    // por valor), mas o bloco se moveu e o movimento é anunciado.
    expect(editorOf(mounted.host).state.doc.child(1)).toBe(firstX);
    expect(announcer(mounted.host)!.textContent).toBe("Block moved to position 2 of 3.");
  });

  it("ao desmontar, os ouvintes do painel saem", async () => {
    const mounted = mount("Antes\n\nMeio\n\nDepois");
    await ready(mounted);
    const wrap = visual(mounted.host).closest(".relative")!;
    const remove = vi.spyOn(wrap, "removeEventListener");
    disposers.pop()!();
    expect(remove).toHaveBeenCalledWith("mousemove", expect.any(Function));
    expect(remove).toHaveBeenCalledWith("mouseleave", expect.any(Function));
  });

  it("a barra de seleção continua aparecendo com a alça presente", async () => {
    const mounted = mount("Os preços são altos.\n");
    await ready(mounted);
    mockRects(mounted.host);
    const editor = editorOf(mounted.host);
    const at = textPosition(editor, "preços");
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at, at + 6)));
    editor.view.focus();
    await tick();
    expect(mounted.host.querySelector('[data-testid="editor-selection-bar"]')).not.toBeNull();
  });
});
