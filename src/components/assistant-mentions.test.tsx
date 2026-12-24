import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { A, bob, composer, json, key, net, open, panel, root, settle, setUpApp, start, tearDownApp } from "~/components/assistant-app.testkit";
import { applyServerIdentity } from "~/lib/auth";
import { findMentions } from "~/lib/assistant-mentions";
import { queryClient } from "~/lib/query-client";

// O "@" no app real: menu, texto, pedido e bolha; só a rede é falsa. O que o
// navegador decide (abrir ao digitar, medidas) está em
// `e2e-fixtures/assistant-dock.e2e.ts`: evento sintético não é digitação.

const project = (name: string, workspace = "default", day = "01") => ({
  last_updated: `2026-12-${day}T00:00:00Z`,
  page_count: 1,
  project_name: name,
  workspace_name: workspace,
});
const hit = (title: string, inProject: string, path = "notes/a.md") => ({
  kind: "note", path, project: inProject, rank: 1, snippet: "", title, workspace: "default",
});

const api = {
  projects: [] as ReturnType<typeof project>[],
  recent: {} as Record<string, unknown[]>,
  /** Cada busca espera a resposta do teste, ou usa a de `found`. */
  held: new Map<string, (response: Response) => void>(),
  hold: new Set<string>(),
  found: {} as Record<string, Response | ReturnType<typeof hit>[]>,
  /** A busca por nome. `null`: o engine ainda não tem a rota. */
  names: null as null | ((query: string, signal?: AbortSignal | null) => Promise<Response> | Response),
};

function route(url: string, init?: RequestInit): Promise<Response> | Response | undefined {
  const at = new URL(url, "http://localhost");
  if (at.pathname.endsWith("/api/v1/projects")) return json(api.projects);
  const recent = /\/projects\/([^/]+)\/recent$/.exec(at.pathname);
  if (recent) return json(api.recent[recent[1]!] ?? []);
  if (at.pathname.endsWith("/api/v1/names")) {
    return api.names ? api.names(at.searchParams.get("q")!, init?.signal) : json({ error: "not found" }, 404);
  }
  if (at.pathname.endsWith("/api/v1/search")) {
    const query = at.searchParams.get("q")!;
    if (api.hold.has(query)) return new Promise((resolve) => api.held.set(query, resolve));
    const found = api.found[query] ?? [];
    return Array.isArray(found) ? json(found) : found;
  }
  return undefined;
}

const menu = () => panel()!.querySelector<HTMLElement>('[data-testid="assistant-mentions"]');
const options = () =>
  [...(menu()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])].map((option) =>
    [...option.querySelectorAll("span > span")].map((line) => line.textContent).join(" | "),
  );
const highlighted = () => menu()?.querySelector("[data-highlighted]")?.querySelector("span > span")?.textContent;
const at = (scope: ParentNode = panel()!) =>
  scope.querySelector<HTMLButtonElement>('button[aria-label="Mention a project or page"]');
const limit = () => panel()!.querySelector('[data-testid="assistant-mention-limit"]')?.textContent;
const questions = () => [...panel()!.querySelectorAll<HTMLElement>('[data-role="user"]')];

async function until(check: () => void): Promise<void> {
  await vi.waitFor(() => {
    flush();
    check();
  }, { timeout: 4000 });
}

/** Enter e Tab esperam a busca do texto que está no campo. */
const loaded = () => until(() => expect(menu()!.querySelector("[aria-busy]")).toBeNull());

async function openMenu(): Promise<void> {
  at()!.click();
  flush();
  await until(() => expect(options().length).toBeGreaterThan(0));
}

/** Escreve no fim do campo, como a digitação faz: valor, cursor e `input`. */
function type(text: string, field: HTMLTextAreaElement = composer()): void {
  field.focus();
  const end = field.value.length;
  field.setSelectionRange(end, end);
  field.dispatchEvent(new InputEvent("beforeinput", { bubbles: true }));
  field.setRangeText(text, end, end, "end");
  field.dispatchEvent(new InputEvent("input", { bubbles: true }));
  flush();
}

/** Uma etapa do teclado que compõe: `text` troca o trecho em composição desde `from`. */
function compose(from: number, text: string): void {
  const field = composer();
  const event = { bubbles: true, inputType: "insertCompositionText", isComposing: true };
  field.dispatchEvent(new InputEvent("beforeinput", event));
  field.setRangeText(text, from, field.value.length, "end");
  field.dispatchEvent(new InputEvent("input", event));
  flush();
}
function composingKey(name: string): void {
  composer().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, isComposing: true, key: name }));
  flush();
}

/** Busca `query` e toca na opção `option` ("nome | lugar"). */
async function pick(query: string, option: string): Promise<void> {
  await openMenu();
  type(query);
  await until(() => expect(options()).toContain(option));
  await loaded();
  menu()!.querySelectorAll<HTMLElement>('[role="option"]')[options().indexOf(option)]!.click();
  await settle(2);
  expect(menu()).toBeNull();
}

async function mention(name: string): Promise<void> {
  await openMenu();
  type(name);
  await until(() => expect(highlighted()).toBe(name));
  await loaded();
  key(composer(), "Enter");
  await settle(2);
  expect(menu()).toBeNull();
}

async function send(): Promise<Record<string, unknown>[]> {
  const before = net.turns.length;
  key(composer(), "Enter");
  await settle();
  expect(net.turns).toHaveLength(before + 1);
  return net.turns.at(-1)!.body.messages as Record<string, unknown>[];
}

async function answer(text = "ok"): Promise<void> {
  const turn = net.turns.at(-1)!;
  turn.push("answer", { citations: [], text });
  turn.push("done");
  await settle();
}

beforeEach(() => {
  setUpApp();
  net.status = { available: true, mentions: true, reason: "ok" };
  net.route = route;
  api.projects = [project("alpha", "default", "03"), project("beta", "default", "02"), project("gamma", "other", "01")];
  api.recent = {
    alpha: [{ kind: "note", path: "a.md", tier: "core", title: "Alpha notes", updated_at: "2026-12-01T00:00:00Z" }],
    beta: [{ kind: "note", path: "b.md", tier: "core", title: "Beta plan", updated_at: "2026-12-05T00:00:00Z" }],
  };
  api.found = {};
  api.names = null;
  api.held.clear();
  api.hold.clear();
});
afterEach(tearDownApp);

describe("o menu de menções", () => {
  it("vazio, mostra projetos e páginas recentes em dois grupos, com o lugar na segunda linha", async () => {
    await start(A);
    await open();
    await openMenu();
    expect(composer().value).toBe("@");
    expect([...menu()!.querySelectorAll('[role="group"]')].map((group) => {
      const label = document.getElementById(group.getAttribute("aria-labelledby")!);
      return label?.textContent;
    })).toEqual(["Projects", "Pages"]);
    expect(options()).toEqual([
      "alpha | default/alpha",
      "beta | default/beta",
      "gamma | other/gamma",
      "Beta plan | default/beta",
      "Alpha notes | default/alpha",
    ]);
  });

  it("setas, Enter e Tab escolhem; Enter com o menu aberto não envia", async () => {
    await start(A);
    await open();
    await openMenu();
    expect(highlighted()).toBe("alpha");
    key(composer(), "ArrowDown");
    flush();
    expect(highlighted()).toBe("beta");
    expect(composer().getAttribute("aria-activedescendant")).toBe(
      menu()!.querySelector("[data-highlighted]")!.id,
    );
    key(composer(), "Enter");
    await settle();
    expect(net.turns).toHaveLength(0);
    expect(composer().value).toBe("@beta ");
    expect(menu()).toBeNull();

    await openMenu();
    key(composer(), "Tab");
    await settle(2);
    expect(composer().value).toBe("@beta @alpha ");
    type("differ?");

    const [message] = await send();
    expect(message).toEqual({
      mentions: [
        { project: "beta", workspace: "default" },
        { project: "alpha", workspace: "default" },
      ],
      role: "user",
      text: "@beta @alpha differ?",
    });
    expect(net.turns[0]!.body.scope).toEqual({ project: "alpha", workspace: "default" });
  });

  it("sem resultado, Enter não envia e o texto próprio aparece", async () => {
    await start(A);
    await open();
    await openMenu();
    type("zzz");
    await until(() => expect(menu()!.textContent).toContain("No project or page found"));
    key(composer(), "Enter");
    await settle();
    expect(net.turns).toHaveLength(0);
    expect(composer().value).toBe("@zzz");
  });

  it("Esc fecha só o menu; o seguinte é do painel", async () => {
    const { installViewport } = await import("~/lib/assistant-viewport.testkit");
    installViewport(390);
    await start(A);
    await open();
    await openMenu();
    key(composer(), "Escape");
    await settle(2);
    expect(menu()).toBeNull();
    expect(panel()!.hidden).toBe(false);
    expect(composer().value).toBe("@");
    key(composer(), "Escape");
    await settle(2);
    expect(panel()!.hidden).toBe(true);
  });

  it("uma busca atrasada não sobrescreve a mais nova, nem com falha", async () => {
    api.hold = new Set(["be", "bet", "beta"]);
    await start(A);
    await open();
    await openMenu();
    type("be");
    await until(() => expect(api.held.has("be")).toBe(true));
    // A lista ainda é a de antes: Enter e Tab esperam, sem enviar nem escolher.
    key(composer(), "Enter");
    key(composer(), "Tab");
    await settle();
    expect(net.turns).toHaveLength(0);
    expect(composer().value).toBe("@be");
    type("t");
    await until(() => expect(api.held.has("bet")).toBe(true));
    type("a");
    await until(() => expect(api.held.has("beta")).toBe(true));

    api.held.get("beta")!(json([hit("Newest", "beta")]));
    await until(() => expect(options()).toContain("Newest | default/beta"));
    api.held.get("be")!(json([hit("Old", "beta")]));
    api.held.get("bet")!(json({ error: "boom" }, 500));
    await settle();
    expect(options()).toEqual(["beta | default/beta", "Newest | default/beta"]);
    expect(menu()!.textContent).not.toContain("Could not search");
  });

  it("carregando e falha têm texto próprio, e digitar de novo refaz a busca", async () => {
    api.hold = new Set(["x"]);
    await start(A);
    await open();
    net.route = (url) => (/\/recent/.test(url) ? new Promise(() => undefined) : route(url));
    at()!.click();
    await until(() => expect(menu()?.textContent).toContain("Searching…"));
    type("x");
    await until(() => expect(api.held.has("x")).toBe(true));
    api.held.get("x")!(json({ error: "boom" }, 500));
    await until(() => expect(menu()!.textContent).toContain("Could not search"));
    expect(menu()!.textContent).not.toContain("No project or page found");
    expect(options()).toEqual([]);
    api.found = { xy: [hit("Found", "beta")] };
    type("y");
    await until(() => expect(options()).toEqual(["Found | default/beta"]));
    expect(menu()!.textContent).not.toContain("Could not search");
  });

  it("projeto de nome repetido vira workspace/projeto; página repetida mostra o projeto dela", async () => {
    api.projects.push(project("alpha", "other"));
    api.found = { o: [hit("Overview", "alpha"), hit("Overview", "beta")] };
    await start(A);
    await open();
    await openMenu();
    type("o");
    await until(() => expect(options()).toContain("Overview | default/beta"));
    expect(options()).toEqual([
      "gamma | other/gamma",
      "other/alpha | other/alpha",
      "Overview | default/alpha",
      "Overview | default/beta",
    ]);
    menu()!.querySelectorAll<HTMLElement>('[role="option"]')[3]!.click();
    await settle(2);
    expect(composer().value).toBe("@Overview ");
    const [message] = await send();
    expect(message!.mentions).toEqual([{ path: "notes/a.md", project: "beta", workspace: "default" }]);
  });

  it("em composição, a lista acompanha o texto, e Enter e Tab não escolhem nem enviam", async () => {
    api.found = { bet: [hit("Found", "beta")] };
    await start(A);
    await open();
    await openMenu();
    composer().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    compose(1, "b");
    compose(1, "be");
    compose(1, "bet");
    await until(() => expect(options()).toEqual(["beta | default/beta", "Found | default/beta"]));
    await loaded();
    composingKey("Enter");
    composingKey("Tab");
    await settle();
    expect(composer().value).toBe("@bet");
    expect(net.turns).toHaveLength(0);
    expect(menu()).not.toBeNull();
    composer().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "bet" }));
    flush();
    // Confirmar a palavra não refaz a busca: a lista já é dela.
    expect(menu()!.querySelector("[aria-busy]")).toBeNull();
    key(composer(), "Enter");
    await settle(2);
    expect(composer().value).toBe("@beta ");
    expect(net.turns).toHaveLength(0);
  });

  it("o acento solto da tecla morta não fecha a lista nem vira busca", async () => {
    api.found = { á: [hit("Água", "beta")] };
    await start(A);
    await open();
    await openMenu();
    composer().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    compose(1, "´");
    composer().dispatchEvent(new Event("selectionchange", { bubbles: true }));
    await settle(2);
    expect(options()).toContain("alpha | default/alpha");
    compose(1, "á");
    composer().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "á" }));
    await until(() => expect(options()).toEqual(["Água | default/beta"]));
    expect(net.calls.some((call) => call.url.includes(encodeURIComponent("´")))).toBe(false);
  });

  it("o botão no meio de uma palavra separa o @ dela", async () => {
    await start(A);
    await open();
    type("compare");
    await openMenu();
    expect(composer().value).toBe("compare @");
  });

  it("apagar o texto retira a menção do pedido", async () => {
    await start(A);
    await open();
    await mention("beta");
    composer().value = "@bet what?";
    composer().setSelectionRange(4, 4);
    composer().dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
    const [message] = await send();
    expect(message).toEqual({ role: "user", text: "@bet what?" });
  });

  it("o 11º é recusado com aviso, e o texto digitado fica", async () => {
    api.projects = Array.from({ length: 11 }, (_, index) => project(`proj-${String.fromCharCode(97 + index)}`));
    await start(A);
    await open();
    for (const one of api.projects.slice(0, 10)) await mention(one.project_name);
    expect(limit()).toBeUndefined();
    const before = composer().value;
    await openMenu();
    type("proj-k");
    await until(() => expect(highlighted()).toBe("proj-k"));
    await loaded();
    key(composer(), "Enter");
    await settle(2);
    expect(limit()).toContain("up to 10");
    expect(composer().value).toBe(`${before}@proj-k`);
    type(" ok");
    expect(limit()).toBeUndefined();
    const [message] = await send();
    expect(message!.mentions).toHaveLength(10);
    expect(message!.text).toBe(`${before}@proj-k ok`);
  }, 20_000);
});

describe("a pergunta com menções", () => {
  async function askAbout(name: string): Promise<void> {
    await mention(name);
    type("status?");
    await send();
    await answer();
  }

  it("a menção enviada é um link para o projeto ou a página", async () => {
    api.found = { plan: [hit("Beta plan", "beta", "b.md")] };
    await start(A);
    await open();
    await mention("beta");
    await openMenu();
    type("plan");
    await until(() => expect(options()).toEqual(["Beta plan | default/beta"]));
    await loaded();
    key(composer(), "Enter");
    await settle(2);
    await send();
    const links = [...questions()[0]!.querySelectorAll("a")];
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["@beta", "/s/default/beta"],
      ["@Beta plan", "/s/default/beta/pages/b.md"],
    ]);
    expect(questions()[0]!.querySelector('[data-slot="bubble-content"]')!.textContent).toBe("@beta @Beta plan ");
  });

  it("refazer, editar e voltar à versão anterior preservam as menções", async () => {
    await start(A);
    await open();
    await askAbout("beta");
    const beta = { project: "beta", workspace: "default" };
    const press = async (label: string) => {
      panel()!.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
      await settle();
    };
    const lastTurn = () => net.turns.at(-1)!.body.messages as Record<string, unknown>[];

    await press("Redo answer");
    expect(lastTurn()).toEqual([{ mentions: [beta], role: "user", text: "@beta status?" }]);
    await answer();

    await press("Edit question");
    const field = panel()!.querySelector<HTMLTextAreaElement>('[data-testid="assistant-edit"] textarea')!;
    type(" @", field);
    const menus = () => panel()!.querySelectorAll('[data-testid="assistant-mentions"]');
    // Evento sintético não abre o menu ao digitar; o atalho da biblioteca abre.
    field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, code: "Space", ctrlKey: true, key: " " }));
    await until(() => expect(options().length).toBeGreaterThan(0));
    expect(menus()).toHaveLength(1);
    key(field, "Escape");
    await settle(2);
    expect(menus()).toHaveLength(0);
    expect(field.isConnected, "Esc fechou só o menu").toBe(true);
    field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, code: "Space", ctrlKey: true, key: " " }));
    await until(() => expect(highlighted()).toBe("alpha"));
    await loaded();
    const turns = net.turns.length;
    key(field, "Enter");
    await settle(2);
    expect(net.turns).toHaveLength(turns);
    expect(field.value).toBe("@beta status? @alpha ");
    key(field, "Enter");
    await settle();
    expect(lastTurn()).toEqual([
      { mentions: [beta, { project: "alpha", workspace: "default" }], role: "user", text: "@beta status? @alpha " },
    ]);
    await answer();

    await press("Previous version");
    expect([...questions()[0]!.querySelectorAll("a")].map((link) => link.textContent)).toEqual(["@beta"]);
    type("and now?");
    const messages = await send();
    expect(messages[0]).toEqual({ mentions: [beta], role: "user", text: "@beta status?" });
    expect(messages.at(-1)).toEqual({ role: "user", text: "and now?" });
  });

  it("páginas de mesmo título: o rótulo com projeto e o alvo seguem no balão, ao editar, refazer e trocar de versão", async () => {
    api.found = { over: [hit("Overview", "alpha"), hit("Overview", "beta")] };
    const alpha = { path: "notes/a.md", project: "alpha", workspace: "default" };
    const beta = { path: "notes/a.md", project: "beta", workspace: "default" };
    const gamma = { path: "notes/a.md", project: "gamma", workspace: "other" };
    const press = async (label: string) => {
      panel()!.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
      await settle();
    };
    const asked = () => (net.turns.at(-1)!.body.messages as Record<string, unknown>[])[0];
    const links = () => [...questions()[0]!.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")]);
    const text = "@Overview @Overview (beta) ";
    const linked = [
      ["@Overview", "/s/default/alpha/pages/notes/a.md"],
      ["@Overview (beta)", "/s/default/beta/pages/notes/a.md"],
    ];
    await start(A);
    await open();
    await pick("over", "Overview | default/alpha");
    await pick("over", "Overview | default/beta");
    expect(composer().value).toBe(text);
    expect((await send())[0]).toEqual({ mentions: [alpha, beta], role: "user", text });
    expect(links()).toEqual(linked);
    expect(questions()[0]!.querySelector('[data-slot="bubble-content"]')!.textContent).toBe(text);
    await answer();
    await press("Redo answer");
    expect(asked()).toEqual({ mentions: [alpha, beta], role: "user", text });
    await answer();

    api.found = { view: [{ ...hit("Overview", "gamma"), workspace: "other" }] };
    await press("Edit question");
    const field = panel()!.querySelector<HTMLTextAreaElement>('[data-testid="assistant-edit"] textarea')!;
    expect(field.value).toBe(text);
    type("@", field);
    field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, code: "Space", ctrlKey: true, key: " " }));
    await until(() => expect(options().length).toBeGreaterThan(0));
    type("view", field);
    await until(() => expect(options()).toEqual(["Overview | other/gamma"]));
    await loaded();
    key(field, "Enter");
    await settle(2);
    expect(field.value).toBe(`${text}@Overview (gamma) `);
    key(field, "Enter");
    await settle();
    expect(asked()).toEqual({ mentions: [alpha, beta, gamma], role: "user", text: `${text}@Overview (gamma) ` });
    expect(links()).toEqual([...linked, ["@Overview (gamma)", "/s/other/gamma/pages/notes/a.md"]]);
    await answer();
    await press("Previous version");
    expect(links()).toEqual(linked);
    await press("Redo answer");
    expect(asked()).toEqual({ mentions: [alpha, beta], role: "user", text });
  });

  it("sem `mentions: true` no status, não há botão nem menu, e o pedido é o de antes", async () => {
    net.status = { available: true, reason: "ok" };
    await start(A);
    await open();
    expect(at()).toBeNull();
    expect(composer().hasAttribute("aria-haspopup")).toBe(false);
    type("@");
    composer().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, code: "Space", ctrlKey: true, key: " " }));
    await settle();
    expect(menu()).toBeNull();
    type("beta status?");
    await send();
    expect(net.turns[0]!.body).toEqual({
      messages: [{ role: "user", text: "@beta status?" }],
      scope: { project: "alpha", workspace: "default" },
    });
    expect(net.calls.some((call) => /\/search|\/recent/.test(call.url) && !call.url.includes("limit=1"))).toBe(false);
  });

  it("se o servidor deixa de aceitar menções, as perguntas anteriores também vão sem elas", async () => {
    await start(A);
    await open();
    await askAbout("beta");
    net.status = { available: true, reason: "ok" };
    await queryClient.refetchQueries({ queryKey: ["assistant", "status"] });
    await settle();
    expect(at()).toBeNull();
    type("and now?");
    expect(await send()).toEqual([
      { role: "user", text: "@beta status?" },
      { role: "assistant", text: "ok" },
      { role: "user", text: "and now?" },
    ]);
  });

  it("trocar de identidade apaga as menções e as opções guardadas", async () => {
    await start(A);
    await open();
    await mention("beta");
    api.projects = [project("only-bob")];
    api.recent = {};
    net.me = bob;
    applyServerIdentity(bob);
    await settle();
    expect(panel()).toBeNull();
    await open();
    expect(composer().value).toBe("");
    await openMenu();
    expect(options()).toEqual(["only-bob | default/only-bob"]);
    // Nem o rótulo escolhido pela pessoa anterior fica ocupado.
    api.found = { bet: [hit("beta", "only-bob")] };
    type("bet");
    await until(() => expect(options()).toEqual(["beta | default/only-bob"]));
    await loaded();
    key(composer(), "Enter");
    await settle(2);
    expect(composer().value).toBe("@beta ");
    net.me = root;
  });
});

/** Os pedidos das duas buscas, na ordem. */
const searches = () =>
  net.calls.map((call) => new URL(call.url, "http://localhost")).filter((url) => /\/(names|search)$/.test(url.pathname));

describe("a busca por nome", () => {
  const seeded = { path: "notes/x.md", project: "e2e-proj", title: "Página semeada do E2E", workspace: "e2e-ws" };

  it("projeto de nome repetido vira workspace/projeto mesmo quando a resposta só traz um deles", async () => {
    api.projects = [project("app", "default"), project("app", "other"), project("beta")];
    api.names = () => json({ pages: [], projects: [{ project: "app", workspace: "other" }, { project: "beta", workspace: "default" }] });
    await start(A);
    await open();
    await openMenu();
    type("other");
    // "beta" só existe uma vez e fica com o nome curto.
    await until(() => expect(options()).toEqual(["other/app | other/app", "beta | default/beta"]));
    await loaded();
    menu()!.querySelectorAll<HTMLElement>('[role="option"]')[0]!.click();
    await settle(2);
    expect(composer().value).toBe("@other/app ");
    const [message] = await send();
    expect(message!.mentions).toEqual([{ project: "app", workspace: "other" }]);
  });

  it("com texto, cada busca faz um pedido só, e a ordem é a do servidor", async () => {
    api.names = () =>
      json({
        pages: [seeded, { ...seeded, path: "a.md", title: "A" }],
        projects: [{ project: "zeta", workspace: "e2e-ws" }, { project: "alpha", workspace: "default" }],
      });
    await start(A);
    await open();
    await openMenu();
    expect(searches()).toEqual([]);
    net.calls.length = 0;
    type("seme");
    await until(() =>
      expect(options()).toEqual([
        "zeta | e2e-ws/zeta",
        "alpha | default/alpha",
        "Página semeada do E2E | e2e-ws/e2e-proj",
        "A | e2e-ws/e2e-proj",
      ]),
    );
    expect(net.calls.map((call) => call.url)).toEqual(["/api/v1/names?q=seme&limit=8"]);
    await loaded();
    menu()!.querySelectorAll<HTMLElement>('[role="option"]')[2]!.click();
    await settle(2);
    expect(composer().value).toBe("@Página semeada do E2E ");
    const [message] = await send();
    expect(message!.mentions).toEqual([{ path: "notes/x.md", project: "e2e-proj", workspace: "e2e-ws" }]);
  });

  it("a resposta atrasada de uma busca velha não troca a lista", async () => {
    const held = new Map<string, (response: Response) => void>();
    api.names = (query) => new Promise((resolve) => held.set(query, resolve));
    await start(A);
    await open();
    await openMenu();
    type("se");
    await until(() => expect(held.has("se")).toBe(true));
    type("me");
    await until(() => expect(held.has("seme")).toBe(true));
    held.get("seme")!(json({ pages: [seeded], projects: [] }));
    await until(() => expect(options()).toEqual(["Página semeada do E2E | e2e-ws/e2e-proj"]));
    held.get("se")!(json({ pages: [{ ...seeded, title: "Old" }], projects: [] }));
    await settle();
    expect(options()).toEqual(["Página semeada do E2E | e2e-ws/e2e-proj"]);
  });

  /** Como a rede: cada pedido espera a resposta do teste, e cancelar o rejeita. */
  function holdNames() {
    const asked: { answer: (title: string) => void; cancelled: boolean; query: string }[] = [];
    api.names = (query, signal) =>
      new Promise((resolve, reject) => {
        const one = {
          answer: (title: string) => resolve(json({ pages: [{ ...seeded, title }], projects: [] })),
          cancelled: false,
          query,
        };
        signal?.addEventListener("abort", () => {
          one.cancelled = true;
          reject(new DOMException("aborted", "AbortError"));
        });
        asked.push(one);
      });
    return asked;
  }
  const state = (asked: ReturnType<typeof holdNames>) => asked.map(({ cancelled, query }) => ({ cancelled, query }));

  it("a busca nova cancela o pedido da anterior, sem falha na tela nem resto no cache", async () => {
    const asked = holdNames();
    await start(A);
    await open();
    await openMenu();
    type("se");
    await until(() => expect(state(asked)).toEqual([{ cancelled: false, query: "se" }]));
    type("m");
    const failures: string[] = [];
    const watch = new MutationObserver(() => {
      if (panel()!.textContent!.includes("Could not search")) failures.push(menu()!.textContent!);
    });
    watch.observe(panel()!, { characterData: true, childList: true, subtree: true });
    await until(() => expect(state(asked)).toEqual([{ cancelled: true, query: "se" }, { cancelled: false, query: "sem" }]));
    asked[1]!.answer("Semana");
    await until(() => expect(options()).toEqual(["Semana | e2e-ws/e2e-proj"]));
    watch.disconnect();
    expect(failures).toEqual([]);
    expect(queryClient.getQueryData(["shell", "names", "se"])).toBeUndefined();
    expect(queryClient.getQueryState(["shell", "names", "se"])?.error ?? null).toBeNull();
    // Voltar ao texto cancelado pede de novo.
    const field = composer();
    field.dispatchEvent(new InputEvent("beforeinput", { bubbles: true }));
    field.setRangeText("", 3, 4, "end");
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await until(() => expect(state(asked)[2]).toEqual({ cancelled: false, query: "se" }));
    asked[2]!.answer("Semente");
    await until(() => expect(options()).toEqual(["Semente | e2e-ws/e2e-proj"]));
    // Cancelar não libera a lista antiga, ainda à vista: Enter espera a busca do texto atual.
    type("x");
    await until(() => expect(asked).toHaveLength(4));
    type("y");
    await until(() => expect(asked).toHaveLength(5));
    expect(asked[3]!.cancelled).toBe(true);
    expect(options()).toEqual(["Semente | e2e-ws/e2e-proj"]);
    key(composer(), "Enter");
    await settle(2);
    expect(composer().value).toBe("@sexy");
    expect(net.turns).toEqual([]);
  });

  it("fechar o menu cancela o pedido em curso, e um já respondido fica no cache", async () => {
    const asked = holdNames();
    await start(A);
    await open();
    await openMenu();
    type("se");
    await until(() => expect(asked).toHaveLength(1));
    asked[0]!.answer("Semana");
    await until(() => expect(options()).toEqual(["Semana | e2e-ws/e2e-proj"]));
    type("m");
    await until(() => expect(asked).toHaveLength(2));
    key(composer(), "Escape");
    await until(() => expect(menu()).toBeNull());
    expect(state(asked)).toEqual([{ cancelled: false, query: "se" }, { cancelled: true, query: "sem" }]);
    expect(queryClient.getQueryData(["shell", "names", "se"])).toBeDefined();
    expect(queryClient.getQueryData(["shell", "names", "sem"])).toBeUndefined();
  });

  it("dois campos com o mesmo texto dividem o pedido: fechar um não tira a resposta do outro", async () => {
    const asked = holdNames();
    await start(A);
    const [closed, kept] = [new AbortController(), new AbortController()];
    const first = findMentions(queryClient, "se", null, closed.signal).then(() => "ok", () => "cancelled");
    const second = findMentions(queryClient, "se", null, kept.signal);
    closed.abort();
    await settle();
    expect(state(asked)).toEqual([{ cancelled: false, query: "se" }]);
    asked[0]!.answer("Semana");
    expect((await second).pages.map((page) => page.label)).toEqual(["Semana"]);
    await first;
    // Sem ninguém esperando, o pedido é cancelado.
    const [one, other] = [new AbortController(), new AbortController()];
    const both = [one, other].map(({ signal }) => findMentions(queryClient, "sem", null, signal).then(() => "ok", () => "cancelled"));
    one.abort();
    other.abort();
    expect(await Promise.all(both)).toEqual(["cancelled", "cancelled"]);
    expect(state(asked)[1]).toEqual({ cancelled: true, query: "sem" });
  });

  it("num servidor sem a rota, vale a busca de antes; outra falha é falha", async () => {
    api.found = { be: [hit("Found", "beta")] };
    await start(A);
    await open();
    await openMenu();
    type("be");
    await until(() => expect(options()).toEqual(["beta | default/beta", "Found | default/beta"]));
    expect(searches().map((url) => url.pathname)).toEqual(["/api/v1/names", "/api/v1/search"]);
    api.names = () => json({ error: "boom" }, 500);
    type("t");
    await until(() => expect(menu()!.textContent).toContain("Could not search"));
    expect(searches().map((url) => url.pathname)).toEqual(["/api/v1/names", "/api/v1/search", "/api/v1/names"]);
  });

  it("sem letra nem número não há pedido", async () => {
    api.names = () => json({ error: "bad request" }, 400);
    await start(A);
    await open();
    await openMenu();
    type("-");
    await until(() => expect(menu()!.textContent).toContain("No project or page found"));
    expect(searches()).toEqual([]);
  });
});

describe("o destaque da menção", () => {
  const backdrop = (scope: ParentNode = panel()!) =>
    scope.querySelector<HTMLElement>('[data-testid="assistant-mention-backdrop"]')!;
  /** O texto sob cada fundo: na medida do testkit, um caractere por px, e 2px de folga. */
  const marks = (scope?: ParentNode) =>
    [...backdrop(scope).querySelectorAll<HTMLElement>("mark:not([hidden])")].map(({ style }) => {
      const from = Number.parseFloat(style.left) + 2;
      return backdrop(scope).textContent!.slice(from, from + Number.parseFloat(style.width) - 4);
    });
  const write = (text: string, caret = text.length) => {
    composer().value = text;
    composer().setSelectionRange(caret, caret);
    composer().dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
  };

  it("pinta a menção escolhida, some na hora em que o rótulo quebra e volta com ele", async () => {
    await start(A);
    await open();
    type("a@b @nobody ");
    expect(marks()).toEqual([]);
    write("");
    await mention("beta");
    type("and more");
    expect(marks()).toEqual(["@beta"]);
    expect(backdrop().textContent).toBe(composer().value);
    write("@bta and more", 2);
    expect(marks()).toEqual([]);
    write("@beta and more", 3);
    expect(marks()).toEqual(["@beta"]);
    write("see\n@beta and more", 4);
    expect(marks()).toEqual(["@beta"]);
    expect(backdrop().textContent).toBe("see\n@beta and more");
  });

  it("o leitor de tela não lê a camada, e o nome do campo é o mesmo", async () => {
    await start(A);
    await open();
    await mention("beta");
    expect(backdrop().getAttribute("aria-hidden")).toBe("true");
    expect(backdrop().contains(composer())).toBe(false);
    expect(composer().getAttribute("aria-label")).toBe("Ask about the memory…");
  });

  it("o que passa do teto fica sem destaque", async () => {
    api.projects = Array.from({ length: 11 }, (_, index) => project(`proj-${String.fromCharCode(97 + index)}`));
    await start(A);
    await open();
    for (const one of api.projects.slice(0, 10)) await mention(one.project_name);
    const ten = composer().value;
    write(ten.replace("@proj-a ", ""), 0);
    composer().setSelectionRange(composer().value.length, composer().value.length);
    await mention("proj-k");
    write(`${composer().value}@proj-a `);
    expect(limit()).toContain("up to 10");
    expect(marks()).toHaveLength(10);
    expect(marks()).not.toContain("@proj-a");
  }, 20_000);

  it("acompanha a rolagem do campo", async () => {
    await start(A);
    await open();
    await mention("beta");
    composer().scrollTop = 37;
    composer().dispatchEvent(new Event("scroll"));
    expect((backdrop().firstElementChild as HTMLElement).style.transform).toBe("translateY(-37px)");
  });

  it("o zoom da página, que muda as letras e não o campo, refaz o destaque", async () => {
    await start(A);
    await open();
    await mention("beta");
    const box = () => {
      const { left, top, width } = backdrop().querySelector<HTMLElement>("mark:not([hidden])")!.style;
      return { left, top, width };
    };
    expect(box()).toEqual({ left: "-2px", top: "0px", width: "9px" });
    const measured = vi.spyOn(Range.prototype, "getClientRects").mockReturnValue(
      [new DOMRect(30, 20, 40, 20)] as unknown as DOMRectList,
    );
    try {
      window.dispatchEvent(new Event("resize"));
      expect(box()).toEqual({ left: "28px", top: "20px", width: "44px" });
    } finally {
      measured.mockRestore();
    }
  });

  it("vale também ao editar uma pergunta antiga, e não aparece num servidor sem menções", async () => {
    await start(A);
    await open();
    await mention("beta");
    type("status?");
    await send();
    await answer();
    panel()!.querySelector<HTMLButtonElement>('button[aria-label="Edit question"]')!.click();
    await settle();
    const edit = panel()!.querySelector<HTMLElement>('[data-testid="assistant-edit"]')!;
    expect(marks(edit)).toEqual(["@beta"]);
    net.status = { available: true, reason: "ok" };
    await queryClient.refetchQueries({ queryKey: ["assistant", "status"] });
    await settle();
    expect(marks(edit)).toEqual([]);
  });
});

describe("apagar junto de uma menção", () => {
  /** O pedido do navegador para apagar; diz se o app apagou no lugar dele. */
  const erase = (inputType: string, event: InputEventInit = {}): boolean => {
    const taken = !composer().dispatchEvent(
      new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType, ...event }),
    );
    flush();
    return taken;
  };
  const caret = (at: number, to = at) => composer().setSelectionRange(at, to);

  it.each(["deleteContentBackward", "deleteWordBackward"])("%s no fim do rótulo tira só a menção do cursor", async (type_) => {
    await start(A);
    await open();
    await mention("beta");
    await mention("beta");
    caret(5);
    expect(erase(type_)).toBe(true);
    expect(composer().value).toBe(" @beta ");
    expect([composer().selectionStart, composer().selectionEnd]).toEqual([0, 0]);
    expect(menu()).toBeNull();
    caret(6);
    expect(erase(type_)).toBe(true);
    expect(composer().value).toBe("  ");
    type("what?");
    const [message] = await send();
    expect(message!.mentions).toBe(undefined);
  });

  it.each([
    ["deleteContentBackward", "a de trás", 0],
    ["deleteContentForward", "a da frente", 13],
  ])("entre duas coladas, %s tira %s", async (inputType, _which, left) => {
    api.found = { over: [hit("Overview (x)", "beta")] };
    await start(A);
    await open();
    await pick("over", "Overview (x) | default/beta");
    composer().value = "@Overview (x)@Overview (x)";
    composer().dispatchEvent(new InputEvent("input", { bubbles: true }));
    flush();
    caret(13);
    expect(erase(inputType)).toBe(true);
    expect(composer().value).toBe("@Overview (x)");
    expect(composer().selectionStart).toBe(left);
  });

  it("no resto, vale o navegador", async () => {
    await start(A);
    await open();
    await mention("beta");
    type("@nobody");
    // "@beta @nobody"
    const native: [string, number, number?, InputEventInit?][] = [
      ["deleteContentBackward", 6],
      ["deleteContentBackward", 3],
      ["deleteWordBackward", 3],
      ["deleteContentForward", 3],
      ["deleteContentForward", 5],
      ["deleteContentBackward", 13],
      ["deleteWordBackward", 13],
      ["deleteContentBackward", 0, 5],
      ["deleteContentBackward", 2, 5],
      ["deleteSoftLineBackward", 5],
      ["deleteHardLineBackward", 5],
      ["insertText", 5],
      ["deleteContentBackward", 5, 5, { isComposing: true }],
      ["deleteContentBackward", 5, 5, { cancelable: false }],
    ];
    for (const [inputType, from, to, event] of native) {
      caret(from, to);
      expect([inputType, from, erase(inputType, event)]).toEqual([inputType, from, false]);
      expect(composer().value).toBe("@beta @nobody");
    }
    caret(5);
    expect(erase("deleteContentBackward")).toBe(true);
    expect(composer().value).toBe(" @nobody");
  });
});
