import { EditorView } from "@codemirror/view";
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
      <MarkdownEditor
        initial={initial}
        onChange={onChange}
        onLoaded={onLoaded}
        pagePath="notes/page.md"
        project="beta"
        workspace="default"
      />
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
const TABLE = "# List\n\n- one\n\n| A | B |\n|---|---|\n| 1 | 2 |\n";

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
    const mounted = mount(TABLE);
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

  it("entering Visual right after pasting a table in the source locks the visual panel", async () => {
    const mounted = mount(FITTING);
    await ready(mounted);
    tab(mounted.host, "Markdown").click();
    await tick();
    replaceRaw(mounted.host, TABLE);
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

  it("removing the table in Markdown restores visual editing", async () => {
    const mounted = mount(TABLE);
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
    replaceRaw(mounted.host, TABLE);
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
