import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ask,
  bob,
  button,
  card,
  host,
  json,
  net,
  open,
  router,
  setUpApp,
  settle,
  start,
  tearDownApp,
} from "~/components/assistant-app.testkit";
import { mergeProposal, mergeReport, moveProposal, renameProposal } from "~/lib/assistant-operations.testkit";
import { applyServerIdentity } from "~/lib/auth";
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
    if (what === "request") return wait.then(() => route(url, init)!);
    const answer = Promise.resolve(route(url, init)!);
    return wait.then(() => answer);
  };
  return release;
}
const WRITE = /\/admin\/write-page$/;

async function back(): Promise<void> {
  router.history.back();
  await settle(40);
}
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

  it("[rev3-back-plain] saving, leaving and coming back after the answer: what was saved is not overwritten", async () => {
    await edit();
    await typeText(" SAVED");
    const release = stall(WRITE);
    await save();
    await elsewhere();
    release();
    await settle(40);
    expect(path()).toBe("/s/default/alpha");
    await back();
    await typeText(" MORE");
    await save();
    expect(bodyAt("default/beta")).toContain("SAVED");
    expect(editor()!.textContent).toContain("MORE");
    expect(said()).toContain(CHANGED);
  });

  it("coming back before the answer: what was saved is not overwritten either", async () => {
    await edit();
    await typeText(" SAVED");
    const release = stall(WRITE);
    await save();
    await elsewhere();
    await back();
    await typeText(" MORE");
    await save();
    release();
    await settle(40);
    expect(bodyAt("default/beta")).toContain("SAVED");
    expect(editor()!.textContent).toContain("MORE");
    expect(said()).toContain(CHANGED);
  });

  it("an old save that reaches the server after a newer one is refused", async () => {
    await edit();
    await typeText(" OLDER");
    const release = stall(WRITE, "request");
    await save();
    await elsewhere();
    await back();
    await typeText(" NEWER");
    await save();
    expect(answers()).toEqual([["beta", 200]]);
    release();
    await settle(40);
    expect(answers()).toEqual([["beta", 200], ["beta", 409]]);
    expect(bodyAt("default/beta")).toContain("NEWER");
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
