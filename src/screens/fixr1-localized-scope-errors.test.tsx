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

// B-F6 (revisão B): os sítios de erro cru que o brief nomeia recebem o
// mapeamento (`engineErrorText`) e um teste por sítio nomeado provam a
// localização — o mutante do achado (voltar ao texto cru) precisa falhar:
//
// - `scope-sessions` (r6b-F5): o catch do Mover/Purgar (`SessionOps.fail`) e
//   o `QueryError` da tela; a recusa sai localizada no `ConfirmDialog`;
// - `ConfirmNameDialog`: a falha do delete (workspace, página, usuário,
//   credencial) sai localizada no `role="alert"` do diálogo.
//
// Os demais sítios da varredura (workspaces, server-overview, audit,
// sessions-by-agent, users, access, my-sessions, user-overview, compact-job,
// graph, scope-wiki, ui-bits) são a mesma troca de uma linha para
// `engineErrorText` — aplicadas no mesmo commit; o grep + typecheck do gate
// cobrem a troca mecânica e este arquivo cobre os sítios de comportamento.

const state = vi.hoisted(() => ({
  purgeError: null as unknown,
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
    if (state.purgeError) throw state.purgeError;
  }),
}));

vi.mock("~/lib/api", () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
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

import { ApiError } from "~/lib/api";
import { switchLocale } from "~/lib/i18n";

import { ConfirmNameDialog } from "~/components/confirm-name-dialog";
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

afterEach(() => {
  document.body.innerHTML = "";
  state.purgeError = null;
  state.sessions = [];
  switchLocale("en");
  vi.clearAllMocks();
});

describe("B-F6: as recusas nomeadas saem localizadas", () => {
  it("scope-sessions (r6b-F5): a recusa do Purgar sai localizada no diálogo", async () => {
    switchLocale("pt-BR");
    state.purgeError = new ApiError(403, "admin operation is root-only in multi-user mode");
    state.sessions = [
      {
        agent_kind: "claude-code",
        actor_user: null,
        cwd: "/tmp/x",
        ended_at: "2026-12-17T10:00:00Z",
        observation_count: 1,
        session_id: "aaaaaaaa-0000-0000-0000-000000000000",
        started_at: "2026-12-17T09:00:00Z",
      },
    ];
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: 0, retry: false, staleTime: 0 } },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(
      () => (
        <QueryClientProvider client={client}>
          <ScopeSessionsScreen onQueryChange={() => {}} project="p" workspace="w" />
        </QueryClientProvider>
      ),
      host,
    );
    await flush();

    // Abre o painel pela linha e dispara o Purgar (o diálogo de confirmação).
    const row = host.querySelector<HTMLElement>("tbody tr")!;
    row.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
    await flush();
    const drawer = document.querySelector<HTMLElement>("[role='dialog']")!;
    expect(drawer, "painel aberto").toBeTruthy();
    const purgeButton = Array.from(drawer.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Purgar sessão"),
    );
    expect(purgeButton, "botão de Purgar no painel").toBeTruthy();
    purgeButton!.click();
    await flush();

    // Confirma no diálogo: a ação falha com a recusa root-only.
    const confirmDialog = Array.from(document.querySelectorAll<HTMLElement>("[role='dialog']")).find(
      (dialog) => /Purge session|Purgar sessão/.test(
        dialog.querySelector('[data-slot="dialog-title"]')?.textContent ?? "",
      ),
    )!;
    expect(confirmDialog, "diálogo de confirmação aberto").toBeTruthy();
    const confirmButton = Array.from(confirmDialog.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Purgar sessão"),
    );
    expect(confirmButton, "botão de confirmar no diálogo").toBeTruthy();
    confirmButton!.click();
    await flush();

    // O erro exibido é o do catálogo, não o inglês cru do engine.
    expect(confirmDialog.textContent).toContain(
      "Operação administrativa somente para root no modo multiusuário.",
    );
    expect(document.body.textContent).not.toContain("root-only in multi-user mode");
  });

  it("ConfirmNameDialog: a falha do delete sai localizada no alerta", async () => {
    switchLocale("pt-BR");
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(
      () => (
        <ConfirmNameDialog
          body="Apaga o workspace e tudo nele."
          confirmLabel="Apagar workspace"
          destructive
          title="Apagar workspace"
          target="ws-antigo"
          onClose={() => {}}
          onConfirm={async () => {
            throw new ApiError(403, "admin operation is root-only in multi-user mode");
          }}
        />
      ),
      host,
    );
    await flush();

    const dialog = document.querySelector<HTMLElement>("[role='dialog']")!;
    expect(dialog, "diálogo aberto").toBeTruthy();
    // Digita o nome exato (o botão só habilita com o alvo igual).
    const input = dialog.querySelector("input")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, "ws-antigo");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    const confirm = Array.from(dialog.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Apagar workspace"),
    );
    expect(confirm, "botão de confirmar habilitado com o nome digitado").toBeTruthy();
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    confirm!.click();
    await flush();

    const alert = dialog.querySelector('[role="alert"]');
    expect(alert, "o alerta de erro existe").not.toBeNull();
    expect(alert?.textContent).toContain(
      "Operação administrativa somente para root no modo multiusuário.",
    );
    expect(document.body.textContent).not.toContain("root-only in multi-user mode");
  });
});