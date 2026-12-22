import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CommandPalette } from "./command-palette";
import type { SearchHit, WorkspaceWithProjects } from "~/lib/types";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  flush();
  await tick();
  await tick();
  flush();
};

Element.prototype.scrollIntoView ??= function () {};
Element.prototype.getAnimations ??= function () { return []; };
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= function () { return []; };
HTMLElement.prototype.showPopover ??= function () { this.removeAttribute("popover"); };
HTMLElement.prototype.hidePopover ??= function () { this.removeAttribute("popover"); };
Element.prototype.checkVisibility ??= function () { return true; };
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () { return null; };
(Document.prototype as unknown as { elementsFromPoint?: unknown }).elementsFromPoint ??= function () { return []; };
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

function hit(overrides: Partial<SearchHit> = {}): SearchHit {
  return {
    kind: "note",
    path: "notes/a.md",
    project: "project-a",
    rank: 1,
    snippet: "snippet with <mark>mark</mark>",
    title: "Title",
    workspace: "workspace-a",
    ...overrides,
  };
}

const workspace: WorkspaceWithProjects = {
  workspace_name: "workspace-a",
  project_count: 1,
  page_count: 1,
  last_updated: null,
  projects: [
    {
      workspace_name: "workspace-a",
      project_name: "project-a",
      page_count: 1,
      last_updated: null,
    },
  ],
};

type PaletteProps = Parameters<typeof CommandPalette>[0];

async function mountPalette(overrides: Partial<PaletteProps> = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const [open, setOpen] = createSignal(true);
  const onSelect = vi.fn();
  const onClose = vi.fn(() => setOpen(false));
  const dispose = render(
    () => (
      <CommandPalette
        loading={false}
        onClose={onClose}
        onInput={() => undefined}
        onSelect={onSelect}
        onTargetChange={() => undefined}
        open={open()}
        query="needle"
        results={[hit()]}
        submitted="needle"
        target={{ kind: "global" }}
        workspaces={[workspace]}
        {...overrides}
      />
    ),
    host,
  );
  await settle();
  return { dispose, host, onSelect, onClose };
}

function options(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
}

function optionTitles(): Array<string | undefined> {
  return options().map((option) => option.querySelector("strong")?.textContent);
}

function input(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>('[data-testid="palette-input"]')!;
}

function key(target: Element, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("command palette with ui-sdk", () => {
  it("keeps server order without filtering a result that does not contain the query", async () => {
    const first = hit({ title: "Zulu", path: "z.md" });
    const second = hit({ title: "Alpha", path: "a.md", project: "project-b" });
    const { dispose } = await mountPalette({ results: [first, second] });
    expect(optionTitles()).toEqual(["Zulu", "Alpha"]);
    dispose();
  });

  it("marks the submitted snippet in the result path", async () => {
    const { dispose } = await mountPalette({
      results: [hit({ path: "notes/needle.md" })],
      submitted: "needle",
    });
    const mark = document.querySelector("mark");
    expect(mark?.textContent).toBe("needle");
    dispose();
  });

  it("keeps repeated titles and paths as distinct commands", async () => {
    const first = hit({ title: "Same", path: "same.md", project: "project-a" });
    const second = hit({ title: "Same", path: "same.md", project: "project-b" });
    const duplicate = hit({ title: "Same", path: "same.md", project: "project-a" });
    const { dispose, onSelect } = await mountPalette({ results: [first, second, duplicate] });
    const rendered = options();
    expect(rendered).toHaveLength(3);
    rendered[2]!.click();
    await settle();
    expect(onSelect).toHaveBeenCalledWith(duplicate);
    dispose();
  });

  it("resets the highlight to the first result and Enter opens it", async () => {
    const first = hit({ title: "First", path: "first.md" });
    const second = hit({ title: "Second", path: "second.md" });
    const replacement = hit({ title: "Replacement", path: "replacement.md" });
    const [results, setResults] = createSignal<SearchHit[]>([first, second]);
    const onSelect = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <CommandPalette
          loading={false}
          onClose={() => undefined}
          onInput={() => undefined}
          onSelect={onSelect}
          onTargetChange={() => undefined}
          open={true}
          query="needle"
          results={results()}
          submitted="needle"
          target={{ kind: "global" }}
          workspaces={[workspace]}
        />
      ),
      host,
    );
    await settle();
    key(input(), "ArrowDown");
    await settle();
    setResults([replacement, second]);
    await settle();
    key(input(), "Enter");
    await settle();
    expect(onSelect).toHaveBeenCalledWith(replacement);
    dispose();
  });

  it("preserves the caret when editing in the middle of the query", async () => {
    const [query, setQuery] = createSignal("abcd");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <CommandPalette
          loading={false}
          onClose={() => undefined}
          onInput={(value) => setQuery(value)}
          onSelect={() => undefined}
          onTargetChange={() => undefined}
          open={true}
          query={query()}
          results={[]}
          submitted={query()}
          target={{ kind: "global" }}
          workspaces={[workspace]}
        />
      ),
      host,
    );
    await settle();
    const field = input();
    field.focus();
    field.value = "abXcd";
    field.setSelectionRange(3, 3);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(field.value).toBe("abXcd");
    expect(field.selectionStart).toBe(3);
    dispose();
  });

  it("keeps the loading and error states distinct", async () => {
    const loading = await mountPalette({ loading: true, results: [] });
    expect(document.body.textContent).toContain("Searching");
    loading.dispose();
    const failed = await mountPalette({ results: [], error: "Search failed" });
    expect(document.body.textContent).toContain("Search failed");
    expect(document.body.textContent).toContain("Could not load");
    failed.dispose();
  });

  it("opens with the focus in the search field, not in the scope button", async () => {
    const { dispose } = await mountPalette();
    expect(document.activeElement).toBe(input());
    dispose();
  });

  it("keeps the palette open when Escape cancels a text composition", async () => {
    const { dispose, onClose } = await mountPalette();
    input().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true }),
    );
    await settle();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="command-palette"]')).not.toBeNull();
    dispose();
  });

  it("keeps the palette open when Safari reports a composing Escape only by its key code", async () => {
    const { dispose, onClose } = await mountPalette();
    input().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, keyCode: 229 }),
    );
    await settle();
    expect(onClose).not.toHaveBeenCalled();
    dispose();
  });

  it("closes only the scope popover when Escape comes from the search field", async () => {
    const { dispose, onClose } = await mountPalette();
    document.querySelector<HTMLButtonElement>('[data-testid="search-scope-cascader"]')!.click();
    await settle();
    expect(document.querySelector('[data-testid="search-scope-cascader-content"]')).not.toBeNull();
    key(input(), "Escape");
    await settle();
    expect(document.querySelector('[data-testid="search-scope-cascader-content"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    dispose();
  });

  it("stops at the first and at the last result instead of wrapping around", async () => {
    const onSelect = vi.fn();
    const first = hit({ path: "first.md", title: "First" });
    const second = hit({ path: "second.md", title: "Second" });
    const { dispose } = await mountPalette({ onSelect, results: [first, second] });
    key(input(), "ArrowUp");
    await settle();
    key(input(), "Enter");
    expect(onSelect).toHaveBeenLastCalledWith(first);
    key(input(), "ArrowDown");
    key(input(), "ArrowDown");
    await settle();
    key(input(), "Enter");
    expect(onSelect).toHaveBeenLastCalledWith(second);
    dispose();
  });

  it("closes only the scope popover on the first Escape", async () => {
    const { dispose, onClose } = await mountPalette();
    const trigger = document.querySelector<HTMLButtonElement>('[data-testid="search-scope-cascader"]')!;
    trigger.click();
    await settle();
    const content = document.querySelector<HTMLElement>('[data-testid="search-scope-cascader-content"]')!;
    expect(content).not.toBeNull();
    key(content, "Escape");
    await settle();
    expect(document.querySelector('[data-testid="search-scope-cascader-content"]')).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('[data-testid="command-palette"]')).not.toBeNull();
    const closeEvent = key(input(), "Escape");
    expect(closeEvent.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalled();
    await settle();
    expect(document.querySelector('[data-testid="command-palette"]')).toBeNull();
    dispose();
  });

  it("keeps the palette open when a scope is chosen", async () => {
    const onTargetChange = vi.fn();
    const { dispose } = await mountPalette({ onTargetChange });
    const trigger = document.querySelector<HTMLButtonElement>('[data-testid="search-scope-cascader"]')!;
    trigger.click();
    await settle();
    const content = document.querySelector<HTMLElement>('[data-testid="search-scope-cascader-content"]')!;
    const workspaceButton = Array.from(content.querySelectorAll<HTMLButtonElement>("button")).find((button) =>
      button.textContent?.includes("workspace-a"),
    )!;
    workspaceButton.click();
    await settle();
    expect(onTargetChange).toHaveBeenCalledWith({ kind: "workspace", workspace: "workspace-a" });
    expect(document.querySelector('[data-testid="search-scope-cascader-content"]')).toBeNull();
    expect(document.querySelector('[data-testid="command-palette"]')).not.toBeNull();
    dispose();
  });
});
