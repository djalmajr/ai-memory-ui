import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ pathname: "/" }));

vi.mock("~/components/parent-link", async () => ({ ParentLink: (await import("@tanstack/solid-router")).Link }));
vi.mock("@tanstack/solid-router", () => ({
  Link: (props: {
    children?: JSX.Element;
    to?: string;
    params?: Record<string, string>;
    class?: string;
    "aria-current"?: "page";
    onClick?: (event: MouseEvent) => void;
  }) => (
    <a
      data-to={props.to ?? ""}
      data-params={JSON.stringify(props.params ?? null)}
      aria-current={props["aria-current"]}
      class={props.class}
      onClick={props.onClick}
    >
      {props.children}
    </a>
  ),
  useLocation: () => () => ({ pathname: h.pathname }),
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

vi.mock("~/lib/auth", () => ({
  beforeIdentityChange: () => () => undefined,
  onIdentityChange: () => () => undefined,
  authMe: () => ({ username: "root", name: "Root Operator" }),
  canManageUsers: () => true,
  isAdminTier: () => true,
  canAdminWrite: () => true,
  signOut: vi.fn(async () => undefined),
  tier: () => "root",
}));

vi.mock("~/lib/admin-api", () => ({
  adminStatus: vi.fn(async () => ({ version: "0.0.0" })),
}));

vi.mock("~/components/shell-search", () => ({
  useShellSearch: () => ({ open: vi.fn(), palette: () => null }),
}));

import { Shell } from "~/components/shell";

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

const KEY = "ai-memory-ui.sidebar-collapsed";
const disposers: Array<() => void> = [];
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function settle() {
  for (let index = 0; index < 10; index += 1) {
    await tick();
    flush();
  }
}

function mountShell(scope = false) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <Shell
        heading={<span>Mapa</span>}
        level={scope ? "scope" : "server"}
        scope={scope ? { workspace: "e2e-ws", project: "e2e-proj" } : undefined}
        screen={scope ? "Sessions" : undefined}
      >
        <div />
      </Shell>
    ),
    host,
  );
  disposers.push(dispose);
  return { host, dispose };
}

function useMobileMedia() {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
    matches: query.includes("max-width"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }) as unknown as MediaQueryList);
}

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  localStorage.clear();
  h.pathname = "/";
  vi.restoreAllMocks();
});

describe("shell structure", () => {
  it("reads and writes the collapsed state without a shortcut", async () => {
    localStorage.setItem(KEY, "1");
    const { host } = mountShell();
    await settle();
    const nav = () => host.querySelector<HTMLElement>('nav[data-slot="sidebar"]')!;
    expect(nav().getAttribute("data-state")).toBe("collapsed");
    expect(nav().textContent).not.toContain("Monitoring");

    const toggle = host.querySelector<HTMLButtonElement>('button[aria-label="Toggle sidebar"]')!;
    toggle.click();
    await settle();
    expect(localStorage.getItem(KEY)).toBe("0");
    expect(nav().getAttribute("data-state")).toBe("expanded");

    toggle.click();
    await settle();
    expect(localStorage.getItem(KEY)).toBe("1");
    expect(nav().getAttribute("data-state")).toBe("collapsed");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true, cancelable: true }));
    await settle();
    expect(localStorage.getItem(KEY)).toBe("1");
    expect(nav().getAttribute("data-state")).toBe("collapsed");
  });

  it("marks only the exact route as current", async () => {
    h.pathname = "/s/e2e-ws/e2e-proj/sessions";
    const { host } = mountShell(true);
    await settle();
    const wiki = Array.from(host.querySelectorAll('a[data-to="/s/$workspace/$project"]')).find(
      (anchor) => anchor.textContent?.trim() === "Wiki",
    )!;
    const sessions = host.querySelector('a[data-to="/s/$workspace/$project/sessions"]')!;
    expect(wiki.getAttribute("aria-current")).toBeNull();
    expect(sessions.getAttribute("aria-current")).toBe("page");
  });

  it("closes the mobile panel on navigation and returns focus on Escape", async () => {
    useMobileMedia();
    const { host } = mountShell();
    await settle();
    expect(document.querySelector('a[data-to="/"]')).toBeNull();
    const open = host.querySelector<HTMLButtonElement>('button[aria-label="Open navigation"]')!;
    open.click();
    await settle();
    const link = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[data-to="/"]')).find(
      (anchor) => anchor.textContent?.trim() === "Overview",
    )!;
    expect(link).toBeDefined();
    link.click();
    await settle();
    expect(document.querySelector('button[aria-label="Close navigation"]')).toBeNull();

    open.click();
    await settle();
    const close = document.querySelector<HTMLButtonElement>('button[aria-label="Close navigation"]')!;
    expect(close).not.toBeNull();
    // Esc que só cancela a composição de texto (IME) não fecha o menu.
    close.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true }),
    );
    await settle();
    expect(document.querySelector('button[aria-label="Close navigation"]')).not.toBeNull();
    close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(document.activeElement).toBe(open);
  });

  it("closes the mobile panel when the window grows to the desktop width", async () => {
    let mobile = true;
    const listeners = new Map<string, Set<(event: MediaQueryListEvent) => void>>();
    const matches = (query: string) => (query.includes("max-width") ? mobile : !mobile);
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) => {
      const set = listeners.get(query) ?? new Set();
      listeners.set(query, set);
      return {
        get matches() {
          return matches(query);
        },
        media: query,
        addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => set.add(listener),
        removeEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => set.delete(listener),
      } as unknown as MediaQueryList;
    });
    const { host } = mountShell();
    await settle();
    host.querySelector<HTMLButtonElement>('button[aria-label="Open navigation"]')!.click();
    await settle();
    expect(document.querySelector('button[aria-label="Close navigation"]')).not.toBeNull();

    mobile = false;
    for (const [query, set] of listeners) {
      for (const listener of set) listener({ matches: matches(query), media: query } as MediaQueryListEvent);
    }
    await settle();
    expect(document.querySelector('button[aria-label="Close navigation"]')).toBeNull();
  });
});
