import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Fatia C, item 1: as ações `/admin/*` das telas da A são gated por
// `canAdminWrite` (root e anonymous-admin — o engine recusa o perfil `user`
// no modo multiusuário), não por `canMutate` (que inclui `user` e deixava o
// perfil ver controles que o servidor recusa). Um teste por tela:
// scope-handoffs (expirar), scope-messages (enviar), scope-pending (aprovar)
// e scope-ops (ops do escopo) — o perfil `user` não vê; root e
// anonymous-admin veem.
//
// O mock de auth diferencia os gates de propósito: `canMutate` inclui
// `user`, `canAdminWrite`/`isAdminTier` não. Com `canMutate` no lugar do
// gate certo, o teste do `user` falha (os controles aparecem).

const h = vi.hoisted(() => ({
  tier: "user" as string,
}));

const PROPOSAL = {
  confidence: 0.9,
  decided_at: null,
  id: "prop-1",
  kind: "semantic",
  operation: "update",
  project_id: "p-1",
  run_id: "run-1",
  staged_at: 1,
  status: "pending",
  target_path: "notes/proposta.md",
  title: "Proposta de teste",
  workspace_id: "ws-1",
};

vi.mock("~/lib/query", () => ({
  // `enabled` follow: como em produção, consulta desabilitada não tem dados
  // (o perfil `user` não carrega as listas admin das telas de escopo).
  useQuery: (factory: () => { enabled?: boolean; queryKey: unknown[] }) => {
    const cfg = factory();
    const key = (cfg.queryKey ?? []) as string[];
    const base = {
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
    if (cfg.enabled === false) return { ...base, data: undefined };
    if (key[0] === "api" && key[1] === "handoffs") return { ...base, data: { handoffs: [] } };
    if (key[0] === "api" && key[1] === "sessions") return { ...base, data: { sessions: [] } };
    if (key[0] === "admin" && key[1] === "messages") return { ...base, data: [] };
    if (key[0] === "admin" && key[1] === "pending-writes") {
      return { ...base, data: [PROPOSAL] };
    }
    return { ...base, data: undefined };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/scope-api", () => ({
  HANDOFF_STATES: ["open", "accepted", "expired"],
  labelIdentityKey: (value: string | null | undefined) => value ?? "",
  listHandoffs: vi.fn(async () => ({ handoffs: [] })),
  listSessions: vi.fn(async () => ({ sessions: [] })),
}));

vi.mock("~/lib/admin-api", () => ({
  adminApprovePendingWrite: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminAutoImprove: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminCancelMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminEmbed: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminExpireHandoffs: vi.fn(async () => ({ expired: 0 })),
  adminForgetSweep: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminLint: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminMessages: vi.fn(async () => []),
  adminPendingWrite: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminPendingWriteDiff: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminPendingWrites: vi.fn(async () => [PROPOSAL]),
  adminPopMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminRejectPendingWrite: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminSendMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
}));

vi.mock("~/lib/api", () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.name = "ApiError";
      this.status = status;
    }
  },
}));

// `canMutate` inclui `user`; `canAdminWrite`/`isAdminTier` não. O gate certo
// da tela decide o que o perfil `user` vê.
vi.mock("~/lib/auth", () => ({
  canAdminWrite: (current: string) => current === "root" || current === "anonymous-admin",
  canMutate: (current: string) =>
    current === "root" || current === "user" || current === "anonymous-admin",
  isAdminTier: (current: string) => current === "root" || current === "anonymous-admin",
  tier: () => h.tier,
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { ScopeHandoffsScreen } from "./scope-handoffs";
import { ScopeMessagesScreen } from "./scope-messages";
import { ScopeOpsScreen } from "./scope-ops";
import { ScopePendingScreen } from "./scope-pending";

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

async function mount(make: () => ReturnType<typeof ScopeHandoffsScreen>) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(make, host);
  await flush();
  return { dispose, host };
}

const buttonsByText = (text: string) =>
  Array.from(document.querySelectorAll("button")).filter(
    (button) => (button.textContent ?? "").trim() === text,
  );

afterEach(() => {
  document.body.innerHTML = "";
  h.tier = "user";
  vi.clearAllMocks();
});

describe("scope-handoff-expire: o perfil user não vê as ações /admin/* das telas da A e root e anonymous-admin veem", () => {
  it("handoffs: a seção Expirar some do user e volta ao anonymous-admin e ao root", async () => {
    h.tier = "user";
    let mounted = await mount(() => (
      <ScopeHandoffsScreen project="e2e-proj" workspace="e2e-ws" />
    ));
    expect(
      mounted.host.textContent?.includes("Expire open handoffs"),
      "user não vê a seção Expirar handoffs",
    ).toBe(false);
    mounted.dispose();

    document.body.innerHTML = "";
    h.tier = "anonymous-admin";
    mounted = await mount(() => <ScopeHandoffsScreen project="e2e-proj" workspace="e2e-ws" />);
    expect(
      mounted.host.textContent?.includes("Expire open handoffs"),
      "anonymous-admin vê a seção Expirar (o engine só recusa o user no multiusuário)",
    ).toBe(true);
    mounted.dispose();

    document.body.innerHTML = "";
    h.tier = "root";
    mounted = await mount(() => <ScopeHandoffsScreen project="e2e-proj" workspace="e2e-ws" />);
    expect(
      mounted.host.textContent?.includes("Expire open handoffs"),
      "root vê a seção Expirar",
    ).toBe(true);
    mounted.dispose();
  });

  it("messages: o formulário de envio some do user e volta ao anonymous-admin e ao root", async () => {
    h.tier = "user";
    let mounted = await mount(() => (
      <ScopeMessagesScreen project="e2e-proj" workspace="e2e-ws" />
    ));
    expect(
      buttonsByText("Send").length,
      "user não vê o botão Enviar (o engine recusa /admin/messages para o user)",
    ).toBe(0);
    mounted.dispose();

    document.body.innerHTML = "";
    h.tier = "anonymous-admin";
    mounted = await mount(() => <ScopeMessagesScreen project="e2e-proj" workspace="e2e-ws" />);
    expect(
      buttonsByText("Send").length,
      "anonymous-admin vê o formulário de envio",
    ).toBe(1);
    mounted.dispose();

    document.body.innerHTML = "";
    h.tier = "root";
    mounted = await mount(() => <ScopeMessagesScreen project="e2e-proj" workspace="e2e-ws" />);
    expect(buttonsByText("Send").length, "root vê o formulário de envio").toBe(1);
    mounted.dispose();
  });

  it("pending: o user não vê aprovar/rejeitar; root e anonymous-admin veem o cartão com Aprovar habilitado", async () => {
    h.tier = "user";
    let mounted = await mount(() => (
      <ScopePendingScreen project="e2e-proj" workspace="e2e-ws" />
    ));
    expect(
      buttonsByText("Approve").length,
      "user não vê o Aprovar (a tela inteira é admin-only)",
    ).toBe(0);
    expect(
      mounted.host.textContent?.includes("Pending writes require Admin capability."),
      "user vê o estado admin-only",
    ).toBe(true);
    mounted.dispose();

    for (const tier of ["anonymous-admin", "root"]) {
      document.body.innerHTML = "";
      h.tier = tier;
      mounted = await mount(() => <ScopePendingScreen project="e2e-proj" workspace="e2e-ws" />);
      const row = Array.from(document.querySelectorAll("tr")).find((candidate) =>
        candidate.textContent?.includes("Proposta de teste"),
      );
      expect(row, `${tier}: linha da proposta`).toBeTruthy();
      row!.click();
      await flush();
      const approve = buttonsByText("Approve");
      expect(approve.length, `${tier}: botão Aprovar do cartão`).toBeGreaterThan(0);
      expect(
        approve.every((button) => !button.disabled),
        `${tier}: Aprovar habilitado (canAdminWrite)`,
      ).toBe(true);
      mounted.dispose();
    }
  });

  it("ops: o user não vê as operações; root e anonymous-admin veem Executar habilitado", async () => {
    h.tier = "user";
    let mounted = await mount(() => <ScopeOpsScreen project="e2e-proj" workspace="e2e-ws" />);
    expect(buttonsByText("Run").length, "user não vê Executar").toBe(0);
    expect(
      mounted.host.textContent?.includes("Project operations require Admin capability."),
      "user vê o estado admin-only",
    ).toBe(true);
    mounted.dispose();

    for (const tier of ["anonymous-admin", "root"]) {
      document.body.innerHTML = "";
      h.tier = tier;
      mounted = await mount(() => <ScopeOpsScreen project="e2e-proj" workspace="e2e-ws" />);
      const run = buttonsByText("Run");
      expect(run.length, `${tier}: botões Executar`).toBeGreaterThan(0);
      expect(
        run.some((button) => !button.disabled),
        `${tier}: ao menos um Executar habilitado (canAdminWrite)`,
      ).toBe(true);
      mounted.dispose();
    }
  });
});