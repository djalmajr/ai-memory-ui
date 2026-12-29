import { createBrowserHistory } from "@tanstack/solid-router";
import { EditorView } from "@codemirror/view";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  A,
  ask,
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
import { renameProposal } from "~/lib/assistant-operations.testkit";
import { useAssistantThread } from "~/lib/assistant-thread";
import { applyServerIdentity } from "~/lib/auth";

// Saída do editor com texto não salvo: o `useBlocker` já existente pergunta
// antes de descartar. O app é o real; o servidor falso guarda páginas e
// responde à gravação pelo contrato do engine.

const PAGE = "notes/old.md";
const EDIT = `/s/default/beta/pages/${PAGE}?mode=edit`;
const LIST = "notes/list.md";
const LIST_BODY = "# List\n\n* one\n* two\n\n![alt](imagem.png)\n";
const TABLE_END = "notes/table-end.md";
const TABLE_END_BODY = "# Fim\n\nTexto.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n";
const NUM = "notes/num.md";
const NUM_BODY = "# Num\n\n1. one\n2. two\n";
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
let sent: Array<Sent & { status: number }>;
let versions: number;

const version = (body: string): Stored => ({ body, id: `v${(versions += 1)}` });
const put = (at: string, path: string, body: string) => {
  server.set(at, { ...server.get(at), [path]: version(body) });
};

function write(request: Sent): Response {
  const at = `${request.workspace}/${request.project}`;
  const answer = (status: number, body: object) => {
    sent.push({ ...request, status });
    return json(body, status);
  };
  const pages = server.get(at);
  if (!pages) return answer(404, { error: `project '${request.project}' not found` });
  const current = pages[request.path]?.id;
  if (request.create_only === true && current) return answer(409, { code: "precondition_failed", error: "precondition failed" });
  if (request.expected_page_id != null && current !== request.expected_page_id) {
    return answer(409, { code: "precondition_failed", error: "precondition failed" });
  }
  put(at, request.path, request.body);
  return answer(200, { page_id: server.get(at)![request.path]!.id, path: request.path });
}

beforeEach(() => {
  setUpApp();
  versions = 0;
  server = new Map();
  put("default/alpha", "notes/other.md", "# Other");
  put("default/beta", PAGE, "# Old");
  put("default/beta", LIST, LIST_BODY);
  put("default/beta", NUM, NUM_BODY);
  put("default/beta", TABLE_END, TABLE_END_BODY);
  sent = [];
  net.route = async (url, init) => {
    const { pathname } = new URL(url, "http://localhost");
    if (pathname === "/admin/write-page") return write(JSON.parse(String(init?.body)) as Sent);
    if (pathname === "/admin/rename-project") {
      const pages = server.get("default/beta");
      if (pages) server.set("default/gamma", pages);
      server.delete("default/beta");
      return json({ from: "beta", to: "gamma" });
    }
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
  vi.restoreAllMocks();
  await tearDownApp();
});

const meta = (path: string) => ({ kind: "note", path, tier: "core", title: path, updated_at: null });
function fallback(pathname: string): Response {
  if (pathname.endsWith("/auth/me")) return json(net.me);
  if (pathname.endsWith("/assistant/status")) return json(net.status);
  if (pathname.endsWith("/assistant/operations")) return json({ operations: net.operations });
  return json([]);
}

const editor = () => host.querySelector<HTMLElement>('[data-testid="page-editor"]');
const path = () => router.latestLocation.pathname;
const icon = (label: string) => host.querySelector<HTMLButtonElement>(`#page-body-actions button[aria-label="${label}"]`)!;
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
const dialogButton = (label: string) =>
  dialogs().flatMap((dialog) => [...dialog.querySelectorAll<HTMLButtonElement>("button")]).find((one) => one.textContent?.trim() === label)!;
const leaveTo = (to: string) => void router.navigate({ to } as never);

function type(text: string): void {
  const area = editor()!.querySelector<HTMLElement>('[contenteditable="true"]')!;
  (area.querySelector("p, h1, .cm-line") ?? area).append(text);
}
async function typeText(text: string): Promise<void> {
  type(text);
  await settle();
}
/** Substitui o documento inteiro da aba Markdown pelo caminho real do editor. */
function replaceRaw(text: string): void {
  const view = EditorView.findFromDOM(editor()!.querySelector<HTMLElement>('[data-testid="markdown-source"] .cm-content')!)!;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
}
async function editRaw(at: string): Promise<void> {
  await edit(at);
  editor()!.querySelector<HTMLButtonElement>('button[aria-label="Markdown"]')!.click();
  await settle();
}
function namePage(value: string): void {
  const field = editor()!.querySelector("input")!;
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  flush();
}
async function edit(at = EDIT): Promise<void> {
  const route = net.route!;
  net.route = (url, init) => (url.endsWith("/assistant/turn") ? undefined : route(url, init));
  await start(at);
  await vi.waitFor(() => {
    flush();
    expect(editor()).not.toBeNull();
  }, { timeout: 5000 });
}
async function save(): Promise<void> {
  icon("Save").click();
  await settle(30);
}
/** Prende a resposta da próxima gravação até `release`. */
function stallWrite(): () => void {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => (release = resolve));
  const route = net.route!;
  let caught = false;
  net.route = (url, init) => {
    if (caught || !/\/admin\/write-page$/.test(url)) return route(url, init);
    caught = true;
    return Promise.race([
      wait.then(() => route(url, init)!),
      new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))),
    ]);
  };
  return release;
}

describe("leaving with unsaved text asks first", () => {
  it("Cancel asks, staying keeps the text and the address, and confirming leaves", async () => {
    await edit();
    await typeText(" MINE");
    icon("Cancel").focus();
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    expect(dialogs()[0].textContent).toContain("Leave without saving?");
    expect(dialogs()[0].textContent).toContain("The text you wrote on this page has not been saved and will be lost.");
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
    expect(editor()!.textContent).toContain("MINE");

    dialogButton("Keep editing").click();
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(editor()!.textContent).toContain("MINE");
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
    expect(document.activeElement).toBe(icon("Cancel"));

    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    dialogButton("Leave without saving").click();
    await settle();
    expect(editor()).toBeNull();
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
    expect(host.textContent).not.toContain("MINE");
  });

  it("Esc and staying keep the editor, the address and the focus on the control that asked", async () => {
    await edit();
    await typeText(" MINE");
    const cancel = icon("Cancel");
    cancel.focus();
    cancel.click();
    await settle();
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    dialogs()[0].dispatchEvent(esc);
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(editor()!.textContent).toContain("MINE");
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
    expect(document.activeElement).toBe(cancel);
  });

  it("a link asks, and the last of two attempts wins", async () => {
    await edit();
    await typeText(" MINE");
    leaveTo(A);
    await settle();
    expect(dialogs()).toHaveLength(1);
    leaveTo("/workspaces");
    await settle();
    expect(dialogs()).toHaveLength(1);
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
    dialogButton("Leave without saving").click();
    await settle();
    expect(path()).toBe("/workspaces");
    expect(editor()).toBeNull();
  });

  it("a mention in the assistant panel asks, and confirming opens the mention", async () => {
    await edit();
    await typeText(" MINE");
    await open();
    useAssistantThread().send("see @alpha", null, [{ label: "alpha", project: "alpha", start: 4, workspace: "default" }]);
    await settle();
    panel()!.querySelector<HTMLElement>(`a[href="${A}"]`)!.click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    dialogButton("Keep editing").click();
    await settle();
    expect(editor()!.textContent).toContain("MINE");
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
    panel()!.querySelector<HTMLElement>(`a[href="${A}"]`)!.click();
    await settle();
    dialogButton("Leave without saving").click();
    await settle();
    expect(path()).toBe(A);
    expect(editor()).toBeNull();
  });

  it("a clean page leaves by Cancel without asking", async () => {
    await edit();
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(editor()).toBeNull();
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
  });

  it("typing and undoing back to the original leaves without asking", async () => {
    await edit();
    await typeText(" MINE");
    expect(editor()!.textContent).toContain("MINE");
    const area = editor()!.querySelector<HTMLElement>('[contenteditable="true"]')!;
    area.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
    await settle();
    expect(editor()!.textContent).not.toContain("MINE");
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(editor()).toBeNull();
  });

  it("a page whose markdown the editor normalizes leaves without asking, also across the view tabs", async () => {
    await edit(`/s/default/beta/pages/${LIST}?mode=edit`);
    // A imagem não cabe no visual: abre na aba Markdown, com o aviso, e o
    // painel visual fica só para leitura nas três abas.
    expect(editor()!.querySelector<HTMLButtonElement>('button[aria-label="Markdown"]')?.getAttribute("aria-selected")).toBe("true");
    expect(editor()!.querySelector('[role="status"]')?.textContent).toContain("does not keep");
    for (const tab of ["Split", "Markdown", "Visual"]) {
      editor()!.querySelector<HTMLButtonElement>(`button[aria-label="${tab}"]`)!.click();
      await settle();
      expect(editor()!.querySelector('[role="status"]')?.textContent).toContain("does not keep");
      expect(editor()!.querySelector<HTMLElement>('[data-testid="markdown-editor"] [contenteditable]')?.getAttribute("contenteditable")).toBe("false");
    }
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(editor()).toBeNull();
  });

  it("opening a page that ends in a table and leaving does not ask", async () => {
    await edit(`/s/default/beta/pages/${TABLE_END}?mode=edit`);
    await settle();
    expect(editor()).not.toBeNull();
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(editor()).toBeNull();
  });

  it("changing only an image in the Markdown tab asks", async () => {
    await editRaw(`/s/default/beta/pages/${LIST}?mode=edit`);
    // Só o texto alternativo da imagem muda: nem o literal nem o normalizado do editor batem.
    replaceRaw(LIST_BODY.replace("![alt]", "![novo]"));
    await settle();
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    dialogButton("Keep editing").click();
    await settle();
    expect(editor()).not.toBeNull();
  });

  it("removing the image in the Markdown tab asks, although the visual editor drops images too", async () => {
    await editRaw(`/s/default/beta/pages/${LIST}?mode=edit`);
    // O mesmo texto que o editor visual devolve ao carregar a página.
    replaceRaw("# List\n\n- one\n- two");
    await settle();
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    dialogButton("Keep editing").click();
    await settle();
    replaceRaw(LIST_BODY);
    await settle();
    icon("Cancel").click();
    await settle();
    expect(dialogs(), "back to the text that was read").toHaveLength(0);
    expect(editor()).toBeNull();
  });

  it("a Back that never happened does not leave later, after the person chose to stay", async () => {
    window.history.pushState(null, "", A);
    const history = createBrowserHistory();
    await start(A, history);
    leaveTo(EDIT);
    await vi.waitFor(() => {
      flush();
      expect(editor()).not.toBeNull();
    }, { timeout: 5000 });
    await typeText(" MINE");
    window.history.back();
    await settle(30);
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    dialogButton("Leave without saving").click();
    await settle(30);
    expect(back).toHaveBeenCalled();
    icon("Cancel").click();
    await settle();
    dialogButton("Keep editing").click();
    await settle();
    window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
    await settle(30);
    expect(editor()!.textContent).toContain("MINE");
    history.destroy();
  });

  it("changing only a list item number asks", async () => {
    await editRaw(`/s/default/beta/pages/${NUM}?mode=edit`);
    replaceRaw(NUM_BODY.replace("2. two", "5. two"));
    await settle();
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    dialogButton("Keep editing").click();
    await settle();
    expect(editor()).not.toBeNull();
  });

  it("changing and undoing in the visual mode of a page with a list leaves without asking", async () => {
    // O desfazer no visual é provado numa página que cabe nele.
    await edit(`/s/default/beta/pages/${NUM}?mode=edit`);
    const visual = editor()!.querySelector<HTMLElement>('[data-testid="markdown-editor"] [contenteditable="true"]')!;
    editor()!.querySelector<HTMLButtonElement>('button[aria-label="Heading"]')!.click();
    await settle();
    expect(visual.querySelector("h2"), "the visual editor changed the text").not.toBeNull();
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    dialogButton("Keep editing").click();
    await settle();
    visual.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
    await settle();
    expect(visual.querySelector("h1")?.textContent).toBe("Num");
    // O desfazer devolve o texto como o editor visual o escreve, e não o literal.
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(editor()).toBeNull();
  });

  it("typing and deleting again in the Markdown source leaves without asking", async () => {
    await edit(`/s/default/beta/pages/${LIST}?mode=edit`);
    await typeText(" MINE");
    expect(editor()!.textContent).toContain("MINE");
    const area = editor()!.querySelector<HTMLElement>('[contenteditable="true"]')!;
    area.focus();
    area.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
    for (let index = 0; index < 5; index += 1) {
      area.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
    }
    await settle();
    expect(editor()!.textContent).not.toContain("MINE");
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(editor()).toBeNull();
  });

  it("after confirming a leave, a new dirty text asks again", async () => {
    await edit();
    await typeText(" MINE");
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    dialogButton("Leave without saving").click();
    await settle();
    expect(editor()).toBeNull();
    icon("Edit").click();
    await settle();
    await typeText(" AGAIN");
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    dialogButton("Keep editing").click();
    await settle();
    expect(editor()!.textContent).toContain("AGAIN");
  });

  it("closing the tab warns only with unsaved text", async () => {
    // Só o history do navegador registra o `beforeunload`.
    window.history.pushState(null, "", EDIT);
    const history = createBrowserHistory();
    await start(EDIT, history);
    await vi.waitFor(() => {
      flush();
      expect(editor()).not.toBeNull();
    }, { timeout: 5000 });
    const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(asks()).toBe(false);
    await typeText(" MINE");
    expect(asks()).toBe(true);
    history.destroy();
  });

  it("losing the session does not ask on the way to /login", async () => {
    await edit();
    await typeText(" MINE");
    net.me = null;
    applyServerIdentity(null);
    await settle();
    expect(path()).toBe("/login");
    expect(dialogs()).toHaveLength(0);
  });
});

describe("a new page asks only when it has a path or text", () => {
  const NEW = "/s/default/beta/pages/?mode=edit";
  it("empty: Cancel leaves without asking", async () => {
    await edit(NEW);
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(editor()).toBeNull();
  });

  it("path only: Cancel asks, and confirming leaves", async () => {
    await edit(NEW);
    namePage("notes/new.md");
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    dialogButton("Keep editing").click();
    await settle();
    expect(editor()).not.toBeNull();
    icon("Cancel").click();
    await settle();
    dialogButton("Leave without saving").click();
    await settle();
    expect(editor()).toBeNull();
  });

  it("text only: Cancel asks", async () => {
    await edit(NEW);
    await typeText("MINE");
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    dialogButton("Keep editing").click();
    await settle();
    expect(editor()).not.toBeNull();
  });

  it("path typed and cleared leaves without asking", async () => {
    await edit(NEW);
    namePage("notes/new.md");
    namePage("");
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(editor()).toBeNull();
  });
});

describe("saving and leaving while a save is running", () => {
  it("after a successful save, leaving does not ask again", async () => {
    await edit();
    await typeText(" MINE");
    await save();
    expect(editor()).toBeNull();
    expect(dialogs()).toHaveLength(0);
    expect(path()).toBe(`/s/default/beta/pages/${PAGE}`);
    icon("Edit").click();
    await settle();
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(editor()).toBeNull();
  });

  it("while the save runs, leaving waits without asking; refused, leaving asks again", async () => {
    await edit();
    await typeText(" MINE");
    put("default/beta", PAGE, "# Theirs");
    const release = stallWrite();
    await save();
    icon("Cancel").click();
    await settle(20);
    expect(dialogs()).toHaveLength(0);
    expect(editor()).not.toBeNull();
    release();
    await settle(40);
    expect(editor()).not.toBeNull();
    expect(editor()!.querySelector('[role="alert"]')?.textContent).toContain("This page changed since you opened it");
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    dialogButton("Keep editing").click();
    await settle();
    expect(editor()!.textContent).toContain("MINE");
    icon("Cancel").click();
    await settle();
    dialogButton("Leave without saving").click();
    await settle();
    expect(editor()).toBeNull();
    expect(host.textContent).toContain("Theirs");
  });
});

describe("with the browser history", () => {
  let history: ReturnType<typeof createBrowserHistory>;
  beforeEach(() => window.history.pushState(null, "", A));
  afterEach(() => history.destroy());
  const address = () => window.location.pathname;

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

  it("Back asks, staying keeps the address, and confirming goes back", async () => {
    await editFrom();
    window.history.back();
    await settle(30);
    expect(dialogs()).toHaveLength(1);
    expect([address(), path()]).toEqual([`/s/default/beta/pages/${PAGE}`, `/s/default/beta/pages/${PAGE}`]);
    dialogButton("Keep editing").click();
    await settle();
    expect(editor()!.textContent).toContain("MINE");
    window.history.back();
    await settle(30);
    expect(dialogs()).toHaveLength(1);
    dialogButton("Leave without saving").click();
    await settle(30);
    expect([address(), path()]).toEqual(["/workspaces", "/workspaces"]);
    expect(editor()).toBeNull();
  });

  it("Back, confirm and Back again does not reopen the editor, and the history does not grow", async () => {
    await editFrom();
    const lengthBefore = window.history.length;
    window.history.back();
    await settle(30);
    expect(dialogs()).toHaveLength(1);
    dialogButton("Leave without saving").click();
    await settle(30);
    expect([address(), path()]).toEqual(["/workspaces", "/workspaces"]);
    expect(editor()).toBeNull();
    expect(window.history.length).toBe(lengthBefore);
    window.history.back();
    await settle(30);
    expect([address(), path()]).toEqual([A, A]);
    expect(editor()).toBeNull();
  });

  it("Back to the reading of the same page asks, and confirming shows the reading", async () => {
    window.history.pushState(null, "", `/s/default/beta/pages/${PAGE}`);
    history = createBrowserHistory();
    await start(`/s/default/beta/pages/${PAGE}`, history);
    await router.navigate({ to: EDIT } as never);
    await vi.waitFor(() => {
      flush();
      expect(editor()).not.toBeNull();
    }, { timeout: 5000 });
    await typeText(" MINE");
    window.history.back();
    await settle(30);
    expect(dialogs()).toHaveLength(1);
    expect(editor()!.textContent).toContain("MINE");
    dialogButton("Keep editing").click();
    await settle();
    expect(editor()!.textContent).toContain("MINE");
    window.history.back();
    await settle(30);
    dialogButton("Leave without saving").click();
    await settle(40);
    expect(editor()).toBeNull();
    expect(address()).toBe(`/s/default/beta/pages/${PAGE}`);
    expect(router.history.location.search).not.toContain("mode=edit");
    expect(host.textContent).toContain("Old");
  });

  it("a delayed popstate still lands on the destination once, without skipping a page", async () => {
    await editFrom();
    const lengthBefore = window.history.length;
    // Atrasa o `popstate` de 200 ms: a confirmação só pode decidir depois dele.
    const originalBack = window.history.back.bind(window.history);
    window.history.back = () => setTimeout(() => originalBack(), 200);
    try {
      window.history.back();
      await settle(300);
      expect(dialogs()).toHaveLength(1);
      dialogButton("Leave without saving").click();
      await settle(100);
      // O `popstate` ainda não chegou: o editor continua aberto.
      expect(editor()).not.toBeNull();
      expect(address()).toBe(`/s/default/beta/pages/${PAGE}`);
      await settle(300);
      expect([address(), path()]).toEqual(["/workspaces", "/workspaces"]);
      expect(editor()).toBeNull();
      expect(window.history.length).toBe(lengthBefore);
      // Um novo Voltar não pula uma página nem volta ao editor.
      window.history.back();
      await settle(300);
      expect([address(), path()]).toEqual([A, A]);
      expect(editor()).toBeNull();
    } finally {
      window.history.back = originalBack;
    }
  });

  it("Forward asks after leaving, staying keeps the address, and confirming goes forward", async () => {
    await editFrom();
    leaveTo("/workspaces");
    await settle();
    dialogButton("Leave without saving").click();
    await settle();
    expect(path()).toBe("/workspaces");
    window.history.back();
    await settle(30);
    await vi.waitFor(() => {
      flush();
      expect(editor()).not.toBeNull();
    }, { timeout: 5000 });
    await typeText(" AGAIN");
    window.history.forward();
    await settle(30);
    expect(dialogs()).toHaveLength(1);
    dialogButton("Keep editing").click();
    await settle();
    expect(editor()!.textContent).toContain("AGAIN");
    window.history.forward();
    await settle(30);
    dialogButton("Leave without saving").click();
    await settle(30);
    expect([address(), path()]).toEqual(["/workspaces", "/workspaces"]);
    expect(editor()).toBeNull();
  });
});

describe("a card that moves the project while the editor is open", () => {
  it("confirming the leave after the move goes to the page in the new name", async () => {
    await edit();
    await typeText(" MINE");
    await open();
    const turn = await ask("do it");
    turn.push("proposal", renameProposal);
    turn.push("answer", { citations: [], text: "Here it is." });
    turn.push("done");
    await settle();
    button("Execute", card())!.click();
    await settle(40);
    expect(card().dataset.status).toBe("done");
    expect(editor()).not.toBeNull();
    icon("Cancel").click();
    await settle();
    expect(dialogs()).toHaveLength(1);
    dialogButton("Leave without saving").click();
    await settle();
    expect(path()).toBe(`/s/default/gamma/pages/${PAGE}`);
    expect(editor()).toBeNull();
  });

  it.each(["before", "after"])("Back confirmed, with the project moved %s the question, goes to the new name", async (when) => {
    window.history.pushState(null, "", A);
    const history = createBrowserHistory();
    await start(A, history);
    leaveTo(`/s/default/beta/pages/${PAGE}`);
    await settle();
    const route = net.route!;
    net.route = (url, init) => (url.endsWith("/assistant/turn") ? undefined : route(url, init));
    leaveTo(EDIT);
    await vi.waitFor(() => {
      flush();
      expect(editor()).not.toBeNull();
    }, { timeout: 5000 });
    await typeText(" MINE");
    await open();
    const turn = await ask("do it");
    turn.push("proposal", renameProposal);
    turn.push("answer", { citations: [], text: "Here it is." });
    turn.push("done");
    await settle();
    const move = async () => {
      button("Execute", card())!.click();
      await settle(40);
      expect(card().dataset.status).toBe("done");
    };
    if (when === "before") await move();
    const entries = window.history.length;
    window.history.back();
    await settle(30);
    expect(dialogs()).toHaveLength(1);
    if (when === "after") await move();
    dialogButton("Leave without saving").click();
    await settle(60);
    expect([window.location.pathname, path()]).toEqual([`/s/default/gamma/pages/${PAGE}`, `/s/default/gamma/pages/${PAGE}`]);
    expect(editor()).toBeNull();
    expect(window.history.length).toBe(entries);
    history.destroy();
  });
});
