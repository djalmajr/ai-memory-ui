// A versão do servidor na janela Sobre, com a consulta de verdade: fechar antes
// de a resposta chegar não pode deixar pedidos abandonados para o Solid avisar.
import type { JSX } from "@solidjs/web";
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { attribution } from "solid-js/attribution";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("~/components/parent-link", async () => ({ ParentLink: (await import("@tanstack/solid-router")).Link }));
vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
  useLocation: () => () => ({ pathname: "/graph" }),
  useNavigate: () => vi.fn(),
}));
vi.mock("~/lib/auth", () => ({
  beforeIdentityChange: () => () => undefined,
  onIdentityChange: () => () => undefined,
  // Sem pessoa, o sino de avisos não consulta nada: só o Sobre usa a rede aqui.
  authMe: () => null,
  identityKey: () => "root",
  canManageUsers: () => true,
  isAdminTier: () => true,
  canAdminWrite: () => true,
  signOut: vi.fn(async () => undefined),
  tier: () => "root",
}));
const status = vi.hoisted(() => ({ answer: vi.fn<() => Promise<{ version: string }>>() }));
vi.mock("~/lib/admin-api", () => ({ adminStatus: () => status.answer() }));
vi.mock("~/components/shell-search", () => ({
  useShellSearch: () => ({ open: () => undefined, palette: () => null }),
}));

import { Shell } from "~/components/shell";

if (!HTMLElement.prototype.showPopover) {
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
  HTMLElement.prototype.hidePopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
}
Object.defineProperty(HTMLElement.prototype, "checkVisibility", { configurable: true, value: () => true });
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};
const dialog = () => document.querySelector('[aria-labelledby="about-dialog-title"]');
const trigger = () => document.querySelector<HTMLButtonElement>('button[aria-label="About Memory"]')!;

let dispose = () => {};
let stopDiagnostics = () => {};
afterEach(() => {
  dispose();
  stopDiagnostics();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function mount() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  dispose = render(
    () => (
      <QueryClientProvider client={client}>
        <Shell heading={<span>Mapa</span>} level="server">
          <div />
        </Shell>
      </QueryClientProvider>
    ),
    host,
  );
}

it("abre antes da resposta, e fechar antes dela não abandona pedidos", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  // O navegador em desenvolvimento liga este diagnóstico sozinho; o jsdom, não.
  stopDiagnostics = attribution.enable({ log: false });
  let answer!: (value: { version: string }) => void;
  status.answer.mockReset();
  status.answer.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  mount();
  await settle();
  expect(status.answer).not.toHaveBeenCalled();

  for (let i = 0; i < 2; i++) {
    trigger().click();
    await settle();
    expect(dialog()).not.toBeNull();
    dialog()!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }));
    await settle();
    expect(dialog()).toBeNull();
  }

  trigger().click();
  await settle();
  answer({ version: "9.8.7" });
  await settle();
  expect(dialog()!.textContent).toContain("9.8.7");
  expect(status.answer).toHaveBeenCalledTimes(1);
  const abandoned = warn.mock.calls.map(([text]) => String(text)).filter((text) => text.includes("ABANDONED_FLIGHTS"));
  expect(abandoned).toEqual([]);
});
