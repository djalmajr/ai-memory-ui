import { render } from "@solidjs/web";

if (!HTMLElement.prototype.showPopover) {
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
  HTMLElement.prototype.hidePopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
}
Object.defineProperty(HTMLElement.prototype, "checkVisibility", {
  configurable: true,
  value: () => true,
});
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/components/parent-link", async () => ({ ParentLink: (await import("@tanstack/solid-router")).Link }));
vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
  useLocation: () => () => ({ pathname: "/graph" }),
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

// A busca do shell (⌘K) não é o alvo deste teste: a paleta fica fora.
vi.mock("~/components/shell-search", () => ({
  useShellSearch: () => ({ open: () => undefined, palette: () => null }),
}));

import { Shell } from "~/components/shell";

// jsdom não tem ResizeObserver, que a ScrollArea da sidebar usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("AboutDialog (Shell): o Esc é do diálogo (preventDefault) e fecha", () => {
  it("Esc chama preventDefault, fecha o diálogo e devolve o foco ao gatilho", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <Shell heading={<span>Mapa</span>} level="server">
          <div />
        </Shell>
      ),
      host,
    );
    await tick();
    await tick();

    const aboutButton = document.querySelector<HTMLButtonElement>(
      'button[aria-label="About Memory"]',
    )!;
    expect(aboutButton).not.toBeNull();
    // Foco no gatilho antes de abrir: o diálogo devolve o foco a ele ao fechar.
    aboutButton.focus();
    aboutButton.click();
    await tick();
    await tick();

    const dialog = document.querySelector<HTMLElement>('[aria-labelledby="about-dialog-title"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.getAttribute("aria-modal")).toBe("true");

    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    dialog!.dispatchEvent(event);
    await tick();
    // O diálogo é dono do Esc: `preventDefault` marca isso para quem ouve o
    // Esc no documento (o popover do nó no /graph não fecha por cima dele,
    // mesmo com o diálogo já desmontado quando o evento chega lá).
    expect(event.defaultPrevented).toBe(true);
    expect(document.querySelector('[aria-labelledby="about-dialog-title"]')).toBeNull();
    expect(document.activeElement).toBe(aboutButton);
    dispose();
  });

  it("com o menu móvel aberto, o 1º Esc fecha só o diálogo e o 2º fecha o menu", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <Shell heading={<span>Mapa</span>} level="server">
          <div />
        </Shell>
      ),
      host,
    );
    await tick();
    await tick();
    const backdrop = () => document.querySelector('button[aria-label="Close navigation"]');
    const about = () => document.querySelector<HTMLElement>('[aria-labelledby="about-dialog-title"]');
    const escape = (target: Element) =>
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );

    document.querySelector<HTMLButtonElement>('button[aria-label="Open navigation"]')!.click();
    await tick();
    expect(backdrop()).not.toBeNull();
    document.querySelector<HTMLButtonElement>('button[aria-label="About Memory"]')!.click();
    await tick();
    await tick();
    expect(about()).not.toBeNull();

    escape(about()!);
    await tick();
    expect(about()).toBeNull();
    expect(backdrop()).not.toBeNull();

    escape(document.body);
    await tick();
    expect(backdrop()).toBeNull();
    dispose();
  });
});
