import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";

// Fatia C, item 7 — `?q=` em `/users` e `/workspaces` com o mesmo mecanismo
// da A2: a rota declara o parâmetro no `validateSearch` e escreve com
// `replace`; a tela lê (`defaultQuery`) e espelha a digitação/Limpar
// (`onQueryChange`). O `/audit` fica como está (várias grades, formato de
// URL não decidido — decisão do brief).
//
// Jornadas: admin/users-list-and-search e admin/workspaces-index-search.

const state = vi.hoisted(() => ({
  users: [] as Array<Record<string, unknown>>,
  workspaces: [] as Array<Record<string, unknown>>,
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
  listWorkspaces: vi.fn(async () => state.workspaces),
}));

vi.mock("~/lib/admin-api", () => ({
  adminCreateUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminDisableUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminEnableUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminExpireUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminResetUserPassword: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminReviveUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminUpdateUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminUsers: vi.fn(async () => state.users),
}));

vi.mock("~/lib/auth", () => ({
  canAdminWrite: () => true,
  canManageUsers: (current: string) => current === "root",
  canMutate: () => true,
  isAdminTier: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

// Os módulos de rota usam `createFileRoute` — mock mínimo que devolve o
// objeto com `options`, por onde o teste lê o `validateSearch` declarado.
vi.mock("@tanstack/solid-router", async (importOriginal) => {
  // A-F1: o módulo da rota importa `~/lib/search-params`, que usa
  // `stringifySearchWith` do roteador real — o mock preserva os
  // exports reais e sobrescreve só o que o jsdom não precisa.
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,

  Link: (props: { children?: unknown; class?: string; params?: unknown; to?: unknown }) => (
    <a class={props.class}>{props.children as never}</a>
  ),
  createFileRoute:
    (path: string) => (options: Record<string, unknown>) => ({
      options: { ...options, id: path },
    }),
  };
});

import { Route as UsersRoute } from "~/routes/users";
import { Route as WorkspacesRoute } from "~/routes/workspaces.index";

import { UsersScreen } from "./users";
import { WorkspacesScreen } from "./workspaces";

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

function mount(screen: () => ReturnType<typeof UsersScreen>) {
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

const rowCount = (host: HTMLElement) => host.querySelectorAll("tbody tr").length;

function setSearch(host: HTMLElement, value: string) {
  const input = host.querySelector<HTMLInputElement>('[role="toolbar"] input');
  expect(input, "campo de busca").toBeTruthy();
  input!.value = value;
  input!.dispatchEvent(new Event("input", { bubbles: true }));
}

function resetButton(host: HTMLElement) {
  const toolbar = host.querySelector('[role="toolbar"]')!;
  return Array.from(toolbar.querySelectorAll("button")).find((button) =>
    button.textContent?.includes("Reset"),
  );
}

afterEach(() => {
  document.body.innerHTML = "";
  state.users = [];
  state.workspaces = [];
  vi.clearAllMocks();
});

describe("users-list-and-search: o ?q= de /users e /workspaces vai e volta na URL", () => {
  it("/users: a busca vem da URL, digitar espelha e o Reset limpa", async () => {
    state.users = [
      {
        created_at: 1,
        disabled_at: null,
        email: "ana@exemplo.com",
        has_password: true,
        id: "u1",
        last_seen_at: null,
        last_used_at: null,
        must_change_password: false,
        name: "Ana",
        role: "user",
        username: "ana",
      },
      {
        created_at: 2,
        disabled_at: null,
        email: null,
        has_password: true,
        id: "u2",
        last_seen_at: null,
        last_used_at: null,
        must_change_password: false,
        name: null,
        role: "root",
        username: "root",
      },
    ];
    const changes: string[] = [];
    const { dispose, host } = mount(() => (
      <UsersScreen onQueryChange={(q) => changes.push(q)} query="ana" />
    ));
    await flush();

    const input = host.querySelector<HTMLInputElement>('[role="toolbar"] input');
    expect(input!.value, "a busca pré-preenche com o ?q=").toBe("ana");
    expect(rowCount(host), "a busca filtra as linhas").toBe(1);

    setSearch(host, "zzz");
    await flush();
    expect(changes, "digitar espelha na URL (a rota escreve com replace)").toContain("zzz");
    expect(
      host.textContent?.includes("No results for the filter."),
      "vazio filtrado",
    ).toBe(true);

    const reset = resetButton(host);
    expect(reset, "botão Reset visível com busca ativa").toBeTruthy();
    reset!.click();
    await flush();
    expect(changes, "Reset limpa a busca (a rota remove o ?q=)").toContain("");
    expect(input!.value, "campo vazio após o Reset").toBe("");
    dispose();
  });

  it("a rota /users declara q no validateSearch", () => {
    const options = UsersRoute.options as {
      validateSearch?: (search: Record<string, unknown>) => unknown;
    };
    expect(options.validateSearch, "validateSearch declarado na rota").toBeTypeOf("function");
    expect(options.validateSearch!({ q: "ana" })).toEqual({ q: "ana" });
    expect(options.validateSearch!({ q: "" })).toEqual({});
    expect(options.validateSearch!({})).toEqual({});
  });

  it("/workspaces: a busca vem da URL, digitar espelha e o Reset limpa", async () => {
    state.workspaces = [
      { last_updated: null, page_count: 5, project_count: 2, workspace_name: "e2e-ws" },
      { last_updated: null, page_count: 1, project_count: 1, workspace_name: "outro" },
    ];
    const changes: string[] = [];
    const { dispose, host } = mount(() => (
      <WorkspacesScreen onQueryChange={(q) => changes.push(q)} query="e2e" />
    ));
    await flush();

    const input = host.querySelector<HTMLInputElement>('[role="toolbar"] input');
    expect(input!.value, "a busca pré-preenche com o ?q=").toBe("e2e");
    expect(rowCount(host), "a busca filtra as linhas").toBe(1);

    setSearch(host, "zzz");
    await flush();
    expect(changes, "digitar espelha na URL (a rota escreve com replace)").toContain("zzz");

    const reset = resetButton(host);
    expect(reset, "botão Reset visível com busca ativa").toBeTruthy();
    reset!.click();
    await flush();
    expect(changes, "Reset limpa a busca (a rota remove o ?q=)").toContain("");
    expect(input!.value, "campo vazio após o Reset").toBe("");
    dispose();
  });

  it("a rota /workspaces/ declara q no validateSearch", () => {
    const options = WorkspacesRoute.options as {
      validateSearch?: (search: Record<string, unknown>) => unknown;
    };
    expect(options.validateSearch, "validateSearch declarado na rota").toBeTypeOf("function");
    expect(options.validateSearch!({ q: "e2e" })).toEqual({ q: "e2e" });
    expect(options.validateSearch!({ q: "" })).toEqual({});
    expect(options.validateSearch!({})).toEqual({});
  });
});