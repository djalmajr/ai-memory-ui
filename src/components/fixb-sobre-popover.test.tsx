import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HelpPopover } from "~/components/help-popover";

// Fatia B2, grupo foco (r7-F10, r7-F11, J1-F9): os botões "Sobre…" viram
// popover — abrem por clique (o gatilho é um `<button>` nativo, ativável por
// Enter no browser; o jsdom não simula o default de Enter→click, então o
// teste despacha o clique e verifica o gatilho nativo) e fecham com Esc,
// devolvendo o foco ao gatilho. O tooltip de hover/focus antigo não fechava
// com Esc e cobria o controle vizinho engolindo o clique.
//
// Nas telas, o mesmo gatilho é verificado montando as telas (mocks de query/
// router no padrão das telas de escopo).

vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
  useNavigate: () => vi.fn(),
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const base = {
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
    if (cfg.queryKey[0] === "pages") return { ...base, data: [] };
    if (cfg.queryKey[0] === "admin" && cfg.queryKey[1] === "activity-by-client") {
      return { ...base, data: [] };
    }
    return { ...base, data: [] };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/admin-api", () => ({
  adminActivityByClient: vi.fn(async () => []),
  adminPendingWrites: vi.fn(async () => []),
}));

vi.mock("~/lib/api", () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
      this.name = "ApiError";
    }
  },
  listPages: vi.fn(async () => []),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  isAdminTier: () => false,
  canAdminWrite: () => true,
  tier: () => "user",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => null,
  // O `help` do shell é o próprio alvo (o botão "Sobre…"): o mock precisa
  // renderizá-lo, não só os children.
  Shell: (props: { children?: JSX.Element; help?: JSX.Element }) => (
    <div>
      {props.help}
      {props.children}
    </div>
  ),
}));

import { ActivityScreen } from "~/screens/activity";
import { ScopeWikiScreen } from "~/screens/scope-wiki";

// jsdom não tem ResizeObserver, que a ScrollArea da grade usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

async function mount(make: () => JSX.Element): Promise<() => void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(make, host);
  await tick();
  await tick();
  return dispose;
}

function triggerByLabel(label: string): HTMLButtonElement {
  const el = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!el) throw new Error(`gatilho ${label} não encontrado`);
  return el;
}

function popoverOpen(): boolean {
  return document.querySelector("[data-slot=popover-content]") !== null;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("scope-wiki-page-list: o 'Sobre…' abre com Enter (gatilho nativo) e fecha com Esc", () => {
  it("HelpPopover: clique abre, Esc fecha e o foco volta ao gatilho", async () => {
    const dispose = await mount(() => (
      <HelpPopover label="Sobre">
        <p>conteúdo</p>
      </HelpPopover>
    ));

    const trigger = triggerByLabel("Sobre");
    // O gatilho é um button nativo — é o que dá o Enter do browser.
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(popoverOpen()).toBe(false);

    // Enter no button nativo vira clique; o jsdom só entrega o clique.
    trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await tick();
    expect(popoverOpen()).toBe(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    // O painel recebe o foco ao abrir (contrato do popover); o Esc é ouvido
    // no painel.
    const panel = document.querySelector<HTMLElement>("[data-slot=popover-content]");
    expect(panel).not.toBeNull();
    panel?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    expect(popoverOpen()).toBe(false);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    // O foco volta ao gatilho ao fechar (contrato do popover).
    expect(document.activeElement).toBe(trigger);
    dispose();
  });

  it("ScopeWikiScreen: 'Sobre o wiki' monta o popover e abre por clique", async () => {
    const dispose = await mount(() => (
      <ScopeWikiScreen project="e2e-proj" workspace="e2e-ws" />
    ));
    const trigger = triggerByLabel("About the wiki");
    expect(popoverOpen()).toBe(false);
    trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await tick();
    expect(popoverOpen()).toBe(true);
    expect(document.querySelector("[data-slot=popover-content]")?.textContent).toContain(
      "Page history is only reachable through wiki git checkpoints",
    );
    dispose();
  });

  it("ActivityScreen: 'Sobre atividade' monta o popover e abre por clique", async () => {
    const dispose = await mount(() => <ActivityScreen />);
    const trigger = triggerByLabel("About activity");
    trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await tick();
    expect(popoverOpen()).toBe(true);
    expect(document.querySelector("[data-slot=popover-content]")?.textContent).toContain(
      "The payload does not echo the window",
    );
    dispose();
  });
});