import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { switchLocale } from "~/lib/i18n";

// Regressões do grupo 4 do brief A2 — controles da barra:
//
// - handoffs: um único controle "Estado" com rótulos traduzidos; a faceta
//   derivada (valores crus open/expired) saiu (r1-F13, r6b-F9, J11-F10).
// - messages: a faceta ganha o rótulo do que filtra de fato ("Estado", não
//   "Assunto") com opções traduzidas (r2-F3); a coluna de ações ganha o nome
//   acessível "Ações" visualmente oculto e fica fora do seletor (r1-F5).
// - audit: faceta sem opções não aparece — o "Confiança" de Contaminação não
//   abre vazio (J2-F4).
// - tamanho: o limite da barra é o teto da busca no servidor — rótulo
//   "Carregar até" (decisão 5); o rodapé continua a paginação local.
//
// O mutante deste grupo é a faceta derivada do estado de handoffs voltar (ou
// a faceta de messages reclassificar como "Assunto"): a contagem de controles
// "Estado" / o rótulo do facet falha.

const state = vi.hoisted(() => ({
  contamination: [] as Array<Record<string, unknown>>,
  handoffs: [] as Array<Record<string, unknown>>,
  messages: [] as Array<Record<string, unknown>>,
}));

vi.mock("~/lib/scope-api", () => ({
  HANDOFF_STATES: ["open", "accepted", "expired"],
  labelIdentityKey: (value: string | null | undefined) => value ?? "",
  listHandoffs: vi.fn(async () => ({ handoffs: state.handoffs })),
}));

vi.mock("~/lib/admin-api", () => ({
  adminAuditContamination: vi.fn(async () => ({ findings: state.contamination })),
  adminAuditLog: vi.fn(async () => []),
  adminCancelMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminCurator: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminExpireHandoffs: vi.fn(async () => ({ expired: 0 })),
  adminLint: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminMessages: vi.fn(async () => state.messages),
  adminPendingWrites: vi.fn(async () => []),
  adminPopMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminProjects: vi.fn(async () => []),
  adminSendMessage: vi.fn(async () => {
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
  canMutate: () => true,
  isAdminTier: () => true,
  canAdminWrite: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { AuditScreen } from "./audit";
import { ScopeHandoffsScreen } from "./scope-handoffs";
import { ScopeMessagesScreen } from "./scope-messages";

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

function mount(screen: () => ReturnType<typeof AuditScreen>) {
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

const toolbar = (host: HTMLElement) => host.querySelector('[role="toolbar"]')!;

const toolbarButtons = (host: HTMLElement) =>
  Array.from(toolbar(host).querySelectorAll("button"));

function rowCount(host: HTMLElement) {
  return host.querySelectorAll("tbody tr").length;
}

/** Abre o popover do gatilho cujo texto contém `label` e devolve o painel. */
async function openPopover(host: HTMLElement, label: string) {
  const trigger = toolbarButtons(host).find((b) => b.textContent?.includes(label));
  expect(trigger, `gatilho ${label}`).toBeTruthy();
  trigger!.click();
  await flush();
  const popover = document.querySelector('[data-slot="popover-content"]')!;
  expect(popover, "popover aberto").toBeTruthy();
  return popover;
}

const optionLabels = (popover: Element) =>
  Array.from(popover.querySelectorAll("button")).map((b) => b.textContent?.trim() ?? "");

afterEach(() => {
  document.body.innerHTML = "";
  switchLocale("en");
  vi.clearAllMocks();
});

describe("scope/scope-handoffs-empty-filter: um único controle Estado, traduzido, e o limite 'Carregar até'", () => {
  it("a barra tem um só controle de Estado e as opções saem traduzidas", async () => {
    switchLocale("pt-BR");
    state.handoffs = [
      {
        accepted_at: null,
        accepted_by: null,
        agent: "pi",
        at: "2026-12-17T10:00:00Z",
        files_touched: [],
        id: "h-1",
        owner: "user:x",
        redacted: false,
        state: "open",
        summary: "resumo um",
      },
      {
        accepted_at: null,
        accepted_by: null,
        agent: "pi",
        at: "2026-12-17T11:00:00Z",
        files_touched: [],
        id: "h-2",
        owner: "user:x",
        redacted: false,
        state: "expired",
        summary: "resumo dois",
      },
    ];
    const { dispose, host } = mount(() => (
      <ScopeHandoffsScreen onQueryChange={() => {}} project="p" workspace="w" />
    ));
    await flush();

    // Um único controle "Estado" na barra (r1-F13/r6b-F9/J11-F10): antes
    // havia dois — o ChoiceFilter traduzido e a faceta derivada com valores
    // crus.
    const stateControls = toolbarButtons(host).filter((b) =>
      b.textContent?.includes("Estado"),
    );
    expect(stateControls.length, "um único controle de Estado").toBe(1);

    // As opções do controle único são as traduzidas — não os valores crus.
    const popover = await openPopover(host, "Estado");
    expect(optionLabels(popover).sort()).toEqual(["aberto", "aceito", "expirado", "todos"]);
    expect(
      optionLabels(popover).some((label) => label === "open" || label === "expired"),
      "valores crus não aparecem",
    ).toBe(false);
    dispose();
  });

  it("o limite da barra é o teto do servidor: rótulo 'Carregar até' (decisão 5)", async () => {
    switchLocale("pt-BR");
    state.handoffs = [
      {
        accepted_at: null,
        accepted_by: null,
        agent: "pi",
        at: "2026-12-17T10:00:00Z",
        files_touched: [],
        id: "h-1",
        owner: "user:x",
        redacted: false,
        state: "open",
        summary: "resumo",
      },
    ];
    const { dispose, host } = mount(() => (
      <ScopeHandoffsScreen onQueryChange={() => {}} project="p" workspace="w" />
    ));
    await flush();
    expect(
      toolbarButtons(host).some((b) => b.textContent?.includes("Carregar até")),
      "rótulo 'Carregar até' no limite da barra",
    ).toBe(true);
    expect(
      toolbarButtons(host).some((b) => b.textContent?.trim() === "limite"),
      "o rótulo antigo 'limite' saiu",
    ).toBe(false);
    // O rodapé continua existindo: é a paginação LOCAL, independente do
    // limite da barra (r1-F7/r6b-F10: um não mexe no outro).
    expect(host.querySelector("table"), "a grade continua montada").toBeTruthy();
    expect(host.textContent).toContain("Página 1 de 1");
    dispose();
  });
});

describe("scope/scope-messages-inbox-outbox: facet de estado rotulado e coluna de ações nomeada", () => {
  it("a faceta rotula o que filtra (Estado) com opções traduzidas e filtra de fato", async () => {
    switchLocale("pt-BR");
    state.messages = [
      {
        body: "corpo um",
        created_at: "2026-12-17T10:00:00Z",
        from_agent: "pi",
        from_owner_user: null,
        from_project_id: "p",
        from_workspace_id: "w",
        id: "m-1",
        state: "pending",
        subject: "assunto um",
      },
      {
        body: "corpo dois",
        created_at: "2026-12-17T11:00:00Z",
        from_agent: "pi",
        from_owner_user: null,
        from_project_id: "p",
        from_workspace_id: "w",
        id: "m-2",
        state: "cancelled",
        subject: "assunto dois",
      },
    ];
    const { dispose, host } = mount(() => (
      <ScopeMessagesScreen
        onQueryChange={() => {}}
        onTabChange={() => {}}
        project="p"
        workspace="w"
      />
    ));
    await flush();

    // A faceta que filtra por estado ganha o rótulo do que filtra (r2-F3):
    // "Estado", não "Assunto" — e as opções saem traduzidas.
    const popover = await openPopover(host, "Estado");
    expect(optionLabels(popover).sort()).toEqual(["cancelada", "pendente"]);

    // Filtrar por "cancelada" deixa só a linha cancelada.
    const cancel = Array.from(popover.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "cancelada",
    );
    expect(cancel, "opção cancelada").toBeTruthy();
    cancel!.click();
    await flush();
    expect(rowCount(host), "o filtro de estado filtra as linhas").toBe(1);
    expect(host.querySelector("tbody")?.textContent).toContain("corpo dois");
    dispose();
  });

  it("a coluna de ações tem nome acessível 'Ações' oculto e fica fora do seletor (r1-F5)", async () => {
    state.messages = [
      {
        body: "corpo",
        created_at: "2026-12-17T10:00:00Z",
        from_agent: "pi",
        from_owner_user: null,
        from_project_id: "p",
        from_workspace_id: "w",
        id: "m-1",
        state: "pending",
        subject: "assunto",
      },
    ];
    const { dispose, host } = mount(() => (
      <ScopeMessagesScreen
        onQueryChange={() => {}}
        onTabChange={() => {}}
        project="p"
        workspace="w"
      />
    ));
    await flush();

    // Nome acessível na coluna de ações, visualmente oculto (sr-only).
    const headers = Array.from(host.querySelectorAll("th"));
    const actionsHeader = headers.find((th) =>
      Array.from(th.querySelectorAll(".sr-only")).some((span) => span.textContent === "Actions"),
    );
    expect(actionsHeader, "th da coluna de ações com nome 'Actions'").toBeTruthy();
    expect(
      actionsHeader!.querySelector(".sr-only")?.className.includes("sr-only"),
      "nome visualmente oculto",
    ).toBe(true);
    // Nenhum th visível fica sem nome (o defeito era o th vazio).
    for (const th of headers) {
      expect(
        th.textContent?.trim().length ?? 0,
        "todo th tem conteúdo (visível ou sr-only)",
      ).toBeGreaterThan(0);
    }

    // Fora do seletor de colunas (hideable: false).
    const popover = await openPopover(host, "Columns");
    expect(optionLabels(popover).sort()).toEqual(["Body", "Subject"]);
    dispose();
  });
});

describe("admin/audit-log-and-tabs: faceta sem opções não aparece (J2-F4)", () => {
  it("Contaminação sem achados não mostra 'Confidence'; com achados, mostra", async () => {
    state.contamination = [];
    const empty = mount(() => <AuditScreen />);
    await flush();
    expect(
      toolbarButtons(empty.host).some((b) => b.textContent?.includes("Confidence")),
      "sem opções a faceta não aparece",
    ).toBe(false);
    empty.dispose();

    state.contamination = [
      {
        check: "bucket",
        confidence: "high",
        cwd: null,
        entity_id: "e-1",
        entity_kind: "page",
        landed_project: "proj",
        landed_workspace: "ws",
      },
    ];
    const filled = mount(() => <AuditScreen />);
    await flush();
    expect(
      toolbarButtons(filled.host).some((b) => b.textContent?.includes("Confidence")),
      "com opções a faceta aparece",
    ).toBe(true);
    filled.dispose();
  });
});