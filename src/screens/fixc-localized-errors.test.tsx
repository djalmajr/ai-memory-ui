import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Fatia C, item 2: as recusas do engine nas telas da A chegam localizadas
// (`engineErrorText`/`EngineError` de `~/lib/engine-errors`), não em inglês
// cru — os sítios que a varredura da B2 listou e ficaram de fora por posse
// (scope-handoffs, scope-messages, scope-pending, scope-ops). Uma tela por
// teste, um mecanismo por tela:
//
// - scope-ops: o slot JSX renderiza o `EngineError` — erro desconhecido
//   (ApiError 503 "embedder not configured on server") vira a mensagem do
//   catálogo + o texto original no quadro recolhido (o diagnóstico não se perde);
// - scope-handoffs/messages/pending: os slots de string (diálogos e alertas)
//   recebem `engineErrorText` — a recusa root-only vira a mensagem do
//   catálogo no idioma ativo.

const h = vi.hoisted(() => ({
  tier: "root" as string,
}));

vi.mock("~/lib/query", () => ({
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
    if (key[0] === "api" && key[1] === "handoffs") {
      // A consulta "open-own" do expire precisa de um handoff aberto do
      // dono para o botão habilitar (a lista geral fica vazia).
      if (key.includes("open-own")) {
        return {
          ...base,
          data: {
            handoffs: [
              {
                accepted_at: null,
                accepted_by: null,
                agent: "claude-code",
                at: "2026-12-17T10:00:00Z",
                files_touched: [],
                id: "h-open",
                owner: "user:root",
                redacted: false,
                state: "open",
              },
            ],
          },
        };
      }
      return { ...base, data: { handoffs: [] } };
    }
    if (key[0] === "api" && key[1] === "sessions") return { ...base, data: { sessions: [] } };
    if (key[0] === "admin" && key[1] === "messages") return { ...base, data: [] };
    if (key[0] === "admin" && key[1] === "pending-writes") {
      return {
        ...base,
        data: [
          {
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
          },
        ],
      };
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
  adminExpireHandoffs: vi.fn(async () => {
    throw new Error("not used");
  }),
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
  adminPendingWrites: vi.fn(async () => []),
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
  // Mesma assinatura do ApiError real (status, message).
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.name = "ApiError";
      this.status = status;
    }
  },
}));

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

import { adminApprovePendingWrite, adminEmbed, adminExpireHandoffs, adminSendMessage } from "~/lib/admin-api";
import { ApiError } from "~/lib/api";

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

const buttonsByText = (root: ParentNode, text: string) =>
  Array.from(root.querySelectorAll("button")).filter(
    (button) => (button.textContent ?? "").trim() === text,
  );

const sectionByTitle = (title: string) =>
  Array.from(document.querySelectorAll("section")).find(
    (section) => section.querySelector("h2")?.textContent?.trim() === title,
  );

afterEach(() => {
  document.body.innerHTML = "";
  h.tier = "root";
  vi.clearAllMocks();
});

describe("scope-ops-actions: as recusas do engine saem localizadas nas telas da A", () => {
  it("scope-ops: o 503 do embedder vira mensagem do catálogo + original no quadro recolhido", async () => {
    vi.mocked(adminEmbed).mockRejectedValueOnce(
      new ApiError(503, "embedder not configured on server"),
    );
    const { dispose } = await mount(() => (
      <ScopeOpsScreen project="e2e-proj" workspace="e2e-ws" />
    ));

    const embedCard = sectionByTitle("Embed");
    expect(embedCard, "cartão Embed").toBeTruthy();
    buttonsByText(embedCard!, "Run")[0]!.click();
    await flush();

    const alert = embedCard!.querySelector('[role="alert"]');
    expect(alert, "alerta do cartão Embed").toBeTruthy();
    expect(
      alert!.textContent?.includes("The server rejected the operation."),
      "mensagem mapeada do catálogo (erro desconhecido de ApiError)",
    ).toBe(true);
    const trigger = buttonsByText(alert!, "Original server message")[0];
    const details = trigger?.closest('[data-slot="collapsible"]');
    expect(trigger, "gatilho de detalhes do erro").toBeTruthy();
    expect(details, "texto original preservado no collapsible").toBeTruthy();
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    expect(
      details!.querySelector("pre")?.textContent,
      "o 503 cru continua acessível ao operador",
    ).toContain("embedder not configured on server");
    dispose();
  });

  it("scope-handoffs: a recusa root-only do expire vira mensagem do catálogo no diálogo", async () => {
    vi.mocked(adminExpireHandoffs).mockRejectedValueOnce(
      new ApiError(403, "admin operation is root-only in multi-user mode"),
    );
    const { dispose } = await mount(() => (
      <ScopeHandoffsScreen project="e2e-proj" workspace="e2e-ws" />
    ));

    buttonsByText(document, "Run")[0]!.click();
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog, "diálogo de expirar").toBeTruthy();
    buttonsByText(dialog!, "Expire them")[0]!.click();
    await flush();

    expect(
      dialog!.textContent?.includes("Admin operation is root-only in multi-user mode."),
      "a recusa sai com a mensagem do catálogo, não o inglês cru",
    ).toBe(true);
    dispose();
  });

  it("scope-messages: a recusa root-only do envio vira mensagem do catálogo no alerta", async () => {
    vi.mocked(adminSendMessage).mockRejectedValueOnce(
      new ApiError(403, "admin operation is root-only in multi-user mode"),
    );
    const { dispose, host } = await mount(() => (
      <ScopeMessagesScreen project="e2e-proj" workspace="e2e-ws" />
    ));

    const inputs = Array.from(host.querySelectorAll("input"));
    const workspace = inputs.find((input) => input.getAttribute("placeholder") === "To workspace");
    const project = inputs.find((input) => input.getAttribute("placeholder") === "To project");
    const body = host.querySelector("textarea");
    expect(workspace && project && body, "formulário de envio").toBeTruthy();
    workspace!.value = "e2e-ws";
    workspace!.dispatchEvent(new Event("input", { bubbles: true }));
    project!.value = "e2e-other";
    project!.dispatchEvent(new Event("input", { bubbles: true }));
    body!.value = "corpo";
    body!.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    buttonsByText(host, "Send")[0]!.click();
    await flush();

    const alert = host.querySelector('[role="alert"]');
    expect(alert, "alerta do envio").toBeTruthy();
    expect(
      alert!.textContent?.includes("Admin operation is root-only in multi-user mode."),
      "a recusa sai com a mensagem do catálogo, não o inglês cru",
    ).toBe(true);
    dispose();
  });

  it("scope-pending: a recusa root-only do aprovar vira mensagem do catálogo no diálogo", async () => {
    vi.mocked(adminApprovePendingWrite).mockRejectedValueOnce(
      new ApiError(403, "admin operation is root-only in multi-user mode"),
    );
    const { dispose } = await mount(() => (
      <ScopePendingScreen project="e2e-proj" workspace="e2e-ws" />
    ));

    const row = Array.from(document.querySelectorAll("tr")).find((candidate) =>
      candidate.textContent?.includes("Proposta de teste"),
    );
    expect(row, "linha da proposta").toBeTruthy();
    row!.click();
    await flush();
    buttonsByText(document, "Approve")[0]!.click();
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog, "diálogo de aprovação").toBeTruthy();
    buttonsByText(dialog!, "Approve")[0]!.click();
    await flush();

    expect(
      dialog!.textContent?.includes("Admin operation is root-only in multi-user mode."),
      "a recusa sai com a mensagem do catálogo, não o inglês cru",
    ).toBe(true);
    dispose();
  });
});