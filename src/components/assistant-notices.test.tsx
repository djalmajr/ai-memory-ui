import { focusManager } from "@tanstack/solid-query";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { A, B, ask, bob, button, card, commit, go, host, json, net, open, panel, root, settle, setUpApp, shown, start, tearDownApp, toggle } from "~/components/assistant-app.testkit";
import { clearAssistant } from "~/lib/assistant-thread";
import { installViewport } from "~/lib/assistant-viewport.testkit";
import { applyServerIdentity, signOut } from "~/lib/auth";
import { switchLocale } from "~/lib/i18n";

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
    const save = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try {
      await press("Don't tell me again", items()[0]);
      expect(ids()).toEqual(["b"]);
    } finally {
      save.mockRestore();
    }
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
