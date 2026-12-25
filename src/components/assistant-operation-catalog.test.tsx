import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ask,
  bob,
  button,
  card,
  commit,
  go,
  json,
  net,
  open,
  panel,
  root,
  router,
  setUpApp,
  settle,
  start,
  tearDownApp,
} from "~/components/assistant-app.testkit";
import {
  CATALOG,
  entry,
  mergeProposal,
  mergeReport,
  moveProposal,
  renameProposal,
} from "~/lib/assistant-operations.testkit";
import { useAssistantThread } from "~/lib/assistant-thread";
import { switchLocale } from "~/lib/i18n";
import { queryClient } from "~/lib/query-client";

// O cartão montado a partir do catálogo, no app inteiro: roteador, telas, cache
// e conversa são os reais; só a rede é falsa.

const ALPHA = "/s/default/alpha";
const BETA = "/s/default/beta";

beforeEach(() => setUpApp());
afterEach(async () => {
  switchLocale("en");
  vi.restoreAllMocks();
  await tearDownApp();
});

/** Um portão: a resposta só sai quando o teste solta. */
function gate(): { release: () => void; wait: Promise<void> } {
  let release!: () => void;
  return { wait: new Promise((resolve) => (release = resolve)), release: () => release() };
}

const admin = () => net.calls.filter(({ url }) => /\/admin\/(?!projects|status|pending|checkpoints|activity|sessions)|\/management\/v1\/(?!projects|sessions)/.test(url));
const sent = () => admin().map(({ body, url }) => [url, body === "" ? null : JSON.parse(body)]);
const field = () => card().querySelector("input");
const alert = () => card().querySelector('[role="alert"]')?.textContent ?? null;
const live = () => card().querySelector('[role="status"]')!.textContent;
const status = () => card().dataset.status;

function type(value: string): void {
  field()!.value = value;
  field()!.dispatchEvent(new Event("input", { bubbles: true }));
  flush();
}

async function press(label: string): Promise<void> {
  button(label, card())!.click();
  await settle(30);
}

async function propose(proposal: object): Promise<void> {
  const turn = await ask("do it");
  turn.push("proposal", proposal);
  turn.push("answer", { citations: [], text: "Here it is." });
  turn.push("done");
  await settle();
}

async function mount(proposal: object, path = ALPHA): Promise<void> {
  await start(path);
  await open();
  await propose(proposal);
}

/** O servidor que une: a prévia conta, a confirmação faz. */
function merging(over: { preview?: () => Response | Promise<Response>; run?: () => Response | Promise<Response> } = {}) {
  net.route = (url, init) => {
    if (!url.endsWith("/admin/merge-project")) return undefined;
    const confirmed = JSON.parse(String(init?.body)).confirm === true;
    if (confirmed) return over.run?.() ?? json({ ...mergeReport, dry_run: false });
    return over.preview?.() ?? json(mergeReport);
  };
}

describe("merging two projects, from the proposal to the lists", () => {
  it("previews, asks for the name, runs once, refreshes the lists and leaves the project that is gone", async () => {
    merging();
    await mount(mergeProposal, BETA);
    const text = card().textContent!;
    const facts = [...card().querySelectorAll("dt")].map((label) => [
      label.textContent,
      label.nextElementSibling!.textContent,
    ]);
    expect(facts).toEqual([
      ["Goes away", "beta"],
      ["Stays", "alpha"],
      ["Workspace", "default"],
    ]);
    expect(text).toContain("Merge projects");
    expect(text).toContain("Cannot be undone");
    expect(text, "the English summary of the server gives way to the card's own text").not.toContain(
      mergeProposal.summary,
    );
    expect(button("Execute", card())!.disabled).toBe(true);
    type("beta");
    expect(button("Execute", card())!.disabled, "the name alone is not enough").toBe(true);
    type("");

    await press("Preview");
    expect(sent()).toEqual([["/admin/merge-project", { ...mergeProposal.body, confirm: false }]]);
    const counts = [...card().querySelectorAll("strong")].map((value) => [
      value.previousElementSibling!.textContent,
      value.textContent,
    ]);
    expect(counts).toEqual([
      ["Page versions", "12"],
      ["Sessions", "7"],
      ["Handoffs", "3"],
      ["Pages in both", "1"],
    ]);
    expect(live()).toBe("Preview ready");
    expect(document.activeElement).toBe(card());
    expect(button("Execute", card())!.disabled, "the preview alone is not enough").toBe(true);

    for (const wrong of ["bet", "Beta", "beta ", " beta", "alpha", "default/beta"]) {
      type(wrong);
      expect(button("Execute", card())!.disabled, wrong).toBe(true);
      field()!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" }));
      await settle();
    }
    expect(sent()).toHaveLength(1);

    type("beta");
    const execute = button("Execute", card())!;
    expect(execute.disabled).toBe(false);
    expect(execute.dataset.variant).toBe("destructive");
    queryClient.setQueryData(["api", "projects", "default"], []);
    queryClient.setQueryData(["shell", "projects"], []);
    net.calls = [];
    execute.click();
    execute.click();
    await settle(40);
    expect(sent()).toEqual([["/admin/merge-project", mergeProposal.body]]);
    expect(status()).toBe("done");
    expect(live()).toBe("done");
    expect(card().textContent!.replace(/[\u2068\u2069]/g, "")).toContain("“beta” is now part of “alpha”.");
    expect(document.activeElement).toBe(card());

    expect(router.state.location.pathname).toBe(ALPHA);
    for (const key of [["api", "projects", "default"], ["shell", "projects"]]) {
      expect(queryClient.getQueryState(key)?.isInvalidated, key.join("/")).toBe(true);
    }
    const late = net.calls.filter(({ url }) => url.includes("/projects/beta/"));
    expect(late, "the project that is gone is not asked for again").toEqual([]);
  });

  it("the model is told the outcome and nothing of the answer", async () => {
    merging();
    await mount(mergeProposal);
    await press("Preview");
    type("beta");
    await press("Execute");
    const next = await ask("and now?");
    const messages = JSON.stringify(next.body.messages);
    expect(messages).toContain("merge_project");
    expect(messages).toContain("confirmed by the user and applied");
    expect(messages).not.toContain("page_versions");
  });

  it("two projects that read the same show their ids", async () => {
    await mount({ ...mergeProposal, target: { ...mergeProposal.target, from: "Alpha" } });
    const [gone, stays] = [...card().querySelectorAll("dd")].map((value) => value.textContent);
    expect(gone).toBe(`Alpha (${mergeProposal.body.from_project_id})`);
    expect(stays).toBe(`alpha (${mergeProposal.body.into_project_id})`);
  });

  it("a preview that does not say it is one does not open the way", async () => {
    merging({ preview: () => json({ ...mergeReport, dry_run: false }) });
    await mount(mergeProposal);
    await press("Preview");
    type("beta");
    expect(alert()).toContain("could not be read");
    expect(button("Execute", card())!.disabled).toBe(true);
    expect(status()).toBe("pending");
  });

  it("the preview tells of a project renamed after the proposal", async () => {
    merging({ preview: () => json({ ...mergeReport, from: "default/beta-old" }) });
    await mount(mergeProposal);
    await press("Preview");
    expect(card().textContent!.replace(/[\u2068\u2069]/g, "")).toContain(
      "“beta” was renamed after this proposal: it is now “beta-old”.",
    );
  });

  it("a failed run asks for another preview, and then it works", async () => {
    let refuse = true;
    merging({
      run: () =>
        refuse
          ? json({ error: "project has 2 open session(s); finish them before merging the project" }, 409)
          : json({ ...mergeReport, dry_run: false }),
    });
    await mount(mergeProposal);
    await press("Preview");
    type("beta");
    await press("Execute");
    expect(status()).toBe("failed");
    expect(alert()).toBe("There is an open session in this project. Finish it and try again.");
    expect(document.activeElement).toBe(card());
    expect(button("Execute", card())!.disabled).toBe(true);
    refuse = false;
    await press("Preview");
    await press("Try again");
    expect(status()).toBe("done");
  });

  it.each([
    [409, "project has 1 open session(s); finish them before merging the project", "There is an open session"],
    [404, "project not found in workspace", "The project of this proposal no longer exists"],
    [409, "path 'a/B.md' equals 'a/b.md' under case or Unicode normalization", "a page whose paths clash"],
    [409, "project has 1 active managed run(s) in workstream(s) x", "An agent is still running"],
    [409, "project pages changed while the merge was being prepared", "changed in the meantime"],
    [409, "something new", "Something changed on the server"],
    [403, "admin operation is root-only in multi-user mode", "Your account cannot run this operation"],
    [500, "disk I/O error", "The server rejected the operation"],
  ])("a preview refused with %i (%s) says it in plain words and can be asked again", async (code, error, text) => {
    let answer = json({ error }, code);
    merging({ preview: () => answer });
    await mount(mergeProposal);
    await press("Preview");
    expect(alert()).toContain(text);
    expect(status()).toBe("pending");
    answer = json(mergeReport);
    await press("Preview");
    expect(alert()).toBeNull();
    expect(live()).toBe("Preview ready");
  });

  it("the card speaks the language of the screen", async () => {
    merging();
    await mount(mergeProposal);
    switchLocale("pt-BR");
    await settle();
    const text = card().textContent!.replace(/[\u2068\u2069]/g, "");
    expect(text).toContain("Unir projetos");
    expect(text).toContain("Tudo o que está em “beta” passa para “alpha”, e “beta” deixa de existir.");
    expect(text).toContain("Sem volta");
    expect(text).toContain("Digite beta para confirmar");
  });
});

describe("renaming and moving", () => {
  const answers: Record<string, unknown> = {
    "/admin/move-project": { from: "default/beta", moved_via: "true-move", to: "archive/beta" },
    "/admin/rename-project": { from: "beta", pages: 4, project_id: "x", to: "gamma", workspace: "default" },
  };
  beforeEach(() => {
    net.route = (url) => {
      if (url in answers) return json(answers[url]);
      return /\/handoffs(\?|$)/.test(url) ? json({ handoffs: [] }) : undefined;
    };
  });

  it.each([
    [renameProposal, "/s/default/gamma/handoffs", "The project is now called “gamma”.", "reverse operation"],
    [moveProposal, "/s/archive/beta/handoffs", "The project is now in the workspace “archive”.", "reverse operation"],
  ])("$operation runs with the button and keeps the person in the same tab", async (proposal, path, text, undo) => {
    await mount(proposal, `${BETA}/handoffs`);
    expect(card().textContent).toContain(undo);
    expect(field()).toBeNull();
    expect(button("Preview", card())).toBeUndefined();
    await press("Execute");
    expect(sent()).toEqual([[`/admin/${proposal.operation.replace("_", "-")}`, proposal.body]]);
    expect(card().textContent!.replace(/[\u2068\u2069]/g, "")).toContain(text);
    expect(router.state.location.pathname).toBe(path);
  });

  it("a person on another screen stays there", async () => {
    await mount(renameProposal, ALPHA);
    await press("Execute");
    expect(status()).toBe("done");
    expect(router.state.location.pathname).toBe(ALPHA);
  });

  it("a person who left while it ran is not taken back", async () => {
    const held = gate();
    net.route = (url) =>
      url.endsWith("/admin/rename-project")
        ? held.wait.then(() => json(answers["/admin/rename-project"]))
        : undefined;
    await mount(renameProposal, BETA);
    await press("Execute");
    await go("/workspaces");
    held.release();
    await settle(30);
    expect(status()).toBe("done");
    expect(router.state.location.pathname).toBe("/workspaces");
  });

  it("an open editor is not taken from the person", async () => {
    await mount(renameProposal, BETA);
    await router.navigate({ search: { mode: "edit" }, to: `${BETA}/pages/notes/old.md` } as never);
    await settle();
    await press("Execute");
    expect(status()).toBe("done");
    expect(router.state.location.pathname).toBe(`${BETA}/pages/notes/old.md`);
    expect(card().querySelector("a")!.getAttribute("href")).toContain("/s/default/gamma");
  });

  it("a move of the project of the active session says so, and works once it is over", async () => {
    let busy = true;
    const error =
      "default/beta is the active session's project; a live move risks stale-cache writes. Re-run with force=true to proceed.";
    net.route = (url) => {
      if (!url.endsWith("/admin/move-project")) return undefined;
      return busy ? json({ error }, 409) : json(answers["/admin/move-project"]);
    };
    await mount(moveProposal);
    await press("Execute");
    expect(status()).toBe("failed");
    expect(alert()).toBe("There is an open session in this project. Finish it and try again.");
    busy = false;
    await press("Try again");
    expect(status()).toBe("done");
    expect(sent()).toEqual([
      ["/admin/move-project", moveProposal.body],
      ["/admin/move-project", moveProposal.body],
    ]);
  });

  it.each([
    [mergeProposal, "from"],
    [renameProposal, "project"],
    [moveProposal, "project"],
  ])("$operation shows a long name whole, though the summary cuts it", async (proposal, key) => {
    const name = `${"long-".repeat(30)}end`;
    await mount({ ...proposal, target: { ...proposal.target, [key]: name } });
    expect([...card().querySelectorAll("dd")].map((value) => value.textContent)).toContain(name);
    await press("Discard");
    expect(card().textContent).toContain(name);
  });

  it("a name already taken is said so", async () => {
    net.route = (url) =>
      url.endsWith("/admin/rename-project")
        ? json({ error: "project name 'gamma' is already taken in this workspace" }, 422)
        : undefined;
    await mount(renameProposal);
    await press("Execute");
    expect(alert()).toContain("already a project with this name");
    expect(button("Try again", card())).toBeUndefined();
  });
});

describe("the catalog behind the card", () => {
  const catalogCalls = () => net.calls.filter(({ url }) => url.endsWith("/assistant/operations"));

  it("says it is loading, and offers nothing to run until it arrives", async () => {
    const held = gate();
    net.route = (url) =>
      url.endsWith("/assistant/operations") ? held.wait.then(() => json(CATALOG)) : undefined;
    await mount(commit);
    expect(live()).toBe("Loading the operation…");
    expect(button("Execute", card())).toBeUndefined();
    expect(button("Discard", card())).toBeDefined();
    held.release();
    await settle();
    expect(button("Execute", card())!.disabled).toBe(false);
    expect(live()).toBe("");
  });

  it("explains when it cannot be loaded, and loads it on request", async () => {
    // A consulta tenta de novo uma vez, sozinha, antes de desistir.
    let down = true;
    net.route = (url) => (url.endsWith("/assistant/operations") && down ? json({}, 503) : undefined);
    await mount(commit);
    await vi.waitFor(() => {
      flush();
      expect(alert()).toContain("Could not load this server's operations. Nothing was run.");
    }, { timeout: 5000 });
    expect(button("Execute", card())).toBeUndefined();
    down = false;
    await press("Try again");
    expect(document.activeElement).toBe(card());
    expect(alert()).toBeNull();
    expect(button("Execute", card())!.disabled).toBe(false);
  });

  it("a catalog out of contract is one that did not load", async () => {
    net.route = (url) => (url.endsWith("/assistant/operations") ? json({ tools: [] }) : undefined);
    await mount(commit);
    await vi.waitFor(() => {
      flush();
      expect(alert()).toContain("Could not load");
    }, { timeout: 5000 });
  });

  it("a malformed entry leaves the others working", async () => {
    net.operations = [entry("lint", { path: "https://evil.example/admin/lint" }), entry("commit")];
    await mount(commit);
    expect(button("Execute", card())!.disabled).toBe(false);
    await propose({ ...commit, body: {}, id: "lint", operation: "lint" });
    const cards = panel()!.querySelectorAll<HTMLElement>("[data-proposal-id]");
    expect(button("Execute", cards[1]!)).toBeUndefined();
    expect(cards[1]!.textContent).toContain("does not offer this operation");
    expect(sent()).toEqual([]);
  });

  it("an operation the server does not have is explained, and can be discarded", async () => {
    await mount({ ...commit, operation: "launch_rocket" });
    expect(card().textContent).toContain("Server operation: launch_rocket");
    expect(card().textContent).toContain("This server does not offer this operation");
    expect(button("Execute", card())).toBeUndefined();
    await press("Discard");
    expect(status()).toBe("dismissed");
    expect(document.activeElement).toBe(card());
  });

  it("an operation of a server updated after the last look is found", async () => {
    net.operations = [entry("commit")];
    await mount(commit);
    expect(catalogCalls()).toHaveLength(1);
    net.operations = CATALOG.operations;
    await propose(renameProposal);
    const cards = panel()!.querySelectorAll<HTMLElement>("[data-proposal-id]");
    expect(button("Execute", cards[1]!)!.disabled).toBe(false);
    expect(catalogCalls()).toHaveLength(2);
  });

  it("a person who lost the permission is told so, and the operation is gone from the card", async () => {
    await mount(commit);
    net.route = (url) => (url.endsWith("/admin/commit") ? json({ error: "root-only" }, 403) : undefined);
    net.operations = [];
    await press("Execute");
    expect(status()).toBe("failed");
    expect(alert()).toBe("Your account cannot run this operation.");
    expect(button("Try again", card())).toBeUndefined();
    expect(button("Execute", card())).toBeUndefined();
  });

  it("a preview refused for permission takes the operation off a card still waiting", async () => {
    net.route = (url) => (url.endsWith("/admin/reorg") ? json({ error: "root-only" }, 403) : undefined);
    await mount({ ...commit, body: { dry_run: false }, operation: "reorg", preview: true });
    expect(button("Execute", card())!.disabled).toBe(false);
    net.operations = [];
    await press("Preview");
    expect(status()).toBe("pending");
    expect(alert()).toBe("Your account cannot run this operation.");
    expect(button("Execute", card())).toBeUndefined();
    expect(document.activeElement).toBe(card());
  });

  it("the route in the event is never used", async () => {
    await mount({ ...commit, method: "DELETE", path: "/admin/users/root" });
    await press("Execute");
    expect(sent()).toEqual([["/admin/commit", { message: "save" }]]);
  });

  it.each([
    ["a field the catalog does not have", { message: "save", force: true }],
    ["a message over the limit", { message: "x".repeat(201) }],
  ])("a body with %s is not sent", async (_name, body) => {
    await mount({ ...commit, body });
    expect(card().textContent).toContain("does not match what the server accepts");
    expect(button("Execute", card())).toBeUndefined();
    expect(sent()).toEqual([]);
  });

  it("an operation that only the catalog knows runs with the generic text", async () => {
    net.operations = [
      ...CATALOG.operations,
      entry("commit", {
        arguments: [{ max_chars: 300, name: "project", required: true, type: "project_name" }],
        id: "archive_project",
        method: "PUT",
        path: "/management/v1/archives/{project}",
        preview: { dry_run: true },
        request: [
          { argument: "project", in: "path", name: "project" },
          { in: "body", name: "dry_run", value: false },
        ],
        undo: "inverse",
      }),
    ];
    const methods: unknown[] = [];
    net.route = (url, init) => {
      if (!url.includes("/management/v1/archives/")) return undefined;
      methods.push(init?.method);
      return json({ archived: 4, note: "<img src=x>" });
    };
    await mount({
      ...commit,
      body: { dry_run: false, project: "beta" },
      operation: "archive_project",
      preview: true,
      summary: "Put beta away.",
      target: { project: "beta", workspace: "default" },
    });
    const text = card().textContent!;
    expect(text).toContain("Server operation: archive_project");
    expect(text).toContain("Put beta away.");
    expect(text).toContain("default/beta/");
    expect(text).toContain("Can be undone with the reverse operation");
    await press("Preview");
    await press("Execute");
    expect(sent()).toEqual([
      ["/management/v1/archives/beta", { dry_run: true }],
      ["/management/v1/archives/beta", { dry_run: false }],
    ]);
    expect(methods).toEqual(["PUT", "PUT"]);
    expect(status()).toBe("done");
    button("Server response", card())!.click();
    await settle();
    expect(card().textContent).toContain('"archived": 4');
    expect(card().querySelector("img")).toBeNull();
  });
});

describe("clicks, people and cards that change in the middle", () => {
  it("a preview that arrives after the card was discarded changes nothing", async () => {
    const held = gate();
    merging({ preview: () => held.wait.then(() => json(mergeReport)) });
    await mount(mergeProposal);
    await press("Preview");
    expect(live()).toBe("Previewing…");
    expect(button("Preview", card())).toBeUndefined();
    await press("Discard");
    expect(status()).toBe("dismissed");
    held.release();
    await settle(30);
    expect(status()).toBe("dismissed");
    expect(card().querySelector("[data-operation-result]")).toBeNull();
    expect(live()).toBe("discarded");
    expect(sent()).toHaveLength(1);
  });

  it("another person in the session runs nothing, and the conversation goes away", async () => {
    merging();
    await mount(mergeProposal);
    await press("Preview");
    type("beta");
    net.me = bob;
    await press("Execute");
    expect(sent()).toHaveLength(1);
    expect(panel()?.querySelector("[data-proposal-id]") ?? null).toBeNull();
    net.me = root;
  });

  it("an old card brought back by its version needs a new preview", async () => {
    merging();
    await mount(mergeProposal);
    await press("Preview");
    type("beta");
    expect(button("Execute", card())!.disabled).toBe(false);
    const thread = useAssistantThread();
    const question = thread.messages()[0]!.id!;
    expect(thread.edit(question, "something else")).toBe(true);
    await settle();
    net.turns.at(-1)!.push("answer", { citations: [], text: "Fine." });
    net.turns.at(-1)!.push("done");
    await settle();
    expect(panel()!.querySelector("[data-proposal-id]")).toBeNull();
    expect(thread.selectVersion(thread.messages()[0]!.id!, 0)).toBe(true);
    await settle();
    expect(status()).toBe("pending");
    type("beta");
    expect(button("Execute", card())!.disabled).toBe(true);
    expect(sent()).toHaveLength(1);
  });

  it("a name with markup, a text direction mark or no end is only text", async () => {
    merging();
    const from = `<img src=x onerror="pwned()">\u202e${"x".repeat(5_000)}`;
    await mount({ ...mergeProposal, target: { ...mergeProposal.target, from } });
    expect(card().querySelector("img")).toBeNull();
    const shown = card().querySelector("dd bdi")!;
    expect(shown.textContent).toBe(from);
    expect(shown.parentElement!.className).toContain("wrap-anywhere");
    expect(card().querySelectorAll("dd bdi")[1]!.textContent).toBe("alpha");
    await press("Preview");
    type(from);
    expect(button("Execute", card())!.disabled).toBe(false);
  });

  it("a server that cannot be reached says so and can be tried again", async () => {
    await mount(commit);
    net.route = (url) => {
      if (url.endsWith("/admin/commit")) throw new TypeError("Failed to fetch");
      return undefined;
    };
    await press("Execute");
    expect(alert()).toBe("Could not reach the server.");
    net.route = undefined;
    await press("Try again");
    expect(status()).toBe("done");
  });
});

describe("an answer with a secret", () => {
  const SECRET = "s3cr3t-value-only-here";
  const rotate = entry("commit", { id: "rotate_key", path: "/admin/rotate", secret: true });
  const proposal = { ...commit, operation: "rotate_key" };

  it("stays in the card, with a button to copy, and nowhere else", async () => {
    const said = (["debug", "error", "info", "log", "warn"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    const copied = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copied } });
    net.operations = [rotate];
    net.route = (url) => (url.endsWith("/admin/rotate") ? json({ token: SECRET }) : undefined);
    await mount(proposal);
    await press("Execute");
    expect(status()).toBe("done");
    expect(card().querySelector("[data-operation-secret] pre")!.textContent).toBe(SECRET);
    await press("Copy");
    expect(copied).toHaveBeenCalledWith(SECRET);

    const next = await ask("what is the key?");
    expect(next.body.messages.length).toBeGreaterThan(1);
    expect(JSON.stringify(next.body)).not.toContain(SECRET);
    expect(JSON.stringify(useAssistantThread().messages())).not.toContain(SECRET);
    expect(JSON.stringify(queryClient.getQueryCache().getAll().map(({ state }) => state.data) ?? null)).not.toContain(SECRET);
    const stored = [localStorage, sessionStorage].flatMap((storage) =>
      Array.from({ length: storage.length }, (_, index) => storage.getItem(storage.key(index)!)),
    );
    expect(stored.join("\n")).not.toContain(SECRET);
    expect(JSON.stringify(said.map(({ mock }) => mock.calls.map(String)))).not.toContain(SECRET);
  });

  it.each([
    ["an answer that is not JSON", () => new Response(SECRET, { status: 200 })],
    ["a refusal that repeats it", () => json({ error: `bad ${SECRET}` }, 400)],
  ])("%s does not leak it into the conversation", async (_name, answer) => {
    net.operations = [rotate];
    net.route = (url) => (url.endsWith("/admin/rotate") ? answer() : undefined);
    await mount(proposal);
    await press("Execute");
    expect(status()).toBe("failed");
    expect(alert()).not.toBe("");
    expect(JSON.stringify(useAssistantThread().messages())).not.toContain(SECRET);
    expect(card().textContent).not.toContain(SECRET);
  });
});
