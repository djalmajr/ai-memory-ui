import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Defeito 5: "Executar" de expirar só habilita com handoff aberto do
// PRÓPRIO usuário (o dono que o engine considera: a lista sem `all_owners`).
// Com "todos os donos" ligado e só handoffs de outros donos, o botão fica
// desabilitado e um texto curto diz por quê.
//
// Usa o `useQuery` real (com QueryClient do teste) para o mock de
// `listHandoffs` despachar pelas OPÇÕES da consulta — assim o teste também
// pega mutante que liga `all_owners` na consulta "open-own".

const h = vi.hoisted(() => ({
  ownOpen: false,
  othersState: "open",
  listHandoffs: vi.fn(async (
    _workspace: string,
    _project: string,
    options?: { all_owners?: boolean; state?: string },
  ) => {
    // Sem `all_owners`: o recorte é por dono do chamador — os handoffs
    // próprios (o que o engine considera "próprio" para o expire).
    if (!options?.all_owners) {
      return {
        handoffs: h.ownOpen
          ? [
              {
                id: "88888888-1111-4222-8333-444444444444",
                agent: "claude-code",
                at: "2026-12-17T10:00:00Z",
                state: "open",
                redacted: false,
                files_touched: [],
                owner: "user:e2e-root",
              },
            ]
          : [],
      };
    }
    // Com `all_owners`: os handoffs de outros donos.
    return {
      handoffs: [
        {
          id: "99999999-1111-4222-8333-444444444444",
          agent: "claude-code",
          at: "2026-12-17T10:00:00Z",
          state: "open",
          redacted: false,
          files_touched: [],
          owner: "user:e2e-common",
        },
      ].map((row) => ({ ...row, state: h.othersState })),
    };
  }),
}));

vi.mock("~/lib/scope-api", () => ({
  HANDOFF_STATES: ["open", "accepted", "expired"],
  labelIdentityKey: (key: string | null | undefined) => key ?? "—",
  listHandoffs: h.listHandoffs,
}));

vi.mock("~/lib/admin-api", () => ({
  adminExpireHandoffs: vi.fn(async () => ({ expired: 0 })),
  adminPendingWrites: vi.fn(async () => []),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  isAdminTier: () => true,
  canAdminWrite: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => null,
  Shell: (props: { children?: JSX.Element }) => <div>{props.children}</div>,
}));

import { ScopeHandoffsScreen } from "./scope-handoffs";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

async function waitFor(cond: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  for (;;) {
    if (cond()) return;
    if (Date.now() >= deadline) throw new Error("waitFor: condição não alcançada");
    await tick();
  }
}

const runButton = () =>
  Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent?.trim() === "Run",
  );

async function renderScreen() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: 0, retry: false, staleTime: 0 } },
  });
  const dispose = render(
    () => (
      <QueryClientProvider client={queryClient}>
        <ScopeHandoffsScreen workspace="ws" project="alpha" />
      </QueryClientProvider>
    ),
    host,
  );
  return dispose;
}

afterEach(() => {
  h.othersState = "open";
  document.body.innerHTML = "";
  h.ownOpen = false;
  h.listHandoffs.mockClear();
  vi.clearAllMocks();
});

describe("Scope handoffs: expirar é por dono do chamador (defeito 5)", () => {
  it("com todos os donos e só handoffs de outros, o botão desabilita e explica", async () => {
    const dispose = await renderScreen();
    await waitFor(() => document.body.textContent?.includes("No handoffs in this scope."));

    // Estado inicial (sem "todos os donos"): lista vazia, botão desligado.
    expect(runButton()!.disabled).toBe(true);
    expect(document.body.textContent).not.toContain("own user");

    // Liga "todos os donos (Root)": os handoffs de outros donos aparecem.
    const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkbox, "checkbox de todos os donos não encontrado").toBeTruthy();
    checkbox.click();
    await waitFor(() => document.body.textContent?.includes("claude-code"));

    expect(document.body.textContent).not.toContain("No handoffs in this scope.");
    // O botão só habilita com handoff aberto do próprio usuário — que o
    // engine não deixaria expirar; o texto curto diz por quê.
    expect(runButton()!.disabled).toBe(true);
    expect(document.body.textContent).toContain(
      "The engine only expires handoffs owned by your own user",
    );
    dispose();
  });

  it("com todos os donos e nenhum handoff aberto de ninguém, não há aviso de outros donos", async () => {
    h.othersState = "accepted";
    const dispose = await renderScreen();
    await waitFor(() => document.body.textContent?.includes("No handoffs in this scope."));

    const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    checkbox.click();
    await waitFor(() => document.body.textContent?.includes("claude-code"));

    expect(runButton()!.disabled).toBe(true);
    expect(document.body.textContent).not.toContain(
      "The engine only expires handoffs owned by your own user",
    );
    dispose();
  });

  it("com handoff aberto do próprio usuário, o botão habilita e não há aviso", async () => {
    h.ownOpen = true;
    const dispose = await renderScreen();
    // O botão habilita quando a consulta "open-own" responde com handoff
    // próprio — esperar a consulta, não só o botão existir.
    await waitFor(() => runButton() !== undefined && !runButton()!.disabled);

    expect(runButton()!.disabled).toBe(false);
    expect(document.body.textContent).not.toContain(
      "The engine only expires handoffs owned by your own user",
    );
    dispose();
  });
});