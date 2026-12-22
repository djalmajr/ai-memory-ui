import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// Fatia C, item 6 — detalhe do workspace:
//
// - a coluna de ações dos projetos (antes `label: ""`) ganha o nome
//   acessível "Ações" visualmente oculto, como a coluna de ações de
//   messages (r1-F5), e fica fora do seletor de colunas;
// - as abas vão para a URL (`?tab=`, padrão de /config — A2): a aba da URL
//   abre selecionada e o clique espelha para ela; `?tab=danger` com perfil
//   `user` (aba gateada por `canAdminWrite`) cai em Projects em vez de
//   renderizar painel vazio;
// - a rota declara `tab` no `validateSearch` (só "overview" e "danger"; o
//   default "projects" não vai para a URL).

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
    if (key[0] === "api" && key[1] === "projects") {
      return {
        ...base,
        data: [
          {
            last_updated: null,
            page_count: 1,
            project_name: "e2e-proj",
            workspace_name: "e2e-ws",
          },
        ],
      };
    }
    if (key[0] === "api" && key[1] === "overview") return { ...base, data: null };
    if (key[0] === "api" && key[1] === "workspaces") return { ...base, data: [] };
    return { ...base, data: undefined };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/api", () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(message: string, status = 500) {
      super(message);
      this.status = status;
    }
  },
  listProjectsForWorkspace: vi.fn(async () => []),
  listWorkspaces: vi.fn(async () => []),
  readPage: vi.fn(async () => {
    throw new Error("not used");
  }),
  workspaceOverview: vi.fn(async () => null),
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

// O módulo da rota usa `createFileRoute` — mock mínimo que devolve o objeto
// com `options`, por onde o teste lê o `validateSearch` declarado na rota
// (mesmo mecanismo de url-query-sync.test.tsx).
vi.mock("@tanstack/solid-router", async (importOriginal) => {
  // A-F1: o módulo da rota importa `~/lib/search-params`, que usa
  // `stringifySearchWith` do roteador real — o mock preserva os
  // exports reais e sobrescreve só o que o jsdom não precisa.
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,

  Link: (props: { children?: unknown; class?: string }) => (
    <a class={props.class}>{props.children as never}</a>
  ),
  createFileRoute:
    (path: string) => (options: Record<string, unknown>) => ({
      options: { ...options, id: path },
    }),
  };
});

import { Route as WorkspaceRoute } from "~/routes/workspaces.$workspace";

import { WorkspaceDetailScreen } from "./workspace-detail";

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

async function mount(make: () => ReturnType<typeof WorkspaceDetailScreen>) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(make, host);
  await flush();
  return { dispose, host };
}

afterEach(() => {
  document.body.innerHTML = "";
  h.tier = "root";
  vi.clearAllMocks();
});

describe("workspace-detail-projects: a coluna Ações tem nome acessível e a aba vai para ?tab=", () => {
  it("a coluna de ações ganha o nome acessível 'Ações' oculto e fica fora do seletor", async () => {
    const { dispose, host } = await mount(() => (
      <WorkspaceDetailScreen workspace="e2e-ws" />
    ));

    const headers = Array.from(host.querySelectorAll("th"));
    const actionsHeader = headers.find((th) =>
      Array.from(th.querySelectorAll(".sr-only")).some((span) => span.textContent === "Actions"),
    );
    expect(actionsHeader, "th da coluna de ações com nome 'Actions'").toBeTruthy();
    expect(
      actionsHeader!.querySelector(".sr-only")?.className.includes("sr-only"),
      "nome visualmente oculto",
    ).toBe(true);
    for (const th of headers) {
      expect(
        th.textContent?.trim().length ?? 0,
        "todo th tem conteúdo (visível ou sr-only) — nenhum fica sem nome",
      ).toBeGreaterThan(0);
    }

    // Fora do seletor de colunas (hideable: false), como em messages.
    const trigger = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button'),
    ).find((button) => button.textContent?.includes("Columns"));
    expect(trigger, "seletor de colunas").toBeTruthy();
    trigger!.click();
    await flush();
    const popover = document.querySelector('[data-slot="popover-content"]');
    expect(popover, "popover do seletor").toBeTruthy();
    const labels = Array.from(popover!.querySelectorAll("button")).map(
      (button) => button.textContent?.trim() ?? "",
    );
    expect(labels, "a coluna de ações não entra no seletor").not.toContain("Actions");
    dispose();
  });

  it("a aba da URL abre selecionada e o clique espelha para a URL", async () => {
    const tabs: string[] = [];
    const { dispose, host } = await mount(() => (
      <WorkspaceDetailScreen onTabChange={(tab) => tabs.push(tab)} tab="overview" workspace="e2e-ws" />
    ));

    const tabByValue = (value: string) =>
      host.querySelector<HTMLButtonElement>(`[role="tab"][id$="-tab-${value}"]`)!;
    const metrics = tabByValue("overview");
    expect(metrics, "aba Métricas presente").toBeTruthy();
    expect(
      metrics.getAttribute("aria-selected"),
      "a aba da URL abre selecionada (padrão de /config)",
    ).toBe("true");

    tabByValue("danger").click();
    await flush();
    expect(tabs, "clicar na aba espelha na URL").toContain("danger");

    tabByValue("projects").click();
    await flush();
    expect(tabs, "voltar para Projects também espelha").toContain("projects");
    dispose();
  });

  it("?tab=danger com perfil user cai em Projects (a aba não existe para o user)", async () => {
    h.tier = "user";
    const { dispose, host } = await mount(() => (
      <WorkspaceDetailScreen tab="danger" workspace="e2e-ws" />
    ));

    const tabByValue = (value: string) =>
      host.querySelector<HTMLButtonElement>(`[role="tab"][id$="-tab-${value}"]`);
    expect(
      tabByValue("danger"),
      "o user nem vê a aba de risco",
    ).toBeNull();
    const projects = tabByValue("projects")!;
    expect(
      projects.getAttribute("aria-selected"),
      "a tela cai em Projects em vez de renderizar painel vazio",
    ).toBe("true");
    dispose();
  });

  it("a rota declara tab no validateSearch (só overview/danger; o default não vai)", () => {
    const options = WorkspaceRoute.options as {
      validateSearch?: (search: Record<string, unknown>) => unknown;
    };
    expect(options.validateSearch, "validateSearch declarado na rota").toBeTypeOf("function");
    expect(options.validateSearch!({ tab: "overview" })).toEqual({ tab: "overview" });
    expect(options.validateSearch!({ tab: "danger" })).toEqual({ tab: "danger" });
    expect(options.validateSearch!({ tab: "projects" })).toEqual({});
    expect(options.validateSearch!({ tab: "bogus" })).toEqual({});
    expect(options.validateSearch!({})).toEqual({});
  });

  it("F6 (rodada 2): ?tab= ausente volta a Projects (navegação sem busca)", async () => {
    const [tab, setTab] = createSignal<"danger" | "overview" | undefined>("overview");
    const { dispose, host } = await mount(() => (
      <WorkspaceDetailScreen tab={tab()} workspace="e2e-ws" />
    ));
    const tabByValue = (value: string) =>
      host.querySelector<HTMLButtonElement>(`[role="tab"][id$="-tab-${value}"]`)!;
    const overview = tabByValue("overview");
    expect(overview.getAttribute("aria-selected")).toBe("true");

    // Navegação para a tela sem `?tab=` (paleta de comandos, link): a prop
    // vira `undefined` e a tela volta para a aba padrão — o mesmo tratamento
    // do `undefined` em scope-messages (volta a inbox). Sem o `?? "projects"`,
    // a tela ficaria na aba antiga com a URL no padrão.
    setTab(undefined);
    await flush();

    const projects = tabByValue("projects");
    expect(
      projects.getAttribute("aria-selected"),
      "a tela cai em Projects quando ?tab= some",
    ).toBe("true");
    dispose();
  });
});