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
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";

// Regressões do grupo 5 do brief A2 — sessões do escopo:
//
// - `scope-sessions-include-open` (r6b-F7/r6b-F8/r1-F2/r3-F5): as linhas são
//   focáveis (tabindex=0) e Enter/Espaço abrem o painel; o painel é dialog
//   modal — Esc fecha e devolve o foco à linha que o abriu.
// - `scope-sessions-purge-move` (r3-F8): a prévia do Mover é um resumo
//   legível (de/para e contagens) com os textos traduzidos; o JSON cru só
//   aparece no quadro recolhido "Detalhes técnicos".
//
// O mutante deste grupo é o handler de Esc (ou o tabindex/keydown das linhas)
// saírem do DataGrid/da tela: o teste de teclado falha.

const state = vi.hoisted(() => ({
  sessions: [] as Array<Record<string, unknown>>,
}));

vi.mock("~/lib/scope-api", () => ({
  OBSERVATION_KINDS: ["user-prompt", "pre-tool-use", "post-tool-use"],
  labelIdentityKey: (value: string | null | undefined) => value ?? "",
  listSessionObservations: vi.fn(async () => ({
    elided_other_scope: 0,
    observations: [],
    total: 0,
  })),
  listSessions: vi.fn(async () => ({ sessions: state.sessions })),
}));

vi.mock("~/lib/admin-api", () => ({
  adminMoveSession: vi.fn(async (input: { confirm: boolean }) => {
    if (input.confirm) throw new Error("not used");
    return {
      dry_run: true,
      from: { project: "proj-1", workspace: "ws-1" },
      session_moved: true,
      summary: { handoffs: 1, observations: 3, page_versions_moved: 1 },
      to: { project: "beta", workspace: "ws-1" },
    };
  }),
  adminPendingWrites: vi.fn(async () => []),
  adminPurgeSession: vi.fn(async () => {
    throw new Error("not used");
  }),
}));

vi.mock("~/lib/api", () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(message: string, status = 500) {
      super(message);
      this.status = status;
    }
  },
}));

vi.mock("~/lib/auth", () => ({
  isAdminTier: () => true,
  canAdminWrite: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { ScopeSessionsScreen } from "./scope-sessions";

// jsdom não tem ResizeObserver, que a ScrollArea usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

// jsdom não tem IntersectionObserver, que o rastreador de posição do
// @dnd-kit/dom usa durante o arrasto.
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
} as unknown as typeof IntersectionObserver;

// jsdom não implementa elementFromPoint; o Scroller do @dnd-kit/dom o usa.
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () {
  return null;
};

// jsdom (29) não implementa a API de captura de ponteiro; a alça de
// ordenação chama setPointerCapture no pointerdown.
Element.prototype.setPointerCapture ??= function () {};
Element.prototype.releasePointerCapture ??= function () {};
Element.prototype.hasPointerCapture ??= function () {
  return false;
};

// jsdom não tem Web Animations; o @dnd-kit/dom usa getAnimations/animate.
Element.prototype.getAnimations ??= function () {
  return [];
};
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= function () {
  return [];
};
Element.prototype.animate ??= function () {
  return { finished: Promise.resolve(), cancel() {} } as unknown as Animation;
};

const tick = () => new Promise((r) => setTimeout(r, 0));
async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

function mount(screen: () => ReturnType<typeof ScopeSessionsScreen>) {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: 0, retry: false, staleTime: 0 } },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        {screen()}
      </QueryClientProvider>
    ),
    host,
  );
  return { dispose, host };
}

function seedRow(): Record<string, unknown> {
  return {
    agent_kind: "claude-code",
    actor_user: null,
    cwd: "/tmp/x",
    ended_at: "2026-12-17T10:00:00Z",
    observation_count: 1,
    session_id: "aaaaaaaa-0000-0000-0000-000000000000",
    started_at: "2026-12-17T09:00:00Z",
  };
}

const keydown = (element: EventTarget, key: string) => {
  element.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }));
};

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("scope-sessions-include-open: linhas focáveis, Enter/Espaço abrem e Esc fecha devolvendo o foco", () => {
  it("tabindex na linha; Enter abre; Esc fecha e devolve o foco à linha; Espaço reabre", async () => {
    state.sessions = [seedRow()];
    const { dispose, host } = mount(() => (
      <ScopeSessionsScreen onQueryChange={() => {}} project="p" workspace="w" />
    ));
    await flush();

    const row = host.querySelector<HTMLElement>("tbody tr")!;
    expect(row, "linha presente").toBeTruthy();
    expect(row.getAttribute("tabindex"), "a linha é focável (r6b-F7)").toBe("0");

    // Enter na linha abre o painel (dialog modal).
    row.focus();
    keydown(row, "Enter");
    await flush();
    let drawer = document.querySelector<HTMLElement>("[role='dialog']");
    expect(drawer, "Enter abre o painel de observações").toBeTruthy();
    expect(drawer!.getAttribute("aria-modal"), "painel modal").toBe("true");
    // O foco entra no painel (padrão do drawer de /my-sessions).
    expect(drawer!.contains(document.activeElement), "foco dentro do painel").toBe(true);

    // Esc fecha e devolve o foco à linha que abriu (r6b-F8, decisão 6).
    keydown(drawer!, "Escape");
    await flush();
    expect(document.querySelector("[role='dialog']"), "Esc fecha o painel").toBeNull();
    expect(document.activeElement, "foco volta à linha que abriu o painel").toBe(row);

    // Espaço também abre (decisão 6).
    keydown(row, " ");
    await flush();
    drawer = document.querySelector<HTMLElement>("[role='dialog']");
    expect(drawer, "Espaço abre o painel").toBeTruthy();
    dispose();
  });
});

describe("scope-sessions-purge-move: a prévia do Mover é um resumo legível, não JSON cru", () => {
  it("mostra de/para e contagens traduzidos; o JSON fica no quadro recolhido 'Detalhes técnicos'", async () => {
    state.sessions = [seedRow()];
    const { dispose, host } = mount(() => (
      <ScopeSessionsScreen onQueryChange={() => {}} project="p" workspace="w" />
    ));
    await flush();

    // Abre o painel pela linha.
    const row = host.querySelector<HTMLElement>("tbody tr")!;
    keydown(row, "Enter");
    await flush();
    const drawer = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(drawer, "painel aberto").toBeTruthy();

    // Digita o projeto destino (Setter nativo + evento: caminho do jsdom).
    const dest = Array.from(drawer.querySelectorAll("input")).find(
      (input) => input.getAttribute("placeholder") === "Destination project",
    );
    expect(dest, "campo de projeto destino").toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(dest, "beta");
    dest!.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();

    // Pré-visualiza (dry-run).
    const preview = Array.from(drawer.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Preview move"),
    );
    expect(preview, "botão de prévia").toBeTruthy();
    expect((preview as HTMLButtonElement).disabled, "habilitado com o destino digitado").toBe(false);
    preview!.click();
    await flush();

    // Resumo legível: de/para e contagens (r3-F8).
    const text = host.textContent ?? "";
    expect(text, "de → para").toContain("ws-1/proj-1 → ws-1/beta");
    expect(text, "contagem de observações").toContain("3 observations");
    expect(text, "contagem de handoffs").toContain("1 handoffs");
    expect(text, "contagem de versões de página").toContain("1 page versions");

    // O JSON só dentro do collapsible "Technical details".
    const trigger = Array.from(drawer.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Technical details"),
    );
    const details = trigger?.closest('[data-slot="collapsible"]');
    expect(trigger, "gatilho de detalhes técnicos").toBeTruthy();
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    expect(details, "collapsible de detalhes técnicos").toBeTruthy();
    const pre = details?.querySelector("pre");
    expect(pre, "JSON dentro do collapsible").toBeTruthy();
    expect(pre?.textContent).toContain("dry_run");
    // Fora do collapsible não há JSON cru: nenhum outro <pre> na tela.
    const presOutside = Array.from(host.querySelectorAll("pre")).filter(
      (element) => !details?.contains(element),
    );
    expect(presOutside.length, "nenhum JSON cru fora do collapsible").toBe(0);
    dispose();
  });
});