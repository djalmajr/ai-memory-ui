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

// A-F3 (revisão A, sonda "Esc no confirm"): o Esc do `ConfirmDialog` de
// Purgar/Mover — num Portal DENTRO do painel de observações — não pode fechar
// o painel junto. A sonda da revisão vira teste aqui:
//
// 1. abre o painel pela linha (Enter);
// 2. abre o diálogo de Purgar a partir do painel (dois diálogos abertos);
// 3. Esc no diálogo: o diálogo fecha e o painel CONTINUA aberto (o destino
//    digitado não se perde);
// 4. controle: Esc direto no painel ainda fecha o painel.
//
// Mecanismos da correção (os dois, juntos, são o mecanismo do achado): o
// `stopPropagation` do Esc no `ConfirmDialog` e a checagem
// `drawer.contains(event.target)` no handler do painel. Análise de mutante
// (rodada em cópia/árvore, ver relatório): remover os DOIS reproduz a sonda
// (o painel fecha com o Esc do diálogo — este teste falha); remover cada um
// isoladamente NÃO muda o comportamento — o outro compensa (o walk de
// eventos do Solid 2 atravessa o `_$host` do Portal até o handler do painel;
// o `stopPropagation` corta o walk no diálogo, e a checagem de alvo descarta
// o evento de fora). Por isso o mutante do achado reverte o par.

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
  adminMoveSession: vi.fn(async () => {
    throw new Error("not used");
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
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
} as unknown as typeof IntersectionObserver;
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () {
  return null;
};
Element.prototype.setPointerCapture ??= function () {};
Element.prototype.releasePointerCapture ??= function () {};
Element.prototype.hasPointerCapture ??= function () {
  return false;
};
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

describe("A-F3: o Esc do ConfirmDialog dentro do painel não fecha o painel", () => {
  it("Esc no diálogo de Purgar fecha só o diálogo; o painel continua aberto", async () => {
    state.sessions = [seedRow()];
    const { dispose, host } = mount(() => (
      <ScopeSessionsScreen onQueryChange={() => {}} project="p" workspace="w" />
    ));
    await flush();

    // Abre o painel pela linha.
    const row = host.querySelector<HTMLElement>("tbody tr")!;
    keydown(row, "Enter");
    await flush();
    const drawer = document.querySelector<HTMLElement>("[role='dialog']");
    expect(drawer, "painel aberto").toBeTruthy();

    // Abre o diálogo de Purgar a partir do painel (SessionOps dentro do aside).
    const purgeButton = Array.from(drawer!.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Purge session"),
    );
    expect(purgeButton, "botão de Purgar no painel").toBeTruthy();
    purgeButton!.click();
    await flush();

    const dialogs = Array.from(document.querySelectorAll<HTMLElement>("[role='dialog']"));
    expect(dialogs.length, "painel + diálogo de confirmação abertos").toBe(2);
    const confirmDialog = dialogs.find((dialog) =>
      /Purge session|Purgar sessão/.test(
        dialog.querySelector('[data-slot="dialog-title"]')?.textContent ?? "",
      ),
    );
    expect(confirmDialog, "o diálogo de confirmação é o portal (fora do DOM do painel)").toBeTruthy();

    // Esc no diálogo: fecha o diálogo…
    keydown(confirmDialog!, "Escape");
    await flush();
    expect(
      document.querySelectorAll<HTMLElement>("[role='dialog']").length,
      "só o painel resta",
    ).toBe(1);
    // …e o painel CONTINUA aberto (a sonda da revisão afirmava o contrário).
    expect(
      document.querySelector<HTMLElement>("[role='dialog']"),
      "o painel não fecha com o Esc do diálogo",
    ).not.toBeNull();

    // Controle: Esc direto no painel ainda fecha o painel.
    keydown(document.querySelector<HTMLElement>("[role='dialog']")!, "Escape");
    await flush();
    expect(document.querySelector("[role='dialog']"), "Esc no painel fecha o painel").toBeNull();
    dispose();
  });
});