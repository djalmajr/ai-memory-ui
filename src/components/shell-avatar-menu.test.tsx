import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/components/parent-link", async () => ({ ParentLink: (await import("@tanstack/solid-router")).Link }));
vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
  useLocation: () => () => ({ pathname: "/" }),
  useNavigate: () => vi.fn(),
}));

vi.mock("~/lib/query", () => ({
  useQuery: () => ({
    data: undefined,
    error: null,
    isError: false,
    isPending: false,
    refetch: vi.fn(async () => undefined),
  }),
}));

import { UserMenu } from "~/components/shell";

// jsdom não tem ResizeObserver, que o ScrollArea da sidebar usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function () {};
Element.prototype.getAnimations ??= function () { return []; };
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= function () { return []; };
HTMLElement.prototype.showPopover ??= function () { this.removeAttribute("popover"); };
HTMLElement.prototype.hidePopover ??= function () { this.removeAttribute("popover"); };
Element.prototype.checkVisibility ??= function () { return true; };
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () { return null; };
(Document.prototype as unknown as { elementsFromPoint?: unknown }).elementsFromPoint ??= function () { return []; };

const tick = () => new Promise((r) => setTimeout(r, 0));

function mount() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <UserMenu />, host);
  const trigger = () =>
    document.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
  const items = () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  return { dispose, items, trigger };
}

function keydown(target: Element, key: string) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("menu do avatar: Esc e setas", () => {
  it("Esc fecha o menu e devolve o foco ao gatilho", async () => {
    const { dispose, items, trigger } = mount();
    await tick();
    trigger().click();
    await tick();
    expect(items().length).toBe(2);

    items()[0]!.focus();
    expect(document.activeElement).toBe(items()[0]);
    keydown(items()[0]!, "Escape");
    await tick();
    expect(items().length).toBe(0);
    expect(document.activeElement).toBe(trigger());
    dispose();
  });

  it("setas andam entre os itens (com volta nas pontas)", async () => {
    const { dispose, items, trigger } = mount();
    await tick();
    trigger().click();
    await tick();
    const [first, second] = items();
    first!.focus();

    keydown(first!, "ArrowDown");
    await tick();
    expect(document.activeElement).toBe(second);

    keydown(second!, "ArrowDown");
    await tick();
    expect(document.activeElement).toBe(first);

    keydown(first!, "ArrowUp");
    await tick();
    expect(document.activeElement).toBe(second);
    dispose();
  });

  it("Tab a partir de um item fecha o menu sem preventDefault", async () => {
    const { dispose, items, trigger } = mount();
    await tick();
    trigger().click();
    await tick();
    expect(items().length).toBe(2);

    items()[0]!.focus();
    const event = keydown(items()[0]!, "Tab");
    await tick();
    expect(items().length).toBe(0);
    expect(event.defaultPrevented).toBe(false);
    dispose();
  });

  it("Tab no gatilho com o menu aberto fecha o menu sem preventDefault", async () => {
    const { dispose, items, trigger } = mount();
    await tick();
    trigger().click();
    await tick();
    expect(items().length).toBe(2);

    trigger().focus();
    const event = keydown(trigger(), "Tab");
    await tick();
    expect(items().length).toBe(0);
    expect(event.defaultPrevented).toBe(false);
    dispose();
  });

  it("ArrowDown no gatilho com o menu já aberto foca o primeiro item", async () => {
    const { dispose, items, trigger } = mount();
    await tick();
    trigger().click();
    await tick();
    expect(items().length).toBe(2);

    trigger().focus();
    expect(document.activeElement).toBe(trigger());
    keydown(trigger(), "ArrowDown");
    await new Promise((r) => setTimeout(r, 10));
    expect(document.activeElement).toBe(items()[0]);
    dispose();
  });

  it("ArrowUp no gatilho com o menu já aberto foca o último item", async () => {
    const { dispose, items, trigger } = mount();
    await tick();
    trigger().click();
    await tick();
    expect(items().length).toBe(2);

    trigger().focus();
    expect(document.activeElement).toBe(trigger());
    keydown(trigger(), "ArrowUp");
    await new Promise((r) => setTimeout(r, 10));
    expect(document.activeElement).toBe(items()[items().length - 1]);
    dispose();
  });

  it("ArrowDown no gatilho abre o menu já focando o primeiro item", async () => {
    const { dispose, items, trigger } = mount();
    await tick();
    trigger().focus();
    keydown(trigger(), "ArrowDown");
    await new Promise((r) => setTimeout(r, 10));
    expect(items().length).toBe(2);
    expect(document.activeElement).toBe(items()[0]);
    dispose();
  });

  it("Change password moves focus into the dialog and back to the avatar", async () => {
    const { dispose, items, trigger } = mount();
    await tick();
    trigger().click();
    await tick();
    items()[0]!.click();
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.contains(document.activeElement)).toBe(true);
    keydown(dialog, "Escape");
    await tick();
    expect(document.activeElement).toBe(trigger());
    dispose();
  });
});
