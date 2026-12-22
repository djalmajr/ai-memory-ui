import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import type { StatusReport } from "~/lib/admin-types";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// Regressões do grupo 2 do brief A2 — período e aba na URL:
//
// - `?period=` em `/sessions` (admin/sessions-by-agent-period; J7-F6/J7-F7):
//   o seletor lê o parâmetro (prop `period`) e o espelha via `onPeriodChange`
//   (a rota escreve com `replace`; o default 7 não vai para a URL).
// - `?tab=` no `/config` (admin/config-general-derived-tabs; J4-F6) e no
//   `/messages` do escopo (scope/scope-messages-inbox-outbox; r2-F5).
//
// O mutante deste grupo é a tela deixar de sincronizar o controle com a
// prop/callback: o trigger selecionado não reflete a URL (ou o clique não
// anuncia) e o teste falha.

const state = vi.hoisted(() => ({
  messages: [] as Array<Record<string, unknown>>,
  projects: [] as Array<Record<string, unknown>>,
  sessionsByAgent: [] as Array<Record<string, unknown>>,
}));

function statusFixture(): StatusReport {
  return {
    bind: "127.0.0.1:1",
    counts: { observations: 4, pages_all: 2, pages_latest: 1, sessions: 3 },
    data_dir: "/tmp/data",
    db_path: "/tmp/data/db",
    derived: {},
    providers: { embedding: {}, llm: {} },
    storage: null,
    version: "test",
  } as unknown as StatusReport;
}

vi.mock("~/lib/admin-api", () => ({
  adminActivityByClient: vi.fn(async () => []),
  adminCancelMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminMessages: vi.fn(async () => state.messages),
  adminPendingWrites: vi.fn(async () => []),
  adminPopMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminProjects: vi.fn(async () => state.projects),
  adminSendMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminSessionsByAgent: vi.fn(async () => state.sessionsByAgent),
  adminStatus: vi.fn(async () => statusFixture()),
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

import { ConfigScreen } from "./config";
import { ScopeMessagesScreen } from "./scope-messages";
import { SessionsByAgentScreen } from "./sessions-by-agent";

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

function mount(screen: () => ReturnType<typeof SessionsByAgentScreen>) {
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

/** Gatilho do ChoiceFilter (facet de escolha) cujo texto contém `label`. */
function choiceTrigger(host: HTMLElement, label: string) {
  const trigger = Array.from(toolbar(host).querySelectorAll("button")).find((b) =>
    b.textContent?.includes(label),
  );
  expect(trigger, `gatilho do filtro ${label}`).toBeTruthy();
  return trigger!;
}

async function pickChoice(host: HTMLElement, label: string, option: string) {
  choiceTrigger(host, label).click();
  await flush();
  const popover = document.querySelector('[data-slot="popover-content"]')!;
  expect(popover, "popover do filtro aberto").toBeTruthy();
  const button = Array.from(popover.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === option,
  );
  expect(button, `opção ${option} do filtro ${label}`).toBeTruthy();
  button!.click();
  await flush();
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("admin/sessions-by-agent-period: o ?period= abre o seletor e o seletor espelha na URL", () => {
  it("period=30 seleciona a opção 30 dias; trocar para Tudo anuncia onPeriodChange(0)", async () => {
    state.projects = [{ project_name: "proj-1", workspace_name: "ws-1" }];
    state.sessionsByAgent = [{ agent: "claude-code", sessions: 2 }];
    const periods: string[] = [];
    const { dispose, host } = mount(() => (
      <SessionsByAgentScreen
        onPeriodChange={(period) => periods.push(period)}
        onQueryChange={() => {}}
        period="30"
        query=""
      />
    ));
    await flush();

    expect(
      choiceTrigger(host, "Period").textContent,
      "o ?period=30 seleciona a opção na barra (J7-F6)",
    ).toContain("30 days");

    await pickChoice(host, "Period", "All");
    expect(periods, "trocar o Período espelha na URL (a rota escreve com replace)").toContain("0");
    dispose();
  });

  it("sem ?period= o seletor nasce no padrão de 7 dias", async () => {
    state.projects = [{ project_name: "proj-1", workspace_name: "ws-1" }];
    state.sessionsByAgent = [];
    const { dispose, host } = mount(() => (
      <SessionsByAgentScreen onPeriodChange={() => {}} onQueryChange={() => {}} query="" />
    ));
    await flush();
    expect(choiceTrigger(host, "Period").textContent, "default 7 dias").toContain("7 days");
    dispose();
  });
});

describe("admin/config-general-derived-tabs: a aba da URL abre o painel e o clique espelha", () => {
  it("tab=derived abre a aba de índices derivados; clicar em Geral anuncia", async () => {
    const tabs: string[] = [];
    const { dispose, host } = mount(() => (
      <ConfigScreen onTabChange={(tab) => tabs.push(tab)} tab="derived" />
    ));
    await flush();

    const tabByValue = (value: string) =>
      host.querySelector<HTMLButtonElement>(`[role="tab"][id$="-tab-${value}"]`)!;
    const derived = tabByValue("derived");
    expect(derived, "aba derivada presente").toBeTruthy();
    expect(
      derived.getAttribute("aria-selected"),
      "a aba da URL abre selecionada (J4-F6)",
    ).toBe("true");

    const general = tabByValue("general");
    const generalPanel = document.getElementById(general.getAttribute("aria-controls")!);
    const derivedPanel = document.getElementById(derived.getAttribute("aria-controls")!);
    expect(generalPanel?.hasAttribute("hidden"), "aba Geral oculta").toBe(true);
    expect(derivedPanel?.hasAttribute("hidden"), "aba derivada visível").toBe(false);

    general.click();
    await flush();
    expect(tabs, "clicar na aba espelha na URL").toContain("general");
    dispose();
  });

  it("voltar para Geral tira o ?tab= da URL e a aba Geral volta a abrir", async () => {
    // Como a rota faz: `general` vira ausência de `?tab=`.
    const [tab, setTab] = createSignal<"derived" | undefined>("derived");
    const { dispose, host } = mount(() => (
      <ConfigScreen
        onTabChange={(next) => setTab(next === "derived" ? "derived" : undefined)}
        tab={tab()}
      />
    ));
    await flush();
    const tabByValue = (value: string) =>
      host.querySelector<HTMLButtonElement>(`[role="tab"][id$="-tab-${value}"]`)!;
    for (const value of ["general", "derived", "general"]) {
      tabByValue(value).click();
      await flush();
      expect(tabByValue(value).getAttribute("aria-selected"), value).toBe("true");
    }
    dispose();
  });
});

describe("scope/scope-messages-inbox-outbox: a aba vai para a URL (?tab=) e a URL abre a aba", () => {
  it("tab=outbox abre a aba Enviadas; clicar em Caixa de entrada anuncia", async () => {
    state.messages = [];
    const tabs: string[] = [];
    const { dispose, host } = mount(() => (
      <ScopeMessagesScreen
        onQueryChange={() => {}}
        onTabChange={(tab) => tabs.push(tab)}
        project="p"
        tab="outbox"
        workspace="w"
      />
    ));
    await flush();

    const tabByValue = (value: string) =>
      host.querySelector<HTMLButtonElement>(`[role="tab"][id$="-tab-${value}"]`)!;
    const outbox = tabByValue("outbox");
    expect(outbox, "aba Enviadas presente").toBeTruthy();
    expect(
      outbox.getAttribute("aria-selected"),
      "a aba da URL abre selecionada (r2-F5)",
    ).toBe("true");
    const outboxPanel = document.getElementById(outbox.getAttribute("aria-controls")!);
    expect(outboxPanel?.hasAttribute("hidden"), "painel de envio visível").toBe(false);

    tabByValue("inbox").click();
    await flush();
    expect(tabs, "clicar na aba espelha na URL").toContain("inbox");
    dispose();
  });
});