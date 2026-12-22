import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Markdown } from "~/components/markdown";
import { bindProseScrollAreas, ScrollArea } from "~/components/scroll-area";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const disposers: Array<() => void> = [];
const tick = async () => {
  flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
};

function mount(ui: () => unknown) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(ui as never, host);
  disposers.push(dispose);
  return { dispose, host };
}

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("ScrollArea Solid UI adapter", () => {
  it("keeps the viewport ref, tab stop and scrollClass on the real scroller", async () => {
    const viewportRef = vi.fn();
    const { host, dispose } = mount(() => (
      <ScrollArea class="max-h-40" tabIndex={-1} viewportRef={viewportRef}>
        <div>content</div>
      </ScrollArea>
    ));
    await tick();
    const viewport = host.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
    expect(viewport).toBeTruthy();
    expect(viewport.tabIndex).toBe(-1);
    expect(viewport.className).toContain("max-h-40");
    expect(viewportRef).toHaveBeenCalledWith(viewport);
    expect(host.querySelectorAll('[data-slot="scroll-area-scrollbar"]')).toHaveLength(2);
    dispose();
    await tick();
    expect(viewportRef).toHaveBeenLastCalledWith(null);
  });

  it("uses the fill geometry without losing the h-full content height", async () => {
    const { host } = mount(() => (
      <ScrollArea fill class="h-full">
        <div class="h-full">content</div>
      </ScrollArea>
    ));
    await tick();
    const root = host.querySelector<HTMLElement>('[data-slot="scroll-area"]')!;
    const viewport = host.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
    expect(root.className).toContain("min-h-0");
    expect(root.classList.contains("h-full")).toBe(true);
    expect(viewport.className).toContain("absolute");
    expect(viewport.className).toContain("inset-0");
    // Filho direto do viewport: `h-full` do conteúdo resolve contra ele, e a
    // largura de um conteúdo largo não vaza para as áreas de fora.
    expect(viewport.firstElementChild?.textContent).toBe("content");
  });

  it("wraps markdown pre and table in the same scroll area", async () => {
    const { host } = mount(() => (
      <ScrollArea>
        <Markdown source={"```js\nconst x = 1;\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |"} />
      </ScrollArea>
    ));
    await tick();
    await tick();
    const pre = host.querySelector("pre")!;
    const table = host.querySelector("table")!;
    const preFrame = pre.closest<HTMLElement>('[data-slot="scroll-area"].max-w-full');
    const tableFrame = table.closest<HTMLElement>('[data-slot="scroll-area"].max-w-full');
    expect(preFrame).toBeTruthy();
    expect(tableFrame).toBeTruthy();
    expect(preFrame?.querySelector('[data-slot="scroll-area-viewport"]')).toBeTruthy();
    expect(tableFrame?.querySelector('[data-slot="scroll-area-viewport"]')).toBeTruthy();
  });

  it("rebinds markdown after the source changes", async () => {
    const [source, setSource] = createSignal("```js\nconst before = 1;\n```");
    const { host } = mount(() => <Markdown source={source()} />);
    await tick();
    await tick();
    setSource("```js\nconst after = 2;\n```");
    await tick();
    await tick();
    expect(host.querySelector("pre")?.textContent).toContain("after");
    expect(host.querySelectorAll('[data-slot="scroll-area"]')).toHaveLength(1);
  });

  it("restores prose nodes when the binder is cleaned up", async () => {
    const root = document.createElement("div");
    root.innerHTML = "<pre>probe</pre>";
    document.body.appendChild(root);
    const stop = bindProseScrollAreas(root);
    await tick();
    expect(root.querySelector('[data-slot="scroll-area"]')).toBeTruthy();
    stop();
    expect(root.querySelector('[data-slot="scroll-area"]')).toBeNull();
    expect(root.querySelector("pre")?.textContent).toBe("probe");
    root.remove();
  });

  it("leaves prose nodes alone when it is cleaned up before wrapping them", async () => {
    const root = document.createElement("div");
    root.innerHTML = "<pre>probe</pre>";
    document.body.appendChild(root);
    bindProseScrollAreas(root)();
    await tick();
    expect(root.innerHTML).toBe("<pre>probe</pre>");
  });
});
