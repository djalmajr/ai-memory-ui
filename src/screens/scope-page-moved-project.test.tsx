import { createBrowserHistory } from "@tanstack/solid-router";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  A,
  ask,
  bob,
  button,
  card,
  host,
  json,
  net,
  open,
  panel,
  router,
  setUpApp,
  settle,
  start,
  tearDownApp,
} from "~/components/assistant-app.testkit";
import { mergeProposal, mergeReport, moveProposal, renameProposal } from "~/lib/assistant-operations.testkit";
import { useAssistantThread } from "~/lib/assistant-thread";
import { applyServerIdentity, refreshTier, signOut } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";

// O editor de página: grava só por cima da versão que leu, também quando um cartão
// do assistente muda o projeto dela. O app é o real; o servidor falso guarda projetos
// e páginas e responde à gravação pelo contrato do engine (`docs/frontend-api.md`).

const PAGE = "notes/old.md";
const EDIT = `/s/default/beta/pages/${PAGE}?mode=edit`;
interface Stored {
  body: string;
  id: string;
}
type Pages = Record<string, Stored>;
interface Sent {
  body: string;
  create_only?: boolean;
  expected_page_id?: string | null;
  path: string;
  project: string;
  workspace: string;
}
let server: Map<string, Pages>;
/** Como a próxima operação termina para quem pediu. */
let ends: "lost" | "network" | "ok" | "refused";
/** O que chegou à rota de gravação, e o que o servidor respondeu. */
let sent: Array<Sent & { status: number }>;
let versions: number;

const version = (body: string): Stored => ({ body, id: `v${(versions += 1)}` });
const put = (at: string, path: string, body: string) => {
  server.set(at, { ...server.get(at), [path]: version(body) });
};
const bodyAt = (at: string, path = PAGE) => server.get(at)?.[path]?.body;

const run: Record<string, () => unknown> = {
  "/admin/merge-project": () => {
    const from = server.get("default/beta")!;
    const into = server.get("default/alpha")!;
    // Só a página que os dois tinham ganha uma versão nova.
    for (const [path, page] of Object.entries(from)) {
      into[path] = into[path] ? version(`${into[path].body}\n${page.body}`) : page;
    }
    server.delete("default/beta");
    return { ...mergeReport, dry_run: false };
  },
  "/admin/move-project": () => change("default/beta", "archive/beta"),
};
const rename = () => ({ ...change("default/beta", "default/gamma"), from: "beta", to: "gamma" });
function change(from: string, to: string) {
  const pages = server.get(from);
  if (pages) server.set(to, pages);
  server.delete(from);
  return { from, to };
}

/** A gravação, como o engine a decide. */
function write(request: Sent): Response {
  const at = `${request.workspace}/${request.project}`;
  const answer = (status: number, body: object) => {
    sent.push({ ...request, status });
    return json(body, status);
  };
  const conditional = request.expected_page_id != null || request.create_only === true;
  const pages = server.get(at);
  if (conditional && !pages) return answer(404, { error: `project '${request.project}' not found` });
  const current = pages?.[request.path]?.id;
  if (conditional && current !== (request.create_only ? undefined : request.expected_page_id)) {
    return answer(409, { code: "precondition_failed", error: "precondition failed" });
  }
  put(at, request.path, request.body);
  return answer(200, { page_id: server.get(at)![request.path]!.id, path: request.path });
}

beforeEach(() => {
  setUpApp();
  run["/admin/rename-project"] = rename;
  versions = 0;
  server = new Map();
  put("default/alpha", "notes/other.md", "# Other");
  put("default/beta", PAGE, "# Old");
  ends = "ok";
  sent = [];
  net.route = async (url, init) => {
    const { pathname } = new URL(url, "http://localhost");
    const operation = run[pathname];
    if (operation) {
      if (JSON.parse(String(init?.body)).confirm === false) return json(mergeReport);
      if (ends === "refused") return json({ error: "no" }, 409);
      const answer = operation();
      if (ends === "network") throw new TypeError("Failed to fetch");
      return ends === "ok" ? json(answer) : json({}, 504);
    }
    if (pathname === "/admin/write-page") return write(JSON.parse(String(init?.body)) as Sent);
    const [, workspace, project, rest = ""] = /\/workspaces\/([^/]+)\/projects\/([^/]+)\/?(.*)$/.exec(pathname) ?? [];
    if (!project) return fallback(pathname);
    const pages = server.get(`${workspace}/${project}`);
    if (!pages) return json({ error: `project '${project}' not found in workspace '${workspace}'` }, 404);
    if (rest.startsWith("pages/")) {
      const path = rest.slice("pages/".length);
      const page = pages[path];
      if (!page) return json({ error: "page not found" }, 404);
      return json({ ...meta(path), backlinks: [], body_markdown: page.body, frontmatter: {}, id: page.id, links: [], pinned: false, project, workspace });
    }
    return json(rest === "pages" || rest === "recent" ? Object.keys(pages).map(meta) : rest === "handoffs" ? { handoffs: [] } : []);
  };
});
afterEach(async () => {
  // Toda gravação leva uma pré-condição, e só uma.
  for (const { create_only, expected_page_id } of sent) {
    expect([create_only === true, typeof expected_page_id === "string"].filter(Boolean)).toHaveLength(1);
  }
  vi.restoreAllMocks();
  await tearDownApp();
});

const meta = (path: string) => ({ kind: "note", path, tier: "core", title: path, updated_at: null });
/** As rotas que não são de um projeto ficam com as respostas comuns do kit. */
function fallback(pathname: string): Response {
  if (pathname.endsWith("/auth/me")) return json(net.me);
  if (pathname.endsWith("/assistant/status")) return json(net.status);
  if (pathname.endsWith("/assistant/operations")) return json({ operations: net.operations });
  return json([]);
}

const CHANGED = "This page changed since you opened it. Your text is still here.";
const MISSING = "The project may have changed its name. Nothing was saved.";
const answers = () => sent.map(({ project, status }) => [project, status]);
const editor = () => host.querySelector<HTMLElement>('[data-testid="page-editor"]');
const said = () => editor()!.querySelector('[role="alert"]')?.textContent ?? null;
const status = () => card().dataset.status;
const names = () => [...server.keys()].sort();
const path = () => router.latestLocation.pathname;
const icon = (label: string) => host.querySelector<HTMLButtonElement>(`#page-body-actions button[aria-label="${label}"]`)!;
const leaveDialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
/** Confirma a pergunta de saída com texto não salvo. */
async function confirmLeave(): Promise<void> {
  await settle(20);
  expect(leaveDialogs()).toHaveLength(1);
  leaveDialogs()
    .flatMap((dialog) => [...dialog.querySelectorAll<HTMLButtonElement>("button")])
    .find((one) => one.textContent?.trim() === "Leave without saving")!.click();
  await settle(60);
}

function type(text: string): void {
  const area = editor()!.querySelector<HTMLElement>('[contenteditable="true"]')!;
  (area.querySelector("p, h1, .cm-line") ?? area).append(text);
}

async function save(): Promise<void> {
  icon("Save").click();
  await settle(30);
}

async function edit(at = EDIT): Promise<void> {
  // O turno do assistente é um stream do kit: a rota falsa não o atende.
  const route = net.route!;
  net.route = (url, init) => (url.endsWith("/assistant/turn") ? undefined : route(url, init));
  await start(at);
  await open();
  await vi.waitFor(() => {
    flush();
    expect(editor()).not.toBeNull();
  }, { timeout: 5000 });
}

async function propose(proposal: object): Promise<void> {
  const turn = await ask("do it");
  turn.push("proposal", proposal);
  turn.push("answer", { citations: [], text: "Here it is." });
  turn.push("done");
  await settle();
}

async function execute(proposal: { operation: string }): Promise<void> {
  await propose(proposal);
  if (proposal.operation === "merge_project") {
    button("Preview", card())!.click();
    await settle(30);
    const field = card().querySelector("input")!;
    field.value = "beta";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    flush();
  }
  button("Execute", card())!.click();
  await settle(40);
}

describe("the text of an open editor stays", () => {
  it.each([
    ["rename", "lost", renameProposal],
    ["rename", "network", renameProposal],
    ["rename", "ok", renameProposal],
    ["move", "lost", moveProposal],
    ["move", "ok", moveProposal],
    ["merge", "lost", mergeProposal],
    ["merge", "ok", mergeProposal],
  ] as const)("after a %s whose answer is %s, and after coming back to the tab", async (_name, end, proposal) => {
    ends = end;
    await edit();
    const before = editor();
    type("MINE");
    await settle();
    queryClient.setQueryData(["shell", "projects"], []);
    await execute(proposal);
    expect(status()).toBe(end === "ok" ? "done" : "failed");
    expect(editor()).toBe(before);
    expect(editor()!.textContent).toContain("MINE");
    expect(queryClient.getQueryState(["shell", "projects"])?.isInvalidated, "the general lists refresh").toBe(true);

    // Voltar à aba refaz o que está velho, também a conferência do projeto.
    await queryClient.refetchQueries({ queryKey: ["recent", "default", "beta"] });
    await settle();
    expect(editor()).toBe(before);
    expect(editor()!.textContent).toContain("MINE");
  });

  it("an answer that was lost does not ask again for what is of the projects in the card", async () => {
    ends = "lost";
    await edit();
    const mine = [["recent", "default", "beta", 1], ["page", "default", "beta", PAGE]];
    await execute(renameProposal);
    for (const key of mine) expect(queryClient.getQueryState(key)?.isInvalidated, key.join("/")).toBe(false);
  });

  it("a project that is gone still says so to who only reads", async () => {
    await edit(`/s/default/beta/pages/${PAGE}?mode=edit`);
    await router.navigate({ search: {}, to: `/s/default/beta/pages/${PAGE}` } as never);
    await settle();
    server.delete("default/beta");
    await queryClient.refetchQueries({ queryKey: ["recent", "default", "beta"] });
    await settle();
    expect(host.textContent).toContain("Path not found");
  });
});

it("who only reads and has `?mode=edit` in the address sees that the project is gone", async () => {
  net.me = { ...bob, capabilities: { ...bob.capabilities, admin: false, user_management: false }, role: "user" };
  applyServerIdentity(net.me);
  await start(EDIT);
  await settle(30);
  expect(host.textContent).toContain("Old");
  expect(editor()).toBeNull();
  server.delete("default/beta");
  await queryClient.refetchQueries({ queryKey: ["recent", "default", "beta"] });
  await settle();
  expect(host.textContent).toContain("Path not found");
});

/** Escreve no fim do texto e espera a tela. */
async function typeText(text: string): Promise<void> {
  type(text);
  await settle();
}

function namePage(value: string): void {
  const field = editor()!.querySelector("input")!;
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  flush();
}

/** Prende o próximo pedido que `matches`: antes de chegar ao servidor, ou só a resposta. */
function stall(matches: RegExp, what: "answer" | "request" = "answer"): () => void {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => (release = resolve));
  const route = net.route!;
  let caught = false;
  net.route = (url, init) => {
    if (caught || !matches.test(url)) return route(url, init);
    caught = true;
    const limit = new Promise<never>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    });
    const answer = what === "request" ? wait.then(() => route(url, init)!) : Promise.resolve(route(url, init)!);
    return Promise.race([wait.then(() => answer), limit]);
  };
  return release;
}
const WRITE = /\/admin\/write-page$/;

async function back(): Promise<void> {
  router.history.back();
  await settle(40);
}
/** Pede outra tela sem esperar por ela: o editor pode segurar a navegação. */
const leaveTo = (to: string) => void router.navigate({ to } as never);
async function elsewhere(): Promise<void> {
  await router.navigate({ to: "/s/default/alpha" } as never);
  await settle();
  expect(editor()).toBeNull();
}

describe("saving after a card changed the project", () => {
  it.each([
    ["rename", renameProposal, "default", "gamma"],
    ["move", moveProposal, "archive", "beta"],
    ["merge", mergeProposal, "default", "alpha"],
  ])("a %s: the text goes to the project that stayed, and the old one does not come back", async (_name, proposal, workspace, project) => {
    await edit();
    await typeText(" MINE");
    await execute(proposal);
    const before = names();
    await save();
    expect(sent).toEqual([expect.objectContaining({ expected_page_id: "v2", project, status: 200, workspace })]);
    expect(bodyAt(`${workspace}/${project}`)).toContain("MINE");
    expect(names()).toEqual(before);
    expect(names()).not.toContain("default/beta");
    expect(path()).toBe(`/s/${workspace}/${project}/pages/${PAGE}`);
    expect(editor()).toBeNull();
  });

  it("two operations in a row: the text goes to the last address", async () => {
    await edit();
    await typeText(" MINE");
    await execute(renameProposal);
    run["/admin/rename-project"] = () => ({ ...change("default/gamma", "default/delta"), from: "gamma", to: "delta" });
    const again = { ...renameProposal, body: { ...renameProposal.body, to: "delta" }, id: "again" };
    await propose({ ...again, target: { ...renameProposal.target, project: "gamma", to: "delta" } });
    button("Execute", [...host.querySelectorAll("[data-proposal-id]")].at(-1)!)!.click();
    await settle(40);
    await save();
    expect(answers()).toEqual([["delta", 200]]);
    expect(names()).toEqual(["default/alpha", "default/delta"]);
  });

  it.each([
    ["the project that went away", EDIT],
    ["the project that stayed", `/s/default/alpha/pages/${PAGE}?mode=edit`],
  ])("a page joined by the merge is not overwritten from %s", async (_name, at) => {
    put("default/alpha", PAGE, "# Theirs");
    await edit(at);
    await typeText(" MINE");
    await execute(mergeProposal);
    await save();
    expect(answers()).toEqual([["alpha", 409]]);
    expect(bodyAt("default/alpha")).toBe("# Theirs\n# Old");
    expect(said()).toContain(CHANGED);
    expect(editor()!.textContent).toContain("MINE");
    const link = editor()!.querySelector("a")!;
    expect([link.getAttribute("href"), link.target]).toEqual([`/s/default/alpha/pages/${PAGE}`, "_blank"]);
  });

  it("a new page goes to the new name, but not over one that is already there", async () => {
    await edit("/s/default/beta/pages/?mode=edit");
    namePage(PAGE);
    await typeText("MINE");
    await execute(renameProposal);
    await save();
    expect(sent).toEqual([expect.objectContaining({ create_only: true, project: "gamma", status: 409 })]);
    expect(bodyAt("default/gamma")).toBe("# Old");
    expect(said()).toContain("There is already a page at this path. Nothing was saved");
    expect(editor()!.querySelector("a")!.getAttribute("href")).toBe(`/s/default/gamma/pages/${PAGE}`);
    namePage("notes/new.md");
    await save();
    expect(answers().at(-1)).toEqual(["gamma", 200]);
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
    expect(path()).toBe("/s/default/gamma/pages/notes/new.md");
  });

  it("cancelling goes to the page where it is now", async () => {
    await edit();
    await execute(renameProposal);
    icon("Cancel").click();
    await settle();
    expect(path()).toBe(`/s/default/gamma/pages/${PAGE}`);
    expect(editor()).toBeNull();
    expect(host.textContent).not.toContain("Path not found");
  });

  it("[rev3-again] back to the editor of the old name: nothing is saved, and the old project stays gone", async () => {
    await edit();
    await elsewhere();
    await execute(renameProposal);
    await back();
    await typeText(" AFTER");
    await save();
    expect(answers()).toEqual([["beta", 404]]);
    expect(said()).toContain(MISSING);
    expect(editor()!.textContent).toContain("AFTER");
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
  });
});

describe("saving when it is not known how the operation ended", () => {
  it("the project is gone: nothing is saved, and the text stays", async () => {
    ends = "lost";
    await edit();
    await typeText(" MINE");
    await execute(renameProposal);
    await save();
    expect(answers()).toEqual([["beta", 404]]);
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
    expect(said()).toContain(MISSING);
    expect(editor()!.textContent).toContain("MINE");
    expect(editor()!.querySelector("a")).toBeNull();

    // Tentar de novo no cartão diz para onde o projeto foi: agora dá para salvar.
    ends = "ok";
    button("Try again", card())!.click();
    await settle(40);
    expect(status()).toBe("done");
    await save();
    expect(answers().at(-1)).toEqual(["gamma", 200]);
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
  });

  it("the project is still there: the text is saved in it", async () => {
    run["/admin/rename-project"] = () => ({});
    ends = "lost";
    await edit();
    await typeText(" MINE");
    await execute(renameProposal);
    await save();
    expect(answers()).toEqual([["beta", 200]]);
  });
});

describe("leaving while the text is being written", () => {
  const HIT = { kind: "note", path: "notes/other.md", project: "alpha", rank: 1, snippet: "x", title: "Other", workspace: "default" };
  const OTHER = `${A}/pages/notes/other.md`;
  const ways: Array<[string, string, () => Promise<unknown> | void, () => Promise<unknown> | void]> = [
    ["a link of the screen", "/workspaces", () => {}, () => host.querySelector<HTMLElement>('a[href="/workspaces"]')!.click()],
    [
      "a mention in a question",
      A,
      async () => {
        useAssistantThread().send("see @alpha", null, [{ label: "alpha", project: "alpha", start: 4, workspace: "default" }]);
        await settle();
      },
      () => panel()!.querySelector<HTMLElement>(`a[href="${A}"]`)!.click(),
    ],
    [
      "the link of a finished card",
      "/s/default/omega",
      async () => {
        run["/admin/rename-project"] = () => ({ ...change("default/alpha", "default/omega"), from: "alpha", to: "omega" });
        const { body, target } = renameProposal;
        const other = { ...renameProposal, body: { ...body, to: "omega" }, target: { ...target, project: "alpha", to: "omega" } };
        await execute(other);
      },
      () => card().querySelector<HTMLElement>('a[href="/s/default/omega"]')!.click(),
    ],
    [
      "the command palette",
      OTHER,
      () => {},
      async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { cancelable: true, ctrlKey: true, key: "k" }));
        await settle();
        const field = document.querySelector<HTMLInputElement>('[data-testid="palette-input"]')!;
        field.value = "other";
        field.dispatchEvent(new Event("input", { bubbles: true }));
        await settle(20);
        [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((one) => one.textContent!.includes("Other"))!.click();
      },
    ],
  ];
  const withSearch = () => {
    const route = net.route!;
    net.route = (url, init) => (url.includes("/search?") ? json([HIT]) : route(url, init));
  };

  it.each(ways)("by %s: it waits, and goes when the text is saved", async (_name, to, prepare, leave) => {
    withSearch();
    await edit();
    await prepare();
    await typeText(" MINE");
    const release = stall(WRITE);
    await save();
    await leave();
    await settle(20);
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
    expect(editor()!.textContent).toContain("MINE");
    expect(icon("Save").querySelector(".animate-spin"), "it says that it is saving").not.toBeNull();
    release();
    await settle(40);
    expect(path()).toBe(to);
    expect(editor()).toBeNull();
    expect(bodyAt("default/beta")).toContain("MINE");
  });

  it.each(ways)("by %s: refused, the person stays with the text and the notice", async (_name, to, prepare, leave) => {
    withSearch();
    await edit();
    await prepare();
    await typeText(" MINE");
    put("default/beta", PAGE, "# Theirs");
    const release = stall(WRITE);
    await save();
    await leave();
    await settle(20);
    release();
    await settle(40);
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
    expect(editor()!.textContent).toContain("MINE");
    expect(said()).toContain(CHANGED);
    expect(icon("Save").querySelector(".animate-spin")).toBeNull();
    // Sem gravação em curso, sair pergunta: o texto continua não salvo.
    leaveTo(to);
    await confirmLeave();
    expect(path()).toBe(to);
  });

  it.each([
    ["the server fails", () => json({ error: "disk" }, 500)],
    ["the network fails", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("%s: the person stays with the text and can leave after", async (_name, answer) => {
    await edit();
    await typeText(" MINE");
    const route = net.route!;
    net.route = (url, init) => (WRITE.test(url) ? answer() : route(url, init));
    const release = stall(WRITE, "request");
    await save();
    leaveTo(A);
    release();
    await settle(40);
    expect(editor()!.textContent).toContain("MINE");
    expect(said()).not.toBeNull();
    // Sem gravação em curso, sair pergunta: o texto continua não salvo.
    leaveTo(A);
    await confirmLeave();
    expect(path()).toBe(A);
  });

  it("Cancel waits too: saved, it shows the page; refused, the text stays", async () => {
    await edit();
    await typeText(" MINE");
    put("default/beta", PAGE, "# Theirs");
    let release = stall(WRITE);
    await save();
    icon("Cancel").click();
    await settle(20);
    release();
    await settle(40);
    expect(editor()!.textContent).toContain("MINE");
    // Depois da recusa, sair pergunta: confirma para abrir a versão atual.
    icon("Cancel").click();
    await confirmLeave();
    icon("Edit").click();
    await settle();
    await typeText(" AGAIN");
    release = stall(WRITE);
    await save();
    icon("Cancel").click();
    await settle(20);
    expect(editor()).not.toBeNull();
    release();
    await settle(40);
    expect(editor()).toBeNull();
    expect(host.textContent).toContain("AGAIN");
  });

  it("two attempts: only the last place is opened", async () => {
    await edit();
    await typeText(" MINE");
    const release = stall(WRITE);
    await save();
    const seen: string[] = [];
    router.history.subscribe(({ location }) => seen.push(location.pathname));
    leaveTo(A);
    await settle();
    leaveTo("/workspaces");
    await settle();
    release();
    await settle(40);
    expect(seen).toEqual(["/workspaces"]);
    expect(path()).toBe("/workspaces");
  });

  it("who goes on writing while waiting stays, with the new text", async () => {
    await edit();
    await typeText(" FIRST");
    const release = stall(WRITE);
    await save();
    leaveTo(A);
    await settle();
    await typeText(" SECOND");
    release();
    await settle(40);
    expect(editor()!.textContent).toContain("FIRST SECOND");
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
    await save();
    expect(answers()).toEqual([["beta", 200], ["beta", 200]]);
  });

  it("a card renames the project during the wait: Cancel goes to the page in the new name", async () => {
    await edit();
    await typeText(" MINE");
    await propose(renameProposal);
    const release = stall(WRITE);
    await save();
    icon("Cancel").click();
    await settle();
    button("Execute", card())!.click();
    await settle(40);
    expect(status()).toBe("done");
    expect(editor()).not.toBeNull();
    release();
    await settle(40);
    expect(path()).toBe(`/s/default/gamma/pages/${PAGE}`);
    expect(editor()).toBeNull();
    expect(host.textContent).toContain("MINE");
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
  });

  it("no answer in 15 seconds: the person stays, and the late save does not go over the next one", async () => {
    const limits: AbortController[] = [];
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
      limits.push(new AbortController());
      return limits.at(-1)!.signal;
    });
    await edit();
    await typeText(" OLDER");
    const arrive = stall(WRITE, "request");
    await save();
    expect(timeout).toHaveBeenLastCalledWith(15_000);
    leaveTo(A);
    await settle();
    limits.at(-1)!.abort(new DOMException("timed out", "TimeoutError"));
    await settle(20);
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
    expect(said()).toBe("The server did not answer. Your text is still here.");
    expect(editor()!.textContent).toContain("OLDER");
    expect(icon("Save").disabled).toBe(false);
    // A espera acabou, mas o texto continua não salvo: sair pergunta.
    leaveTo(A);
    await confirmLeave();
    expect(path(), "the wait is over").toBe(A);
    await back();
    await typeText(" NEWER");
    await save();
    arrive();
    await settle(20);
    expect(answers()).toEqual([["beta", 200], ["beta", 409]]);
    expect(bodyAt("default/beta")).toContain("NEWER");
  });

  it("saved, but without an answer: the next save gets the usual notice", async () => {
    const limit = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(limit.signal);
    await edit();
    await typeText(" MINE");
    stall(WRITE);
    await save();
    limit.abort(new DOMException("timed out", "TimeoutError"));
    await settle(20);
    await save();
    expect(answers()).toEqual([["beta", 200], ["beta", 409]]);
    expect(said()).toContain(CHANGED);
  });

  it("the answer together with the limit: only one of them counts", async () => {
    const limit = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(limit.signal);
    await edit();
    await typeText(" MINE");
    const release = stall(WRITE);
    await save();
    leaveTo(A);
    await settle();
    release();
    limit.abort(new DOMException("timed out", "TimeoutError"));
    await settle(40);
    const left = editor() === null;
    expect(left ? path() : said()).toBe(left ? A : "The server did not answer. Your text is still here.");
    expect(bodyAt("default/beta")).toContain("MINE");
    // Ninguém fica retido; se o editor ficou aberto, sair pergunta.
    leaveTo("/workspaces");
    await settle(20);
    if (!left) await confirmLeave();
    expect(path(), "nobody is held").toBe("/workspaces");
  });

  it("signing out does not wait, and the place the person was going to is not opened", async () => {
    await edit();
    await typeText(" MINE");
    const release = stall(WRITE);
    await save();
    leaveTo(A);
    await settle();
    net.me = null;
    await signOut();
    leaveTo("/login");
    await settle(20);
    expect(path()).toBe("/login");
    release();
    await settle(40);
    expect(path()).toBe("/login");
    expect(host.textContent).not.toContain("MINE");
  });

  it("another person during the wait does not go where the first one was going", async () => {
    await edit();
    await typeText(" MINE");
    const release = stall(WRITE);
    await save();
    leaveTo(A);
    await settle();
    net.me = bob;
    applyServerIdentity(net.me);
    await settle(40);
    release();
    await settle(40);
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
  });

  it.each([
    ["the server says so", () => void applyServerIdentity(null)],
    [
      "checking it fails",
      async () => {
        const route = net.route!;
        net.route = (url, init) =>
          url.endsWith("/auth/me") ? Promise.reject(new TypeError("Failed to fetch")) : route(url, init);
        await refreshTier();
      },
    ],
  ])("the session is lost, %s: the login opens at once", async (_name, lose) => {
    await edit();
    await typeText(" MINE");
    stall(WRITE);
    await save();
    net.me = null;
    await lose();
    await settle(40);
    expect(path()).toBe("/login");
    expect(editor()).toBeNull();
  });

  describe("with the history of the browser", () => {
    let history: ReturnType<typeof createBrowserHistory>;
    beforeEach(() => window.history.pushState(null, "", A));
    afterEach(() => history.destroy());
    const address = () => window.location.pathname;
    const pops = async (steps: number) => {
      for (let step = 0; step < steps; step += 1) {
        window.history.back();
        await settle(20);
      }
    };

    async function editFrom(): Promise<void> {
      history = createBrowserHistory();
      await start(A, history);
      await router.navigate({ to: "/workspaces" } as never);
      await settle();
      leaveTo(EDIT);
      await vi.waitFor(() => {
        flush();
        expect(editor()).not.toBeNull();
      }, { timeout: 5000 });
      await typeText(" MINE");
    }

    it.each([[1, "/workspaces"], [2, A]])("Back pressed %i time(s): it waits, and goes when the text is saved", async (steps, to) => {
      await editFrom();
      const release = stall(WRITE);
      await save();
      await pops(steps);
      expect(editor()!.textContent).toContain("MINE");
      release();
      await settle(40);
      expect(editor()).toBeNull();
      expect([address(), path()]).toEqual([to, to]);
    });

    it.each([1, 2])("Back pressed %i time(s): refused, the editor and its address stay", async (steps) => {
      await editFrom();
      put("default/beta", PAGE, "# Theirs");
      const before = editor();
      const release = stall(WRITE);
      await save();
      await pops(steps);
      release();
      await settle(60);
      expect(editor()).toBe(before);
      expect(said()).toContain(CHANGED);
      expect([address(), path()]).toEqual([`/s/default/beta/pages/${PAGE}`, `/s/default/beta/pages/${PAGE}`]);
      // Sem gravação em curso, o Voltar pergunta: o texto continua não salvo.
      if (steps === 1) {
        await pops(1);
        await confirmLeave();
        expect([address(), path()]).toEqual(["/workspaces", "/workspaces"]);
        return;
      }
      // Dois Voltar durante a gravação recusada dessincronizam navegador e
      // roteador: o primeiro Voltar depois da recusa abre a pergunta e o
      // navegador já está em `/workspaces`, mas o roteador fica no editor.
      // Confirmar ali não move o roteador: o navegador já tinha voltado, e o
      // segundo Voltar volta para a entrada do editor, com a pergunta de novo.
      // O texto não some sem pergunta em nenhum dos passos.
      await pops(1);
      expect(leaveDialogs()).toHaveLength(1);
      expect(editor()).toBe(before);
      expect(editor()!.textContent).toContain("MINE");
      await confirmLeave();
      expect(editor()).toBe(before);
      expect(editor()!.textContent).toContain("MINE");
      await pops(1);
      expect(leaveDialogs()).toHaveLength(1);
      expect(editor()).toBe(before);
      expect(editor()!.textContent).toContain("MINE");
      await confirmLeave();
      expect(editor()).toBeNull();
      // A dessincronização pula `/workspaces`: o destino é a entrada anterior.
      expect([address(), path()]).toEqual([A, A]);
    });

    it("Back and then a link: the link wins", async () => {
      await editFrom();
      const release = stall(WRITE);
      await save();
      await pops(1);
      leaveTo(A);
      await settle();
      release();
      await settle(60);
      expect([address(), path()]).toEqual([A, A]);
    });

    it("closing the tab asks first with unsaved text, also while the text is being written", async () => {
      await editFrom();
      const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
      // `editFrom` já digitou: texto não salvo avisa, mesmo sem gravação em curso.
      expect(asks()).toBe(true);
      const release = stall(WRITE);
      await save();
      expect(asks()).toBe(true);
      await typeText(" MORE");
      release();
      await settle(40);
      expect(editor()).not.toBeNull();
      expect(asks()).toBe(true);
    });

    it("closing the tab does not ask without new text", async () => {
      window.history.pushState(null, "", EDIT);
      history = createBrowserHistory();
      await start(EDIT, history);
      await vi.waitFor(() => {
        flush();
        expect(editor()).not.toBeNull();
      }, { timeout: 5000 });
      const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
      expect(asks()).toBe(false);
    });
  });
});

describe("saving at the same time as the operation", () => {
  it("before the server changes the project: the text is saved and goes along", async () => {
    await edit();
    await typeText(" MINE");
    const release = stall(/rename-project$/, "request");
    await execute(renameProposal);
    expect(status()).toBe("running");
    await save();
    expect(answers()).toEqual([["beta", 200]]);
    release();
    await settle(40);
    expect(bodyAt("default/gamma")).toContain("MINE");
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
  });

  it("after the server changed it, before the card knows: nothing is saved, and the next click goes to the new name", async () => {
    await edit();
    await typeText(" FIRST");
    const release = stall(/rename-project$/);
    await execute(renameProposal);
    expect(status()).toBe("running");
    await save();
    expect(answers()).toEqual([["beta", 404]]);
    expect(said()).toContain(MISSING);
    await typeText(" SECOND");
    release();
    await settle(40);
    expect(editor()!.textContent).toContain("FIRST SECOND");
    await save();
    expect(bodyAt("default/gamma")).toContain("FIRST SECOND");
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
    expect(path()).toBe(`/s/default/gamma/pages/${PAGE}`);
  });
});

describe("saving over the version that was read", () => {
  it("another version was saved meanwhile: both texts stay, and saving again does not force it", async () => {
    await edit();
    await typeText(" MINE");
    put("default/beta", PAGE, "# Theirs");
    const before = editor();
    await save();
    await save();
    expect(sent.map(({ expected_page_id, status }) => [expected_page_id, status])).toEqual([["v2", 409], ["v2", 409]]);
    expect(bodyAt("default/beta")).toBe("# Theirs");
    expect(said()).toContain(CHANGED);
    expect(editor()).toBe(before);
    expect(editor()!.textContent).toContain("MINE");
  });

  it("the page read again while the editor is open does not make the old text current", async () => {
    await edit();
    await typeText(" MINE");
    put("default/beta", PAGE, "# Theirs");
    await queryClient.refetchQueries({ queryKey: ["page", "default", "beta", PAGE] });
    await settle();
    await save();
    expect(answers()).toEqual([["beta", 409]]);
    expect(bodyAt("default/beta")).toBe("# Theirs");
  });

  it.each([
    ["an existing page", EDIT, { expected_page_id: "v2" }],
    ["a new page", "/s/default/beta/pages/?mode=edit", { create_only: true }],
  ])("%s, text typed while it is being written: the editor stays, and the next save uses the id that came back", async (_name, at, first) => {
    await edit(at);
    const before = editor();
    if (at !== EDIT) namePage(PAGE.replace("old", "new"));
    await typeText(" FIRST");
    const release = stall(WRITE);
    await save();
    await typeText(" SECOND");
    release();
    await settle(40);
    expect(editor()).toBe(before);
    expect(editor()!.textContent).toContain("FIRST SECOND");
    await save();
    expect(sent).toEqual([
      expect.objectContaining({ ...first, body: expect.not.stringContaining("SECOND"), status: 200 }),
      expect.objectContaining({ body: expect.stringContaining("FIRST SECOND"), expected_page_id: "v3", status: 200 }),
    ]);
    expect(editor()).toBeNull();
  });

  it("[rev3-back-plain] saving, leaving and coming back: the saved text opens, and the next save writes over it", async () => {
    await edit();
    await typeText(" SAVED");
    const release = stall(WRITE);
    await save();
    leaveTo(A);
    release();
    await settle(40);
    expect(path()).toBe(A);
    await back();
    expect(editor()!.textContent).toContain("SAVED");
    await typeText(" MORE");
    await save();
    expect(answers()).toEqual([["beta", 200], ["beta", 200]]);
    expect(bodyAt("default/beta")).toMatch(/SAVED.* MORE/);
  });

  it("[refused-again] after a refusal, editing again opens the current version, and it saves", async () => {
    await edit();
    await typeText(" MINE");
    put("default/beta", PAGE, "# Theirs");
    await save();
    await settle();
    expect(editor()!.textContent, "the open text does not change").toContain("MINE");
    expect(said()).toContain(CHANGED);
    // Depois da recusa, sair pergunta: confirma para abrir a versão atual.
    icon("Cancel").click();
    await confirmLeave();
    expect(host.textContent).toContain("Theirs");
    icon("Edit").click();
    await settle();
    expect(editor()!.textContent).toContain("Theirs");
    expect(editor()!.textContent).not.toContain("MINE");
    await typeText(" MERGED");
    await save();
    expect(answers()).toEqual([["beta", 409], ["beta", 200]]);
    expect(bodyAt("default/beta")).toMatch(/Theirs.* MERGED/);
  });

  it("a refusal at the new name: the version of the new name opens, not the one read there before", async () => {
    await edit();
    await typeText(" MINE");
    await execute(renameProposal);
    const page = queryClient.getQueryData<object>(["page", "default", "beta", PAGE]);
    queryClient.setQueryData(["page", "default", "gamma", PAGE], page);
    put("default/gamma", PAGE, "# Theirs");
    await save();
    expect(answers()).toEqual([["gamma", 409]]);
    const release = stall(/\/projects\/gamma\/pages\/notes/);
    icon("Cancel").click();
    await confirmLeave();
    await settle();
    expect(icon("Edit"), "nothing to edit until the current version is read").toBeNull();
    release();
    await settle(20);
    expect(path()).toBe(`/s/default/gamma/pages/${PAGE}`);
    icon("Edit").click();
    await settle();
    expect(editor()!.textContent).toContain("Theirs");
  });

  it("another person during the write: they stay where they are, and nothing else is saved", async () => {
    await edit();
    await typeText(" MINE");
    const release = stall(WRITE);
    await save();
    net.me = bob;
    applyServerIdentity(net.me);
    await settle(40);
    const at = router.latestLocation.href;
    release();
    await settle(40);
    expect(router.latestLocation.href).toBe(at);
    expect(sent).toHaveLength(1);
  });

  it("the page came without its id: nothing is sent, it is read again, and the text stays", async () => {
    const route = net.route!;
    net.route = async (url, init) => {
      const response = await route(url, init)!;
      if (!url.includes("/projects/beta/pages/")) return response;
      return json({ ...((await response.json()) as object), id: undefined });
    };
    await edit();
    await typeText(" MINE");
    net.calls = [];
    await save();
    expect(sent).toEqual([]);
    expect(net.calls.filter(({ url }) => url.includes("/projects/beta/pages/notes"))).toHaveLength(1);
    expect(said()).toContain("The version of this page could not be checked. Nothing was saved");
    expect(editor()!.textContent).toContain("MINE");
  });

  it("a refusal by permission is a message, and the text stays", async () => {
    await edit();
    await typeText(" MINE");
    const route = net.route!;
    net.route = (url, init) =>
      WRITE.test(url) ? json({ error: "admin operation is root-only in multi-user mode" }, 403) : route(url, init);
    await save();
    expect(said()).toContain("root");
    expect(editor()!.textContent).toContain("MINE");
    expect(icon("Save").disabled).toBe(false);
  });
});
