import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Regressões da classe A1 em duas telas de servidor:
//
// - `/sessions` (admin/sessions-by-agent-period; IDs J1-F4/J7-F4/J10-F8):
//   trocar o Período não pode apagar a busca nem a ordenação — a grade
//   permanece montada com `placeholderData: keepPreviousData`.
// - `/users` (tables/multi-sort-by-priority; IDs J10-F3/F4): a ordenação
//   sobrevive a desmontar e montar de novo a tela — a visão persiste no
//   sessionStorage sob `persistKey` (decisão 2 do brief).
//
// Mutantes cobertos: (1) remover o `keepPreviousData` de `/sessions` faz o
// primeiro teste falhar; (2) desligar a persistência do DataGrid faz o
// segundo falhar.

const state = vi.hoisted(() => ({
  projects: [] as Array<Record<string, unknown>>,
  sessionsByAgent: [] as Array<Record<string, unknown>>,
  users: [] as Array<Record<string, unknown>>,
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
  adminProjects: vi.fn(async () => state.projects),
  adminResetUserPassword: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminReviveUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminSessionsByAgent: vi.fn(async () => state.sessionsByAgent),
  adminUpdateUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminUsers: vi.fn(async () => state.users.map((user) => ({ ...user }))),
}));

vi.mock("~/lib/auth", () => ({
  canManageUsers: () => true,
  tier: () => "admin",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { SessionsByAgentScreen } from "./sessions-by-agent";
import { UsersBody } from "./users";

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

const firstRowText = (host: HTMLElement) => host.querySelector("tbody tr")?.textContent ?? "";

const rowCount = (host: HTMLElement) => host.querySelectorAll("tbody tr").length;

const sortBadge = (host: HTMLElement) => {
  const trigger = Array.from(toolbar(host).querySelectorAll("button")).find((b) =>
    b.textContent?.startsWith("Sort"),
  );
  return (trigger?.textContent ?? "").replace("Sort", "");
};

async function clickHeader(host: HTMLElement, title: string) {
  const button = host.querySelector<HTMLButtonElement>(`th button[title="${title}"]`);
  expect(button, `cabeçalho ordenável ${title}`).toBeTruthy();
  button!.click();
  await flush();
}

function setSearch(host: HTMLElement, value: string) {
  const input = host.querySelector<HTMLInputElement>('input[placeholder="Search…"]');
  expect(input, "campo de busca").toBeTruthy();
  input!.value = value;
  input!.dispatchEvent(new Event("input", { bubbles: true }));
}

const searchValue = (host: HTMLElement) =>
  host.querySelector<HTMLInputElement>('input[placeholder="Search…"]')?.value ?? null;

async function clickChoice(host: HTMLElement, label: string, option: string) {
  const trigger = Array.from(toolbar(host).querySelectorAll("button")).find((b) =>
    b.textContent?.includes(label),
  );
  expect(trigger, `gatilho do filtro ${label}`).toBeTruthy();
  trigger!.click();
  await flush();
  const popover = document.querySelector('[data-slot="popover-content"]')!;
  const button = Array.from(popover.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === option,
  );
  expect(button, `opção ${option} do filtro ${label}`).toBeTruthy();
  button!.click();
  await flush();
}

function seededUser(username: string, id: string): Record<string, unknown> {
  return {
    created_at: 1,
    disabled_at: null,
    has_password: true,
    id,
    last_seen_at: null,
    last_used_at: null,
    must_change_password: false,
    name: username,
    role: "user",
    username,
  };
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  document.body.innerHTML = "";
  sessionStorage.clear();
  vi.clearAllMocks();
});

describe("admin/sessions-by-agent-period: trocar o Período mantém busca e ordenação", () => {
  it("7→30 dias preserva a busca ativa e o critério de ordenação", async () => {
    state.projects = [{ project_name: "proj-1", workspace_name: "ws-1" }];
    state.sessionsByAgent = [
      { agent: "zeta-agent", sessions: 1 },
      { agent: "alpha-agent", sessions: 3 },
    ];
    const { dispose, host } = mount(() => <SessionsByAgentScreen />);
    await flush();
    expect(rowCount(host), "grade montada").toBe(2);

    // Ordenação por Sessions crescente: zeta-agent (1) na frente.
    await clickHeader(host, "Sessions");
    expect(firstRowText(host)).toContain("zeta-agent");
    expect(sortBadge(host)).toBe("1");
    setSearch(host, "alpha");
    await flush();
    expect(rowCount(host), "busca filtra").toBe(1);

    // O controle da barra que muda a queryKey (J1-F4/J7-F4/J10-F8).
    await clickChoice(host, "Period", "30 days");
    await flush();

    expect(rowCount(host), "a grade continua montada e filtrada").toBe(1);
    expect(searchValue(host), "busca preservada").toBe("alpha");
    expect(sortBadge(host), "ordenação preservada").toBe("1");
    expect(firstRowText(host), "ordenação aplicada").toContain("alpha-agent");
    dispose();
  });
});

describe("tables/multi-sort-by-priority: a ordenação sobrevive a desmontar e montar de novo", () => {
  it("em /users a ordenação volta depois que a tela é desmontada e remontada", async () => {
    // Ordem da API: zoe, alice, bob — a ordenação crescente por Username
    // coloca alice na frente, o que só a visão restaurada explica.
    state.users = [
      seededUser("zoe", "u-z"),
      seededUser("alice", "u-a"),
      seededUser("bob", "u-b"),
    ];

    const first = mount(() => <UsersBody />);
    await flush();
    expect(rowCount(first.host), "grade montada").toBe(3);
    expect(firstRowText(first.host)).toContain("zoe");

    await clickHeader(first.host, "Username");
    expect(firstRowText(first.host)).toContain("alice");
    expect(sortBadge(first.host)).toBe("1");
    first.dispose();
    await flush();

    // Desmontar e montar de novo (navegação/reload): o sessionStorage da
    // aba sobrevive; a visão volta com a grade.
    const second = mount(() => <UsersBody />);
    await flush();
    expect(rowCount(second.host), "grade remontada").toBe(3);
    expect(sortBadge(second.host), "ordenação restaurada").toBe("1");
    expect(firstRowText(second.host), "ordenação aplicada de novo").toContain("alice");
    second.dispose();
  });
});