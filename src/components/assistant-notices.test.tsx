import { focusManager } from "@tanstack/solid-query";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { A, B, ask, bob, button, card, commit, composer, draft, go, host, json, key, net, open, panel, root, settle, setUpApp, shown, start, tearDownApp, toggle } from "~/components/assistant-app.testkit";
import { clearAssistant } from "~/lib/assistant-thread";
import { installViewport } from "~/lib/assistant-viewport.testkit";
import { applyServerIdentity, authMe, signOut } from "~/lib/auth";
import { switchLocale } from "~/lib/i18n";
import { queryClient } from "~/lib/query-client";

// Os avisos com o roteador, o Shell, o painel e o cache reais; só a rede é falsa.

const notice = (id: string, more: Record<string, unknown> = {}) => ({
  count: 3,
  id,
  kind: "waiting_messages",
  operation: null,
  params: { days: 7 },
  project: "alpha",
  severity: "warning",
  since: "2026-12-10T10:00:00Z",
  workspace: "default",
  ...more,
});
const sameName = notice("same", {
  count: 2,
  kind: "shared_project_name",
  operation: { arguments: { from: "id-of-old", into: "id-of-new", workspace: "default" }, id: "merge_project" },
  params: { name: "api", projects: ["api-old", "acme-api"] },
  project: null,
  since: null,
});
const suggestion = (id: string) => notice(id, { kind: "waiting_handoffs", severity: "suggestion" });
const failure = notice("disk", {
  count: 1,
  kind: "low_disk",
  params: { free_bytes: 1024 ** 3, total_bytes: 100 * 1024 ** 3 },
  project: null,
  severity: "error",
  workspace: null,
});

let answer: () => Promise<Response> | Response;
const serve = (notices: unknown[], more = 0) => (answer = () => json({ more, notices }));
const asked = () => net.calls.filter(({ url }) => url.includes("/assistant/notices")).length;
const badge = () => host.querySelector('[data-testid="assistant-notice-count"]')?.textContent ?? null;
const items = () => [...(panel()?.querySelectorAll<HTMLElement>("[data-notice-id]") ?? [])];
const ids = () => items().map((item) => item.dataset.noticeId);
const bar = () => panel()!.querySelector<HTMLElement>('[data-testid="assistant-notice-bar"]');
const press = async (label: string, scope?: ParentNode) => {
  button(label, scope)!.click();
  await settle();
};
const comeBack = async () => {
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await settle();
};

beforeEach(() => {
  setUpApp();
  serve([]);
  net.route = (url) => (url.includes("/assistant/notices") ? answer() : undefined);
});
afterEach(async () => {
  vi.useRealTimers();
  focusManager.setFocused(undefined);
  switchLocale("en");
  await tearDownApp();
});

describe("[E1] the number on the button", () => {
  it("counts errors and warnings, never suggestions, and the name says how many", async () => {
    serve([failure, notice("a"), suggestion("s")]);
    await start(A);
    expect(badge()).toBe("2");
    expect(toggle()!.getAttribute("aria-label")).toBe("Open the assistant, 2 notices");
    expect(shown(), "the panel stays closed").toBe(false);
  });

  it("says 9+ from ten on, and the name keeps the exact number", async () => {
    serve(Array.from({ length: 9 }, (_, at) => notice(`n${at}`)));
    await start(A);
    expect(badge()).toBe("9");
    await go("/help");
    serve(Array.from({ length: 12 }, (_, at) => notice(`n${at}`)));
    applyServerIdentity(bob);
    net.me = bob;
    await settle();
    expect(badge()).toBe("9+");
    expect(toggle()!.getAttribute("aria-label")).toBe("Open the assistant, 12 notices");
  });

  it("has no number with nothing, or only suggestions, and one hidden stops counting", async () => {
    serve([suggestion("s")]);
    await start(A);
    expect(badge()).toBeNull();
    expect(toggle()!.getAttribute("aria-label")).toBe("Open the assistant");
  });
});

describe("[E2] the list", () => {
  it("a double click on Hide takes one notice, not the one that moved into its place", async () => {
    serve([notice("a"), notice("b"), notice("c")]);
    await start(A);
    await open();
    const hide = (detail: number) =>
      items()[0]!
        .querySelector("[data-notice-hide]")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail }));
    hide(1);
    await settle();
    expect(ids()).toEqual(["b", "c"]);
    hide(2);
    await settle();
    expect(ids()).toEqual(["b", "c"]);
    hide(1);
    await settle();
    expect(ids()).toEqual(["c"]);
  });

  it("shows three, the most severe first even out of order, above the ready questions; the rest on request", async () => {
    serve([suggestion("s"), notice("a"), failure, notice("b")]);
    await start(A);
    await open();
    expect(ids()).toEqual(["disk", "a", "b"]);
    const list = panel()!.querySelector('[data-testid="assistant-notices"]')!;
    const questions = panel()!.querySelector('[data-testid="assistant-suggestions"]')!;
    expect(list.compareDocumentPosition(questions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(items()[0].textContent).toContain("Error: The server's disk is almost full: 1.0 GB left of 100.0 GB.");
    expect(items()[1].textContent).toContain("3 messages have been waiting for more than 7 days.");
    expect(items()[1].textContent).toContain("default/alpha");
    const described = document.getElementById(button("Explain", items()[1])!.getAttribute("aria-describedby")!);
    expect(described!.textContent, "the button says which notice it is of").toMatch(/^Warning: 3 messages.*default\/alpha/);
    expect(items()[1].querySelector("time")!.dateTime).toBe("2026-12-10T10:00:00.000Z");
    await press("Show all");
    expect(ids()).toEqual(["disk", "a", "b", "s"]);
    expect(button("Show less")!.getAttribute("aria-expanded")).toBe("true");
  });

  it("with one notice there is nothing more to show; with fifty and `more`, it says how many were left out", async () => {
    serve([notice("a")]);
    await start(A);
    await open();
    expect(ids()).toEqual(["a"]);
    expect(button("Show all")).toBeUndefined();
    serve(Array.from({ length: 50 }, (_, at) => notice(`n${at}`)), 7);
    net.me = bob;
    applyServerIdentity(bob);
    await settle();
    await open();
    expect(items()).toHaveLength(3);
    await press("Show all");
    expect(items()).toHaveLength(50);
    expect(panel()!.textContent).toContain("The server has 7 more");
  });

  it("during a conversation it is one closed line, that opens and closes", async () => {
    serve([failure, notice("a"), suggestion("s")]);
    await start(A);
    await open();
    const turn = await ask("hello");
    turn.push("answer", { citations: [], text: "hi" });
    turn.push("done");
    await settle();
    expect(items()).toHaveLength(0);
    await press("3 notices");
    expect(bar()!.contains(items()[0])).toBe(true);
    expect(ids()).toEqual(["disk", "a", "s"]);
    await press("3 notices");
    await vi.waitFor(() => {
      flush();
      expect(items()).toHaveLength(0);
    });
  });

  it("follows the language", async () => {
    serve([notice("a")]);
    await start(A);
    await open();
    switchLocale("pt-BR");
    await settle();
    expect(items()[0].textContent).toContain("3 mensagens esperam há mais de 7 dias.");
    switchLocale("es");
    await settle();
    expect(items()[0].textContent).toContain("3 mensajes esperan desde hace más de 7 días.");
  });

  it("writes a hostile name as text", async () => {
    const project = "<img src=x onerror=alert(1)>\u202eabc";
    serve([notice("a", { project })]);
    await start(A);
    await open();
    expect(items()[0].querySelector("img")).toBeNull();
    expect(items()[0].querySelector("bdi")!.textContent).toBe(`default/${project}`);
  });
});

describe("[E3] resolving asks the assistant, and nothing runs by itself", () => {
  it("sends the question with names and mentions, never ids; the card then waits for the person", async () => {
    net.status = { available: true, mentions: true, reason: "ok" };
    serve([sameName]);
    await start(B);
    await open();
    const admin = () => net.calls.filter(({ url }) => url.includes("/admin/")).length;
    const before = admin();
    await press("Resolve");
    expect(net.turns).toHaveLength(1);
    const { messages, scope } = net.turns[0].body as { messages: Array<Record<string, unknown>>; scope: unknown };
    expect(messages).toEqual([
      {
        mentions: [
          { project: "api-old", workspace: "default" },
          { project: "acme-api", workspace: "default" },
        ],
        role: "user",
        text: "The projects @api-old and @acme-api of the workspace default answer to the same name. Merge the two.",
      },
    ]);
    expect(scope).toEqual({ project: "beta", workspace: "default" });
    expect(net.calls.map(({ body }) => body).join()).not.toContain("id-of-");
    net.turns[0].push("proposal", commit);
    net.turns[0].push("done");
    await settle();
    expect(card().dataset.status).toBe("pending");
    expect(admin(), "no operation was called").toBe(before);
  });

  it("a double click asks once, and while it answers the button is disabled", async () => {
    serve([sameName, notice("a")]);
    await start(A);
    await open();
    const resolve = button("Resolve")!;
    resolve.click();
    resolve.click();
    await settle();
    expect(net.turns).toHaveLength(1);
    await press("2 notices");
    button("Resolve")!.click();
    await settle();
    expect(net.turns).toHaveLength(1);
    expect(button("Resolve")!.getAttribute("aria-disabled")).toBe("true");
  });

  it("without an operation it only explains, in the project of the notice", async () => {
    serve([notice("a")]);
    await start(B);
    await open();
    expect(button("Resolve")).toBeUndefined();
    await press("Explain");
    const { messages, scope } = net.turns[0].body as { messages: Array<{ text: string }>; scope: unknown };
    expect(messages[0].text).toBe(
      "In the project alpha of the workspace default: 3 messages have been waiting for more than 7 days. Explain what this means and what I can do.",
    );
    expect(messages[0]).not.toHaveProperty("mentions");
    expect(scope).toEqual({ project: "alpha", workspace: "default" });
  });

  it("with the assistant unavailable the notices stay, without the buttons that need it", async () => {
    net.status = { available: false, reason: "not_configured" };
    serve([sameName]);
    await start(A);
    await open();
    expect(ids()).toEqual(["same"]);
    expect(button("Resolve")).toBeUndefined();
    expect(button("Don't tell me again")).toBeDefined();
  });

  it("a notice gone since the panel opened does not come back with the click", async () => {
    serve([sameName]);
    await start(A);
    await open();
    const resolve = button("Resolve")!;
    resolve.focus();
    serve([]);
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await comeBack();
    expect(ids()).toEqual([]);
    expect(panel()!.contains(document.activeElement), "the focus stays in the panel").toBe(true);
    resolve.click();
    await settle();
    expect(net.turns).toHaveLength(0);
  });
});

describe("[E4] not telling again", () => {
  it("hides that notice only, for this person, and brings it back on request", async () => {
    serve([notice("a"), notice("b"), notice("c")]);
    await start(A);
    await open();
    await press("Don't tell me again", items()[0]);
    expect(ids(), "the others of the same kind stay").toEqual(["b", "c"]);
    expect(badge()).toBe("2");
    expect((document.activeElement as HTMLElement).closest<HTMLElement>("[data-notice-id]")?.dataset.noticeId).toBe("b");

    net.me = bob;
    applyServerIdentity(bob);
    await settle();
    await open();
    expect(ids(), "another person still sees it").toEqual(["a", "b", "c"]);

    net.me = root;
    applyServerIdentity(root);
    await settle();
    await open();
    expect(ids()).toEqual(["b", "c"]);
    await press("Show all");
    await press("Bring back 1 hidden notice");
    expect(ids()).toEqual(["a", "b", "c"]);
    expect(badge()).toBe("3");
  });

  it("the last one hidden can still be brought back, and a new problem shows up", async () => {
    serve([notice("a")]);
    await start(A);
    await open();
    await press("Don't tell me again");
    expect(ids()).toEqual([]);
    expect(badge()).toBeNull();
    expect(panel()!.contains(document.activeElement)).toBe(true);
    serve([notice("a"), notice("new")]);
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await comeBack();
    expect(ids()).toEqual(["new"]);
    await press("Show all");
    await press("Bring back 1 hidden notice");
    expect(ids()).toEqual(["a", "new"]);
  });

  it("works without storage until the page is reloaded", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await open();
    const save = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try {
      await press("Don't tell me again", items()[0]);
      expect(save).toHaveBeenCalled();
      expect(localStorage.getItem("ai-memory-ui.notices-hidden.root"), "nothing was stored").toBeNull();
      expect(ids()).toEqual(["b"]);
    } finally {
      save.mockRestore();
    }
    // Com o armazenamento de volta, a próxima mudança já fica guardada.
    await press("Show all");
    await press("Bring back 1 hidden notice");
    expect(ids()).toEqual(["a", "b"]);
    expect(localStorage.getItem("ai-memory-ui.notices-hidden.root")).toBe("[]");
  });
});

const HIDDEN = "ai-memory-ui.notices-hidden.";
const talk = async () => {
  const turn = await ask("hello");
  turn.push("answer", { citations: [], text: "hi" });
  turn.push("done");
  await settle();
};
const line = () => bar()?.querySelector("button") ?? null;
/** Outra aba gravou: o navegador já mudou o armazenamento quando avisa esta. */
const otherTab = async (key: string, hidden: unknown[]) => {
  localStorage.setItem(key, JSON.stringify(hidden));
  window.dispatchEvent(new StorageEvent("storage", { key }));
  await settle();
};

const kept = (person = "root") => JSON.parse(localStorage.getItem(`${HIDDEN}${person}`) ?? "[]") as unknown[];
const keep = (value: unknown[], person = "root") => localStorage.setItem(`${HIDDEN}${person}`, JSON.stringify(value));
const at = (id: string, count: number, severity: string | null = "warning") => ({ count, id, severity });
/** A pessoa volta à aba depois de 5 minutos: outra leitura. */
const readAgain = async () => {
  vi.setSystemTime(Date.now() + 6 * 60_000);
  await comeBack();
};

describe("[F1] a hidden notice always has a way back", () => {
  it("during a conversation, the line stays with only hidden ones, and brings them back", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await open();
    await talk();
    await press("2 notices");
    await press("Don't tell me again", items()[0]);
    expect(line()!.textContent, "with one in sight, only that one counts").toBe("1 notice");
    await press("Don't tell me again", items()[0]);
    expect(line()!.textContent).toBe("2 hidden notices");
    expect(document.activeElement, "the focus goes to the line").toBe(line());
    expect(line()!.getAttribute("aria-expanded")).toBe("true");
    expect(badge()).toBeNull();
    await press("Bring back 2 hidden notices");
    expect(ids()).toEqual(["a", "b"]);
    expect(badge()).toBe("2");
    expect((document.activeElement as HTMLElement).closest<HTMLElement>("[data-notice-id]")?.dataset.noticeId).toBe("a");
  });

  it("the line is there, closed, for who had already hidden everything, in the three languages", async () => {
    localStorage.setItem(`${HIDDEN}root`, JSON.stringify(["a"]));
    serve([notice("a")]);
    await start(A);
    await open();
    expect(button("Bring back 1 hidden notice"), "without a conversation too").toBeDefined();
    await talk();
    expect(line()!.textContent).toBe("1 hidden notice");
    expect(line()!.getAttribute("aria-expanded")).toBe("false");
    switchLocale("pt-BR");
    await settle();
    expect(line()!.textContent).toBe("1 aviso escondido");
    switchLocale("es");
    await settle();
    expect(line()!.textContent).toBe("1 aviso oculto");
  });

  it("without notices there is no line", async () => {
    await start(A);
    await open();
    await talk();
    expect(bar()).toBeNull();
  });

  it("another person does not get the line of who was here", async () => {
    localStorage.setItem(`${HIDDEN}root`, JSON.stringify(["a"]));
    serve([notice("a")]);
    await start(A);
    await open();
    await talk();
    expect(line()!.textContent).toBe("1 hidden notice");
    net.me = bob;
    applyServerIdentity(bob);
    await settle();
    await open();
    expect(ids()).toEqual(["a"]);
    await talk();
    expect(line()!.textContent).toBe("1 notice");
  });
});

describe("[F2] the limits of what is kept", () => {
  it("keeps the 500 newest", async () => {
    localStorage.setItem(`${HIDDEN}root`, JSON.stringify(Array.from({ length: 700 }, (_, at) => `old-${at}`)));
    // Lista incompleta: numa completa, a leitura tiraria os que não vieram.
    serve([notice("a")], 1);
    await start(A);
    await open();
    await press("Don't tell me again");
    expect(ids()).toEqual([]);
    const kept = JSON.parse(localStorage.getItem(`${HIDDEN}root`)!) as unknown[];
    expect(kept).toHaveLength(500);
    expect([kept[0], kept.at(-2), kept.at(-1)]).toEqual([
      { count: null, id: "old-201", severity: null },
      { count: null, id: "old-699", severity: null },
      at("a", 3),
    ]);
  });

  it.each([
    ["{", ["a", "b"]],
    ["null", ["a", "b"]],
    ["5", ["a", "b"]],
    ['"a"', ["a", "b"]],
    ['{"a":1}', ["a", "b"]],
    ['[1,{},null,"a"]', ["b"]],
    ['[{"id":7,"count":3},{"count":3}]', ["a", "b"]],
    ['[{"id":"a","count":3,"severity":"fatal"}]', ["b"]],
    ['[{"id":"a","count":3,"severity":["error"]}]', ["b"]],
    ['[{"id":7,"count":3},{"count":3},{"id":"a","count":"many"}]', ["b"]],
  ])("a stored value that is not the list does not break it: %s", async (raw, left) => {
    localStorage.setItem(`${HIDDEN}root`, raw);
    serve([notice("a"), notice("b")]);
    await start(A);
    await open();
    expect(ids()).toEqual(left);
    await press("Don't tell me again", items()[0]);
    expect(ids()).toEqual(left.slice(1));
    expect(JSON.parse(localStorage.getItem(`${HIDDEN}root`)!)).toContainEqual(at(left[0], 3));
  });

  it("the line counts what the server left out", async () => {
    serve([notice("a"), notice("b")], 7);
    await start(A);
    await open();
    await talk();
    expect(line()!.textContent).toBe("9 notices");
  });
});

describe("a hidden notice and its count", () => {
  /** A pessoa volta à aba, e o servidor manda esta contagem. */
  const now = async (count: number) => {
    serve([notice("a", { count })]);
    await readAgain();
  };

  it("comes back when the count passes the one of when it was hidden, and hides again at the new one", async () => {
    serve([notice("a", { count: 3 })]);
    await start(A);
    await open();
    await press("Don't tell me again");
    expect(kept()).toEqual([at("a", 3)]);
    await now(3);
    expect(ids(), "the same count").toEqual([]);
    await now(4);
    expect(ids()).toEqual(["a"]);
    expect(badge()).toBe("1");
    await press("Don't tell me again");
    expect(kept()).toEqual([at("a", 4)]);
    await now(4);
    expect(ids()).toEqual([]);
  });

  it("goes down with the problem, so a new rise shows even under the first count", async () => {
    localStorage.setItem(`${HIDDEN}root`, JSON.stringify([at("a", 5)]));
    serve([notice("a", { count: 2 })]);
    await start(A);
    await open();
    expect(ids()).toEqual([]);
    expect(kept()).toEqual([at("a", 2)]);
    await now(3);
    expect(ids()).toEqual(["a"]);
  });

  it("the old formats stay hidden and get the count and the severity of the next reading", async () => {
    localStorage.setItem(`${HIDDEN}root`, JSON.stringify(["a", { count: 9, id: "b" }]));
    serve([notice("a", { count: 7 }), notice("b", { count: 9 })]);
    await start(A);
    await open();
    expect(ids()).toEqual([]);
    expect(kept()).toEqual([at("a", 7), at("b", 9)]);
    await now(8);
    expect(ids()).toEqual(["a"]);
  });

  it("a failed reading changes nothing, and a late answer only changes who asked", async () => {
    localStorage.setItem(`${HIDDEN}root`, JSON.stringify([at("a", 5)]));
    localStorage.setItem(`${HIDDEN}bob`, JSON.stringify([at("a", 5)]));
    answer = () => json({ error: "boom" }, 500);
    await start(A);
    expect(kept()).toEqual([at("a", 5)]);
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await comeBack();
    const lateForRoot = late;
    serve([notice("a", { count: 5 })]);
    net.me = bob;
    applyServerIdentity(bob);
    await settle();
    lateForRoot(json({ more: 0, notices: [notice("a", { count: 1 })] }));
    await settle();
    expect(kept("bob")).toEqual([at("a", 5)]);
  });
});

describe("a hidden notice whose problem ends or gets worse", () => {
  it("full disk: hidden while it lasts; freed and full again, it is told again", async () => {
    serve([failure]);
    await start(A);
    await open();
    await press("Don't tell me again");
    await readAgain();
    expect(ids(), "the same occurrence").toEqual([]);
    serve([]);
    await readAgain();
    expect(kept()).toEqual([{ ...at("disk", 1, "error"), ended: Date.now() }]);
    serve([failure]);
    await readAgain();
    expect(ids()).toEqual(["disk"]);
    expect(badge()).toBe("1");
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ["some were left out", () => json({ more: 1, notices: [] })],
    ["a source failed", () => json({ more: 0, notices: [notice("s", { kind: "source_unavailable" })] })],
    ["an item is out of the contract", () => json({ more: 0, notices: [{ id: "disk" }] })],
    ["the reading failed", () => json({ error: "boom" }, 500)],
    ["the route is missing", () => json({ error: "not found" }, 404)],
    ["the network fell in the middle", () => new Response('{"more":0,"notices":[', { status: 200 })],
    ["there is no network", () => Promise.reject(new TypeError("offline"))],
  ])("stays hidden when the list does not tell that it ended: %s", async (_name, response) => {
    keep([at("disk", 1, "error")]);
    answer = response;
    await start(A);
    await open();
    expect(asked()).toBe(1);
    expect(kept()).toEqual([at("disk", 1, "error")]);
    serve([failure]);
    await readAgain();
    expect(ids()).toEqual([]);
  });

  it("comes back when it gets more severe, with the same count", async () => {
    keep([at("a", 3, "suggestion"), at("b", 3)]);
    serve([notice("a", { severity: "suggestion" }), notice("b")]);
    await start(A);
    await open();
    expect(ids()).toEqual([]);
    serve([notice("a"), notice("b", { severity: "error" })]);
    await readAgain();
    expect(ids()).toEqual(["b", "a"]);
    await press("Don't tell me again", items()[0]);
    expect(kept()).toContainEqual(at("b", 3, "error"));
    expect(ids()).toEqual(["a"]);
  });

  it("what another tab hid as more severe stays hidden in a list read before", async () => {
    serve([notice("a")]);
    await start(A);
    await open();
    expect(ids()).toEqual(["a"]);
    await otherTab(`${HIDDEN}root`, [at("a", 3, "error")]);
    expect(ids()).toEqual([]);
  });

  it("an unknown severity in the storage is not kept", async () => {
    keep([at("other", 3, "fatal")]);
    serve([notice("a")], 1);
    await start(A);
    await open();
    await press("Don't tell me again");
    expect(kept()).toEqual([at("other", 3, null), at("a", 3)]);
  });

  it("less severe, it stays hidden, and the next rise shows", async () => {
    keep([at("a", 3, "error")]);
    serve([notice("a")]);
    await start(A);
    await open();
    expect(ids()).toEqual([]);
    expect(kept()).toEqual([at("a", 3, "warning")]);
    serve([notice("a", { severity: "error" })]);
    await readAgain();
    expect(ids()).toEqual(["a"]);
  });

  it("the reading of who was here before never clears the list of who is here now", async () => {
    keep([at("a", 3)]);
    keep([at("a", 3)], "bob");
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    await start(A);
    const lateForRoot = late;
    serve([notice("a")]);
    net.me = bob;
    applyServerIdentity(bob);
    await settle();
    lateForRoot(json({ more: 0, notices: [] }));
    await settle();
    expect(kept("bob")).toEqual([at("a", 3)]);
    await open();
    expect(ids()).toEqual([]);
  });

  it("an answer asked for before another tab changed the list does not undo that", async () => {
    keep([at("old", 3), at("b", 9)]);
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    await start(A);
    await open();
    vi.setSystemTime(Date.now());
    await otherTab(`${HIDDEN}root`, [at("old", 3), at("b", 5), at("new", 2)]);
    late(json({ more: 0, notices: [notice("b", { count: 4 })] }));
    await settle();
    expect(kept(), "only what was there and did not change is settled").toEqual([{ ...at("old", 3), ended: Date.now() }, at("b", 5), at("new", 2)]);
  });

  it("two tabs do not answer each other: a cleaning elsewhere is read, never written again", async () => {
    keep([at("a", 3), at("b", 3)]);
    serve([notice("a"), notice("b")]);
    await start(A);
    await open();
    expect(ids()).toEqual([]);
    const calls = asked();
    const save = vi.spyOn(localStorage, "setItem");
    try {
      await otherTab(`${HIDDEN}root`, [at("b", 3)]);
      await otherTab(`${HIDDEN}root`, [at("b", 3)]);
      expect(ids()).toEqual(["a"]);
      expect(save.mock.calls, "only the two writes of the other tab").toHaveLength(2);
      expect(asked()).toBe(calls);
      await readAgain();
      expect(asked()).toBe(calls + 1);
      expect(save.mock.calls, "a reading that changes nothing writes nothing").toHaveLength(2);
    } finally {
      save.mockRestore();
    }
  });
});

describe("[F2] a problem that ended, in a tab with the list from before", () => {
  const HOUR = 60 * 60_000;
  const ended = (id: string, when: number) => ({ ...at(id, 3), ended: when });

  it("does not come back until a later reading brings it", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await open();
    await press("Don't tell me again");
    const calls = asked();
    await otherTab(`${HIDDEN}root`, [ended("a", Date.now())]);
    expect(ids()).toEqual(["b"]);
    expect(badge()).toBe("1");
    await comeBack();
    expect(asked(), "less than five minutes").toBe(calls);
    expect(ids()).toEqual(["b"]);
    await readAgain();
    expect(ids(), "it is a problem again").toEqual(["a", "b"]);
  });

  it("both tabs see it end: the second does not write", async () => {
    keep([at("a", 3)]);
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    await start(A);
    const there = [ended("a", Date.now())];
    await otherTab(`${HIDDEN}root`, there);
    vi.setSystemTime(Date.now() + 1000);
    late(json({ more: 0, notices: [] }));
    await settle();
    expect(kept()).toEqual(there);
  });

  it("an old answer that arrives after the end does not show it", async () => {
    keep([at("a", 3)]);
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    await start(A);
    await open();
    await otherTab(`${HIDDEN}root`, [ended("a", Date.now())]);
    late(json({ more: 0, notices: [notice("a")] }));
    await settle();
    expect(ids()).toEqual([]);
  });

  it("bringing back takes it out for good", async () => {
    serve([notice("a")]);
    await start(A);
    await open();
    await otherTab(`${HIDDEN}root`, [ended("a", Date.now())]);
    expect(ids()).toEqual([]);
    await press("Bring back 1 hidden notice");
    expect(ids()).toEqual(["a"]);
    expect(kept()).toEqual([]);
  });

  it("leaves the storage after one day", async () => {
    const now = Date.now();
    keep([ended("new", now - 23 * HOUR), ended("old", now - 25 * HOUR)]);
    await start(A);
    expect(kept()).toEqual([ended("new", now - 23 * HOUR)]);
  });

  it("counts among the 500", async () => {
    const now = Date.now();
    keep(Array.from({ length: 500 }, (_, n) => ended(`e${n}`, now)));
    serve([notice("a")]);
    await start(A);
    await open();
    await press("Don't tell me again");
    expect(kept()).toHaveLength(500);
    expect(kept()[0]).toEqual(ended("e1", now));
  });

  it.each<[string, unknown]>([
    ["in the future", Date.now() + 365 * 24 * HOUR],
    ["text", "yesterday"],
    ["negative", -1],
    ["a list", [1]],
  ])("a stored time that is not one does not silence the notice: %s", async (_name, when) => {
    keep([{ ...at("a", 3), ended: when }]);
    serve([notice("a"), notice("b")]);
    await start(A);
    await open();
    expect(ids()).toEqual(["a", "b"]);
    await press("Don't tell me again", items()[1]);
    expect(kept(), "and does not stay in the storage").toEqual([at("b", 3)]);
  });
});

describe("[F1] another account signed in in another tab", () => {
  const bobReads = async (notices: unknown[]) => {
    net.me = bob;
    serve(notices);
    await readAgain();
  };

  it.each<[string, unknown[]]>([
    ["with nothing to tell", []],
    ["with a lower count", [notice("a", { count: 1 })]],
    ["with a lower severity", [suggestion("a")]],
    ["with a notice of its own", [notice("a"), notice("theirs")]],
  ])("its list, %s, is neither shown nor kept, and the page stays", async (_name, theirs) => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await open();
    await press("Don't tell me again");
    const cancel = vi.spyOn(queryClient, "cancelQueries");
    await bobReads(theirs);
    expect(ids()).toEqual([]);
    expect(badge()).toBeNull();
    expect(kept()).toEqual([at("a", 3)]);
    expect(kept("bob")).toEqual([]);
    expect(authMe()?.username).toBe("root");
    expect(shown(), "the panel stays open").toBe(true);
    expect(cancel).not.toHaveBeenCalled();
    cancel.mockRestore();
    net.me = root;
    serve([notice("a"), notice("b")]);
    await readAgain();
    expect(ids(), "back to the first account").toEqual(["b"]);
  });

  it.each<[string, () => void]>([
    ["the session ended", () => (net.me = null)],
    ["nobody could tell", () => {
      const before = net.route!;
      net.route = (url, init) => (url.endsWith("/auth/me") ? json({}, 500) : before(url, init));
    }],
  ])("shows and writes nothing when %s", async (_name, change) => {
    serve([notice("a")]);
    await start(A);
    await open();
    await press("Don't tell me again");
    change();
    serve([notice("c")]);
    await readAgain();
    expect(ids()).toEqual([]);
    expect(kept()).toEqual([at("a", 3)]);
    expect(authMe()?.username).toBe("root");
  });

  it("the text not saved in the editor stays", async () => {
    keep([at("a", 3)]);
    serve([notice("a")]);
    await start(`${B}/pages/notes/old.md?mode=edit`);
    const editor = () => host.querySelector<HTMLElement>('[data-testid="page-editor"] [contenteditable="true"]');
    await vi.waitFor(() => {
      flush();
      expect(editor()).not.toBeNull();
    }, { timeout: 5000 });
    const area = editor()!;
    (area.querySelector("p, h1, .cm-line") ?? area).append(" not saved yet");
    await settle();
    const calls = asked();
    await bobReads([]);
    expect(asked()).toBe(calls + 1);
    expect(editor()).toBe(area);
    expect(area.textContent).toContain("not saved yet");
    expect(kept()).toEqual([at("a", 3)]);
  });

  it("the message that the session changed stays on the page", async () => {
    keep([at("z", 3)], "bob");
    serve([notice("z")]);
    await start(A);
    await open();
    net.me = bob;
    draft("hello");
    key(composer(), "Enter");
    await settle();
    expect(authMe()?.username, "sending is what changes the account").toBe("bob");
    expect(net.turns).toHaveLength(0);
    if (!shown()) await open();
    const said = "The session changed; the conversation was cleared.";
    expect(panel()!.textContent).toContain(said);
    serve([]);
    await readAgain();
    expect(kept("bob"), "it did write").toEqual([{ ...at("z", 3), ended: Date.now() }]);
    expect(panel()!.textContent).toContain(said);
  });

  it("sending with a reading in progress changes the account and the page goes on", async () => {
    serve([notice("a")]);
    await start(A);
    await open();
    const before = net.route!;
    let late: ((response: Response) => void) | undefined;
    net.route = (url, init) =>
      url.includes("/assistant/notices") && !late ? new Promise((resolve) => (late = resolve)) : before(url, init);
    draft("hello");
    await settle();
    void queryClient.invalidateQueries();
    await settle();
    expect(late).toBeDefined();
    net.me = bob;
    serve([notice("b")]);
    key(composer(), "Enter");
    await settle();
    late!(json({ more: 0, notices: [] }));
    await settle();
    if (!shown()) await open();
    expect(authMe()?.username).toBe("bob");
    expect(ids()).toEqual(["b"]);
  });

  it("[F3] what another tab hides while it asks who is here is kept", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await open();
    await press("Don't tell me again");
    const before = net.route!;
    let free!: () => void;
    const gate = new Promise<void>((resolve) => (free = resolve));
    net.route = (url, init) => (url.endsWith("/auth/me") ? gate.then(() => json(net.me)) : before(url, init));
    serve([notice("b")]);
    await readAgain();
    await otherTab(`${HIDDEN}root`, [at("a", 3), at("b", 3)]);
    free();
    await settle();
    expect(ids()).toEqual([]);
    expect(kept()).toEqual([{ ...at("a", 3), ended: Date.now() }, at("b", 3)]);
  });
});

describe("[F4] the clock goes back after the problem ended", () => {
  it.each([["with storage", false], ["without storage", true]])("the problem that returned shows, and stays: %s", async (_name, full) => {
    serve([notice("a")]);
    await start(A);
    await open();
    const save = vi.spyOn(localStorage, "setItem");
    if (full) save.mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    try {
      await press("Don't tell me again");
      serve([]);
      await readAgain();
      const end = Date.now();
      serve([notice("a")]);
      vi.setSystemTime(end - 60 * 60_000);
      await queryClient.invalidateQueries();
      await settle();
      expect(ids()).toEqual(["a"]);
      vi.setSystemTime(end + 1000);
      window.dispatchEvent(new StorageEvent("storage", { key: `${HIDDEN}root` }));
      await settle();
      expect(ids(), "the clock reached the mark").toEqual(["a"]);
    } finally {
      save.mockRestore();
    }
    // O que ficou em memória passa para o armazenamento, e não para o próximo teste.
    await press("Don't tell me again");
    expect(kept()).toEqual([at("a", 3)]);
  });
});

describe("another tab", () => {
  it("what it hides or brings back changes here at once, and only for the same person", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await open();
    await otherTab(`${HIDDEN}root`, ["a"]);
    expect(ids()).toEqual(["b"]);
    expect(badge()).toBe("1");
    await otherTab(`${HIDDEN}bob`, ["a", "b"]);
    expect(ids(), "another person's list").toEqual(["b"]);
    await otherTab(`${HIDDEN}root`, []);
    expect(ids()).toEqual(["a", "b"]);
    await otherTab(`${HIDDEN}root`, ["b"]);
    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    await settle();
    expect(ids(), "everything cleared").toEqual(["a", "b"]);
  });
});

describe("when it asks the server", () => {
  it("on entering, not on each screen, and on coming back only after five minutes", async () => {
    serve([notice("a")]);
    await start(A);
    await open();
    expect(asked()).toBe(1);
    await go(B);
    await go("/help");
    await comeBack();
    expect(asked()).toBe(1);
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
    await go(A);
    expect(asked(), "another screen is not coming back").toBe(1);
    await comeBack();
    expect(asked()).toBe(2);
  });

  it("when a card ends, and once more after the engine measures again", async () => {
    serve([sameName]);
    await start(A);
    await open();
    const turn = await ask("save");
    turn.push("proposal", commit);
    turn.push("done");
    await settle();
    expect(asked()).toBe(1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    button("Execute", card())!.click();
    for (let at = 0; at < 20; at += 1) {
      await vi.advanceTimersByTimeAsync(1);
      flush();
    }
    expect(card().dataset.status).toBe("done");
    expect(asked()).toBe(2);
    expect(badge()).toBe("1");
    serve([notice("still-there")]);
    await vi.advanceTimersByTimeAsync(31_000);
    flush();
    expect(asked()).toBe(3);
    expect(badge()).toBe("1");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(asked(), "no polling, even with a notice left").toBe(3);
  });

  it("a card that leaves no notice asks only once", async () => {
    serve([sameName]);
    await start(A);
    await open();
    const turn = await ask("save");
    turn.push("proposal", commit);
    turn.push("done");
    await settle();
    serve([]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    button("Execute", card())!.click();
    for (let at = 0; at < 20; at += 1) {
      await vi.advanceTimersByTimeAsync(1);
      flush();
    }
    expect(badge()).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(asked()).toBe(2);
  });

  it("a failure on coming back takes the notices away, without an error", async () => {
    serve([notice("a")]);
    await start(A);
    await open();
    expect(ids()).toEqual(["a"]);
    answer = () => json({ error: "boom" }, 500);
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await comeBack();
    expect(asked()).toBe(2);
    expect(ids()).toEqual([]);
    expect(badge()).toBeNull();
    expect(host.querySelector('[data-testid="stale-notice"]')).toBeNull();
  });

  it.each([
    ["an older engine", () => json({ error: "not found" }, 404)],
    ["a failure", () => json({ error: "boom" }, 500)],
    ["a lost session", () => json({ error: "unauthorized" }, 401)],
    ["no network", () => Promise.reject(new TypeError("offline"))],
    ["notices turned off", () => json({ more: 0, notices: [] })],
    ["another format", () => json([notice("a")])],
  ])("%s leaves the screen as it was", async (_name, response) => {
    answer = response;
    await start(A);
    await open();
    expect(badge()).toBeNull();
    expect(items()).toEqual([]);
    expect(panel()!.querySelector('[data-testid="assistant-notices"]')).toBeNull();
    expect(panel()!.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector('[data-testid="stale-notice"]')).toBeNull();
    expect(asked()).toBe(1);
  });
});

describe("another person", () => {
  it("never sees the late answer to the one before, and nothing is left after signing out", async () => {
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    await start(A);
    expect(asked()).toBe(1);
    const lateForRoot = late;
    serve([notice("of-bob")]);
    net.me = bob;
    applyServerIdentity(bob);
    await settle();
    lateForRoot(json({ more: 0, notices: [failure, notice("of-root")] }));
    await settle();
    expect(badge()).toBe("1");
    await open();
    expect(ids()).toEqual(["of-bob"]);
    net.me = null;
    await signOut();
    await settle();
    expect(badge()).toBeNull();
    expect(host.textContent).not.toContain("have been waiting");
  });
});

it("in the sheet, the notices are inside the dialog", async () => {
  installViewport(360);
  serve([sameName]);
  await start(A);
  await open();
  expect(panel()!.getAttribute("role")).toBe("dialog");
  expect(ids()).toEqual(["same"]);
  clearAssistant();
});
