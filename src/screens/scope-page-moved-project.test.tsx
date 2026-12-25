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
import { useAssistantThread } from "~/lib/assistant-thread";
import { applyServerIdentity } from "~/lib/auth";
import { announceMove } from "~/lib/project-changes";
import { queryClient } from "~/lib/query-client";

// O editor de página aberto enquanto um cartão do assistente muda o projeto dela.
// O app é o real; o servidor falso guarda projetos e páginas e, como o engine,
// cria o projeto que não existe quando recebe uma página.

const PAGE = "notes/old.md";
const EDIT = `/s/default/beta/pages/${PAGE}?mode=edit`;
type Pages = Record<string, string>;
let server: Map<string, Pages>;
/** Como a próxima operação termina para quem pediu. */
let ends: "lost" | "network" | "ok" | "refused";
let held: Promise<void> | undefined;
let writes: Array<{ body: string; project: string; workspace: string }>;
/** Roda uma vez, depois que o servidor respondeu à conferência da página. */
let afterCheck: (() => void) | undefined;

const run: Record<string, () => unknown> = {
  "/admin/merge-project": () => {
    const from = server.get("default/beta")!;
    const into = server.get("default/alpha")!;
    for (const [path, body] of Object.entries(from)) into[path] = into[path] ? `${into[path]}\n${body}` : body;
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

beforeEach(() => {
  setUpApp();
  // A dúvida de um teste vive no módulo: um projeto que mudou a encerra.
  announceMove({ gone: [{ project: "beta", workspace: "default" }], kept: { project: "alpha", workspace: "default" } });
  run["/admin/rename-project"] = rename;
  server = new Map<string, Pages>([
    ["default/alpha", { "notes/other.md": "# Other" }],
    ["default/beta", { [PAGE]: "# Old" }],
  ]);
  ends = "ok";
  held = undefined;
  writes = [];
  afterCheck = undefined;
  net.route = async (url, init) => {
    const { pathname } = new URL(url, "http://localhost");
    const operation = run[pathname];
    if (operation) {
      if (JSON.parse(String(init?.body)).confirm === false) return json(mergeReport);
      if (ends === "refused") return json({ error: "no" }, 409);
      await held;
      const answer = operation();
      if (ends === "network") throw new TypeError("Failed to fetch");
      return ends === "ok" ? json(answer) : json({}, 504);
    }
    if (pathname === "/admin/write-page") {
      const sent = JSON.parse(String(init?.body)) as { body: string; path: string; project: string; workspace: string };
      writes.push({ body: sent.body, project: sent.project, workspace: sent.workspace });
      const at = `${sent.workspace}/${sent.project}`;
      server.set(at, { ...server.get(at), [sent.path]: sent.body });
      return json({ page_id: "p", path: sent.path });
    }
    const [, workspace, project, rest = ""] = /\/workspaces\/([^/]+)\/projects\/([^/]+)\/?(.*)$/.exec(pathname) ?? [];
    if (!project) return fallback(pathname);
    const pages = server.get(`${workspace}/${project}`);
    if (!pages) return json({ error: `project '${project}' not found in workspace '${workspace}'` }, 404);
    if (rest.startsWith("pages/")) {
      const path = rest.slice("pages/".length);
      const body = pages[path];
      const then = afterCheck;
      afterCheck = undefined;
      then?.();
      if (body === undefined) return json({ error: "page not found" }, 404);
      return json({ ...meta(path), backlinks: [], body_markdown: body, frontmatter: {}, links: [], pinned: false, project, workspace });
    }
    return json(rest === "pages" || rest === "recent" ? Object.keys(pages).map(meta) : rest === "handoffs" ? { handoffs: [] } : []);
  };
});
afterEach(async () => {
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

describe("saving after a card changed the project", () => {
  it.each([
    ["rename", renameProposal, "default", "gamma"],
    ["move", moveProposal, "archive", "beta"],
    ["merge", mergeProposal, "default", "alpha"],
  ])("a %s: the text goes to the project that stayed, and the old one does not come back", async (_name, proposal, workspace, project) => {
    await edit();
    type(" MINE");
    await settle();
    await execute(proposal);
    const before = names();
    await save();
    expect(writes).toEqual([{ body: expect.stringContaining("MINE"), project, workspace }]);
    expect(names()).toEqual(before);
    expect(names()).not.toContain("default/beta");
    expect(path()).toBe(`/s/${workspace}/${project}/pages/${PAGE}`);
    expect(editor()).toBeNull();
  });

  it("two operations in a row: the text goes to the last address", async () => {
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    run["/admin/rename-project"] = () => ({ ...change("default/gamma", "default/delta"), from: "gamma", to: "delta" });
    const again = { ...renameProposal, body: { ...renameProposal.body, to: "delta" }, id: "again" };
    await propose({ ...again, target: { ...renameProposal.target, project: "gamma", to: "delta" } });
    button("Execute", [...host.querySelectorAll("[data-proposal-id]")].at(-1)!)!.click();
    await settle(40);
    await save();
    expect(writes.map(({ project }) => project)).toEqual(["delta"]);
    expect(names()).toEqual(["default/alpha", "default/delta"]);
  });

  it.each([
    ["the project that went away", EDIT],
    ["the project that stayed", `/s/default/alpha/pages/${PAGE}?mode=edit`],
  ])("a page joined by the merge is not overwritten from %s", async (_name, at) => {
    server.get("default/alpha")![PAGE] = "# Theirs";
    await edit(at);
    type(" MINE");
    await settle();
    await execute(mergeProposal);
    await save();
    expect(writes).toEqual([]);
    expect(server.get("default/alpha")![PAGE]).toBe("# Theirs\n# Old");
    expect(said()).toContain("The page changed in the project “alpha”. Nothing was saved");
    expect(editor()!.textContent).toContain("MINE");
    const link = editor()!.querySelector("a")!;
    expect([link.getAttribute("href"), link.target]).toEqual([`/s/default/alpha/pages/${PAGE}`, "_blank"]);
  });

  it("a new page goes to the new name, but not over one that is already there", async () => {
    await edit("/s/default/beta/pages/?mode=edit");
    const name = (value: string) => {
      const field = editor()!.querySelector("input")!;
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      flush();
    };
    name(PAGE);
    type("MINE");
    await settle();
    await execute(renameProposal);
    await save();
    expect(writes).toEqual([]);
    expect(said()).toContain("The page changed in the project “gamma”");
    name("notes/new.md");
    await save();
    expect(writes.map(({ project }) => project)).toEqual(["gamma"]);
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
});

describe("saving when it is not known how the operation ended", () => {
  it("the project is gone: nothing is saved, and the text stays", async () => {
    ends = "lost";
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    await save();
    expect(writes).toEqual([]);
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
    expect(said()).toContain("The project “beta” was not found");
    expect(editor()!.textContent).toContain("MINE");

    // Tentar de novo no cartão diz para onde o projeto foi: agora dá para salvar.
    ends = "ok";
    button("Try again", card())!.click();
    await settle(40);
    expect(status()).toBe("done");
    await save();
    expect(writes.map(({ project }) => project)).toEqual(["gamma"]);
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
  });

  it("an editor opened only after the lost answer does not bring the project back either", async () => {
    ends = "lost";
    await edit();
    icon("Cancel").click();
    await settle();
    await execute(renameProposal);
    icon("Edit").click();
    await settle();
    type(" MINE");
    await settle();
    await save();
    expect(writes).toEqual([]);
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
  });

  it("the project is still there: the text is saved in it", async () => {
    run["/admin/rename-project"] = () => ({});
    ends = "lost";
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    await save();
    expect(writes.map(({ project }) => project)).toEqual(["beta"]);
  });

  it("the check itself fails: nothing is saved", async () => {
    ends = "lost";
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    const route = net.route!;
    net.route = (url, init) => (url.includes("/projects/beta/") ? json({ error: "disk" }, 500) : route(url, init));
    await save();
    expect(writes).toEqual([]);
    expect(said()).not.toBeNull();
    expect(editor()!.textContent).toContain("MINE");
  });

  it("cancelling goes to the workspace when the project is gone", async () => {
    ends = "lost";
    await edit();
    await execute(renameProposal);
    icon("Cancel").click();
    await settle(30);
    expect(path()).toBe("/workspaces/default");
  });
});

/** Deixa a operação em curso até a função devolvida ser chamada. */
function hold(): () => void {
  let release!: () => void;
  held = new Promise((resolve) => (release = resolve));
  return release;
}

/** Prende o próximo pedido que `matches`, já respondido pelo servidor. */
function stall(matches: RegExp): () => void {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => (release = resolve));
  const route = net.route!;
  net.route = (url, init) => {
    if (!matches.test(url)) return route(url, init);
    const answer = Promise.resolve(route(url, init)!);
    return wait.then(() => answer);
  };
  return release;
}
const CHECK = /\/projects\/gamma\/pages\/notes/;
const CHANGING = "The project is changing. Save again when the operation ends.";

describe("saving at the same time as the operation", () => {
  it("[rev3-typing] says so and saves nothing; when it ends, the notice goes and what was typed after is saved", async () => {
    const release = hold();
    await edit();
    const before = editor();
    type(" FIRST");
    await settle();
    await execute(renameProposal);
    expect(status()).toBe("running");
    await save();
    expect(writes).toEqual([]);
    expect(said()).toContain(CHANGING);
    expect(icon("Save").disabled, "it does not wait").toBe(false);
    type(" SECOND");
    await settle();
    release();
    await settle(40);
    expect(writes, "nothing is saved without a new click").toEqual([]);
    expect(said()).toBeNull();
    expect(editor()).toBe(before);
    expect(editor()!.textContent).toContain("FIRST SECOND");
    await save();
    expect(writes).toEqual([{ body: expect.stringContaining("FIRST SECOND"), project: "gamma", workspace: "default" }]);
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
    expect(path()).toBe(`/s/default/gamma/pages/${PAGE}`);
  });

  it("an operation that never answers, also after the conversation is cleared: the text stays and nothing is saved", async () => {
    hold();
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    await save();
    useAssistantThread().clear();
    await settle();
    await save();
    expect(writes).toEqual([]);
    expect(said()).toContain(CHANGING);
    expect(editor()!.textContent).toContain("MINE");
  });

  it("a cleared conversation does not hold the notice after the answer arrives", async () => {
    const release = hold();
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    await save();
    useAssistantThread().clear();
    release();
    await settle(40);
    expect(said()).toBeNull();
    await save();
    expect(writes.map(({ project }) => project)).toEqual(["gamma"]);
  });

  it("another person sees neither the notice nor the text, and nothing is saved", async () => {
    const release = hold();
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    await save();
    net.me = bob;
    applyServerIdentity(net.me);
    await settle(40);
    expect(host.textContent).not.toContain("MINE");
    expect(host.textContent).not.toContain(CHANGING);
    release();
    await settle(40);
    expect(writes).toEqual([]);
    // O projeto pode ter mudado também para esta pessoa: salvar confere antes.
    type(" THEIRS");
    await settle();
    await save();
    expect(writes).toEqual([]);
    expect(said()).toContain("The project “beta” was not found");
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
  });

  it("another person during the check: nothing is saved in their name", async () => {
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    const release = stall(CHECK);
    await save();
    net.me = bob;
    applyServerIdentity(net.me);
    await settle(20);
    release();
    await settle(40);
    expect(writes).toEqual([]);
  });

  it("the text sent is the one in the editor when it is written", async () => {
    await edit();
    type(" FIRST");
    await settle();
    await execute(renameProposal);
    const release = stall(CHECK);
    await save();
    type(" SECOND");
    await settle();
    release();
    await settle(40);
    expect(writes.map(({ body }) => body)).toEqual([expect.stringContaining("FIRST SECOND")]);
    expect(editor()).toBeNull();
  });

  it("text typed while it is being written keeps the editor open, and saves next", async () => {
    await edit();
    const before = editor();
    type(" FIRST");
    await settle();
    await execute(renameProposal);
    const release = stall(/write-page$/);
    await save();
    expect(writes).toHaveLength(1);
    type(" SECOND");
    await settle();
    release();
    await settle(40);
    expect(editor()).toBe(before);
    expect(editor()!.textContent).toContain("FIRST SECOND");
    await save();
    expect(writes.map(({ body }) => body)).toEqual([
      expect.not.stringContaining("SECOND"),
      expect.stringContaining("FIRST SECOND"),
    ]);
    expect(path()).toBe(`/s/default/gamma/pages/${PAGE}`);
  });

  it("[leaving] another screen during the check: the text is saved and the person stays there", async () => {
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    const release = stall(CHECK);
    await save();
    await router.navigate({ to: "/s/default/alpha" } as never);
    await settle();
    expect(editor()).toBeNull();
    expect(writes).toEqual([]);
    release();
    await settle(40);
    expect(writes).toEqual([{ body: expect.stringContaining("MINE"), project: "gamma", workspace: "default" }]);
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
    expect(path()).toBe("/s/default/alpha");
  });

  it("cancelling during the check saves nothing", async () => {
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    const release = stall(CHECK);
    await save();
    icon("Cancel").click();
    await settle();
    release();
    await settle(40);
    expect(writes).toEqual([]);
  });

  it("an operation that starts between the check and the write: says so and saves nothing", async () => {
    run["/admin/rename-project"] = () => ({});
    ends = "lost";
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    const release = hold();
    afterCheck = () => button("Try again", card())!.click();
    await save();
    await settle(20);
    expect(status()).toBe("running");
    expect(writes).toEqual([]);
    expect(said()).toContain(CHANGING);
    expect(editor()!.textContent).toContain("MINE");
    release();
    await settle(20);
  });

  it("an operation that starts and ends during the check: nothing is saved, and the next click goes to the new name", async () => {
    run["/admin/rename-project"] = () => ({});
    ends = "lost";
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    run["/admin/rename-project"] = rename;
    ends = "ok";
    const release = stall(/\/projects\/beta\/pages\/notes/);
    await save();
    button("Try again", card())!.click();
    await settle(40);
    expect(status()).toBe("done");
    expect(writes).toEqual([]);
    release();
    await settle(40);
    expect(writes).toEqual([]);
    expect(said()).toContain(CHANGING);
    await save();
    expect(writes.map(({ project }) => project)).toEqual(["gamma"]);
    expect(names()).toEqual(["default/alpha", "default/gamma"]);
  });

  it("an operation the server refused changes nothing: the text is saved where it was, with no check", async () => {
    ends = "refused";
    await edit();
    type(" MINE");
    await settle();
    await execute(renameProposal);
    expect(status()).toBe("failed");
    net.calls = [];
    icon("Save").click();
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.project).toBe("beta");
    const first = net.calls.findIndex(({ url }) => url.endsWith("/admin/write-page"));
    expect(net.calls.slice(0, first).filter(({ url }) => url.includes("/projects/beta/"))).toEqual([]);
  });
});
