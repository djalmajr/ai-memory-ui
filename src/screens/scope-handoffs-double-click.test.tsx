import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Revisão F4 (P3): `expire` de `scope-handoffs.tsx` é uma das aplicações do
// `exclusive` que nenhum teste distinguia — e é uma das que encadeiam
// `.then` em `Promise.resolve(expire())` (mutante do review: retirar o
// wrapper deixa o segundo clique no mesmo tick lançar `TypeError:
// undefined.then` dentro do listener do confirm, sem nenhum teste falhar).
// Coberto aqui: duplo clique no confirm no mesmo tick (API única) e o caso
// "segundo clique não lança" (erros de listener capturados na window).

const h = vi.hoisted(() => ({
  expire: vi.fn(async () => ({ expired: 1 })),
}));

vi.mock("~/lib/scope-api", () => ({
  HANDOFF_STATES: ["open", "accepted", "expired"],
  labelIdentityKey: (key: string | null | undefined) => key ?? "—",
  listHandoffs: vi.fn(async (_ws: string, _proj: string, options?: { all_owners?: boolean }) => ({
    // Sem `all_owners`: handoff aberto do próprio chamador (habilita o botão).
    handoffs: options?.all_owners
      ? []
      : [
          {
            agent: "claude-code",
            at: "2026-12-17T10:00:00Z",
            files_touched: [],
            id: "88888888-1111-4222-8333-444444444444",
            owner: "user:e2e-root",
            redacted: false,
            state: "open",
          },
        ],
  })),
}));

vi.mock("~/lib/admin-api", () => ({
  adminExpireHandoffs: h.expire,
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

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

// Captura erros de listener não tratados: sem o wrapper `Promise.resolve`,
// o `.then` da chamada ignorada (`undefined`) estoura no listener do
// confirm e chega aqui como evento `error` na window.
function captureWindowErrors(): { errors: unknown[]; stop: () => void } {
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent) => {
    errors.push(event.error ?? event.message);
  };
  window.addEventListener("error", onError);
  return { errors, stop: () => window.removeEventListener("error", onError) };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("scope-handoffs: duplo clique no confirm do expire (revisão F4)", () => {
  it("expira uma vez só e o segundo clique não lança", async () => {
    const errors = captureWindowErrors();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <QueryClientProvider client={client}>
          <ScopeHandoffsScreen project="alpha" workspace="ws" />
        </QueryClientProvider>
      ),
      host,
    );
    await flush();

    const run = Array.from(document.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Run",
    );
    expect(run, "botão Executar/Run do expire").toBeDefined();
    expect(run!.disabled, "handoff aberto do dono habilita o botão").toBe(false);
    run!.click();
    await flush();

    const dlg = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dlg, "diálogo de confirmação do expire").not.toBeNull();
    const confirm = Array.from(dlg!.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Expire them" && !b.disabled,
    );
    expect(confirm, "botão de confirmar do diálogo").toBeDefined();

    // Dois cliques no MESMO tick: o primeiro alcança `expire` (trava ligada
    // antes do primeiro `await`); o segundo é ignorado — e o
    // `Promise.resolve(...)` do chamador recebe `undefined` sem lançar.
    confirm!.click();
    confirm!.click();
    await flush();

    expect(h.expire, "o expire é único").toHaveBeenCalledTimes(1);
    expect(errors.errors, "o segundo clique não lança (wrapper Promise.resolve)").toEqual([]);
    errors.stop();
    dispose();
  });
});