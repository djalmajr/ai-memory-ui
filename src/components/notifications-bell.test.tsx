import { focusManager } from "@tanstack/solid-query";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { A, B, ask, bob, button, card, commit, composer, draft, go, host, json, key, net, open, panel, root, settle, setUpApp, shown, start, tearDownApp, toggle } from "~/components/assistant-app.testkit";
import { badge, bell, closeBell, ids, inbox, markAll, markRead, markUnread, marks, openBell, openTab, row, said, tab, tabs, unreadIn } from "~/components/notifications.testkit";
import { installViewport } from "~/lib/assistant-viewport.testkit";
import { applyServerIdentity, authMe, signOut } from "~/lib/auth";
import { switchLocale } from "~/lib/i18n";
import { queryClient } from "~/lib/query-client";

// O sino com o roteador, o Shell, o painel do assistente e o cache reais; só a rede é falsa.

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
const press = async (label: string, scope: ParentNode = inbox()!) => {
  button(label, scope)!.click();
  await settle();
};
const comeBack = async () => {
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await settle();
};
/** A aba volta à frente: as horas são conferidas, sem outra leitura. */
const wake = async () => {
  document.dispatchEvent(new Event("visibilitychange"));
  await settle();
};
/** A pessoa volta à aba depois de 5 minutos: outra leitura. */
const readAgain = async () => {
  vi.setSystemTime(Date.now() + 6 * MIN);
  await comeBack();
};
const become = async (me: typeof bob) => {
  net.me = me;
  applyServerIdentity(me);
  await settle();
};
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const HIDDEN = "ai-memory-ui.notices-hidden.";
const kept = (person = "root") => JSON.parse(localStorage.getItem(`${HIDDEN}${person}`) ?? "[]") as Array<Record<string, unknown>>;
const keep = (value: unknown[], person = "root") => localStorage.setItem(`${HIDDEN}${person}`, JSON.stringify(value));
/** Lido em `from`, como estava então. */
const at = (id: string, count: number | null, severity: string | null = "warning", from: number | null = NOON) => ({ count, from, id, severity });
/** Outra aba gravou: o navegador já mudou o armazenamento quando avisa esta. */
const otherTab = async (key: string, hidden: unknown[]) => {
  localStorage.setItem(key, JSON.stringify(hidden));
  window.dispatchEvent(new StorageEvent("storage", { key }));
  await settle();
};
const NOON = new Date(2026, 11, 25, 12, 0, 0).getTime();

beforeEach(() => {
  setUpApp();
  vi.setSystemTime(NOON);
  serve([]);
  net.route = (url) => (url.includes("/assistant/notices") ? answer() : undefined);
});
afterEach(async () => {
  vi.useRealTimers();
  focusManager.setFocused(undefined);
  switchLocale("en");
  await tearDownApp();
});

describe("[E1] the number is on the bell", () => {
  it("counts unread errors and warnings, never suggestions, and only the bell says it", async () => {
    serve([failure, notice("a"), suggestion("s")]);
    await start(A);
    expect(badge()).toBe("2");
    expect(bell()!.getAttribute("aria-label")).toBe("Notifications, 2 notices");
    expect(toggle()!.getAttribute("aria-label")).toBe("Open the assistant");
    expect(toggle()!.textContent, "no number on the assistant").toBe("");
    expect(shown(), "the assistant stays closed").toBe(false);
    expect(inbox(), "and so does the panel").toBeNull();
  });

  it("the end of the bar: screen actions, language and theme, bell, assistant, avatar", async () => {
    await start("/users");
    const bar = host.querySelector("header > :last-child")!;
    const controls = [...bar.querySelectorAll<HTMLElement>("button, a")];
    const place = (selector: string) => controls.indexOf(bar.querySelector<HTMLElement>(selector)!);
    const order = [
      place('[data-testid="language-switcher"]'),
      place('[data-testid="theme-toggle"]'),
      place('[data-testid="notifications-bell"]'),
      controls.indexOf(toggle()!),
      controls.length - 1,
    ];
    expect(order).toEqual([0, 1, 2, 3, 4].map((step) => controls.length - 5 + step));
    expect(controls.at(-1)!.getAttribute("aria-label")).toBe("Root");
  });

  it("says 9+ from ten on, and the name keeps the exact number", async () => {
    serve(Array.from({ length: 9 }, (_, n) => notice(`n${n}`)));
    await start(A);
    expect(badge()).toBe("9");
    serve(Array.from({ length: 12 }, (_, n) => notice(`n${n}`)));
    await become(bob);
    expect(badge()).toBe("9+");
    expect(bell()!.getAttribute("aria-label")).toBe("Notifications, 12 notices");
  });

  it("[E4] the number is the rows that are not suggestions, and the panel says how many the server left out", async () => {
    serve([failure, notice("a"), notice("b"), suggestion("s")], 4);
    await start(A);
    await openBell();
    const counted = [...inbox()!.querySelectorAll<HTMLElement>("[data-severity]")].filter((one) => one.dataset.severity !== "suggestion");
    expect(counted).toHaveLength(3);
    expect(badge()).toBe("3");
    expect(inbox()!.textContent).toContain("The server has 4 more, shown once these are resolved.");
    serve([failure, notice("a")]);
    await readAgain();
    expect(badge()).toBe("2");
    expect(inbox()!.textContent, "nothing was left out").not.toContain("The server has");
  });

  it("does not count what was read, by one, by all, or from the storage", async () => {
    keep([at("c", 3)]);
    serve([failure, notice("a"), notice("b"), notice("c"), suggestion("s")]);
    await start(A);
    expect(badge()).toBe("3");
    await openBell();
    await markRead("a");
    expect(badge()).toBe("2");
    expect(bell()!.getAttribute("aria-label")).toBe("Notifications, 2 notices");
    markAll().click();
    await settle();
    expect(badge()).toBeNull();
    expect(bell()!.getAttribute("aria-label")).toBe("Notifications");
    await markUnread("c");
    expect(badge()).toBe("1");
  });

  it("has no number with only suggestions", async () => {
    serve([suggestion("s")]);
    await start(A);
    expect(badge()).toBeNull();
    expect(bell()!.getAttribute("aria-label")).toBe("Notifications");
  });
});

describe("[E2] the panel of the bell", () => {
  it("opens with its title and line, takes the focus, and Escape gives it back to the bell", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    const named = document.getElementById(inbox()!.getAttribute("aria-labelledby")!);
    expect(inbox()!.getAttribute("role")).toBe("dialog");
    expect(named!.textContent).toBe("Notifications");
    expect(document.getElementById(inbox()!.getAttribute("aria-describedby")!)!.textContent).toBe("What the server found that may need your attention.");
    expect(bell()!.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(inbox());
    key(inbox()!, "Escape");
    await settle();
    await vi.waitFor(() => expect(inbox()).toBeNull());
    expect(document.activeElement).toBe(bell());
  });

  it("the bell itself closes it, and opening marks nothing", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await closeBell();
    expect(document.activeElement).toBe(bell());
    await openBell();
    expect(marks()).toEqual(["a", "b"]);
    expect(badge()).toBe("2");
    expect(kept()).toEqual([]);
  });

  it("loading, then the list", async () => {
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    await start(A);
    await openBell();
    expect(inbox()!.textContent).toContain("Loading…");
    expect(inbox()!.textContent).not.toContain("in order");
    late(json({ more: 0, notices: [notice("a")] }));
    await settle();
    expect(ids()).toEqual(["a"]);
    expect(inbox()!.textContent).not.toContain("Loading…");
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ["a failure", () => json({ error: "boom" }, 500)],
    ["a lost session", () => json({ error: "unauthorized" }, 401)],
    ["no network", () => Promise.reject(new TypeError("offline"))],
  ])("%s says so, never that all is in order, and trying again works", async (_name, response) => {
    answer = response;
    await start(A);
    expect(badge()).toBeNull();
    expect(host.querySelector('[data-testid="stale-notice"]')).toBeNull();
    await openBell();
    expect(inbox()!.querySelector('[role="alert"]')!.textContent).toBe("The notifications could not be loaded.");
    expect(inbox()!.textContent).not.toContain("in order");
    expect(tabs()).toEqual([]);
    expect(markAll().getAttribute("aria-disabled")).toBe("true");
    serve([notice("a")]);
    await press("Try again");
    expect(ids()).toEqual(["a"]);
    expect(inbox()!.querySelector('[role="alert"]')).toBeNull();
    expect(inbox()!.contains(document.activeElement), "the button left with the focus").toBe(true);
  });

  it("shows all of them, the most severe first even out of order, and how many the server left out", async () => {
    serve([suggestion("s"), notice("a"), failure, ...Array.from({ length: 10 }, (_, n) => notice(`n${n}`))], 7);
    await start(A);
    await openBell();
    expect(ids()).toEqual(["disk", "a", ...Array.from({ length: 10 }, (_, n) => `n${n}`), "s"]);
    expect(inbox()!.textContent).toContain("The server has 7 more");
  });

  it("closes when another person signs in", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    await become(bob);
    await vi.waitFor(() => expect(inbox()).toBeNull());
  });

  it("a notice that goes away under the focus leaves it in the panel", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    button("See details", row("a"))!.focus();
    serve([notice("b")]);
    await readAgain();
    expect(ids()).toEqual(["b"]);
    expect(inbox()!.contains(document.activeElement)).toBe(true);
  });
});

describe("[E3] what each one says and does", () => {
  it("the severity, the sentence, where and since when; the buttons say which notice they are of", async () => {
    serve([failure, notice("a"), notice("m", { kind: "model_provider", params: { model: "gpt", task: "chat" } })]);
    await start(A);
    await openBell();
    expect(row("disk").textContent).toContain("Error: The server's disk is almost full: 1.0 GB left of 100.0 GB.");
    expect(row("a").textContent).toContain("Warning: 3 messages have been waiting for more than 7 days.");
    expect(row("a").querySelector("bdi")!.textContent).toBe("default/alpha");
    expect(row("a").querySelector("time")!.dateTime).toBe("2026-12-10T10:00:00.000Z");
    expect(row("m").textContent).toContain("default/alpha · Task: chat");
    for (const label of ["See details", "Mark as read"]) {
      const described = document.getElementById(button(label, row("a"))!.getAttribute("aria-describedby")!);
      expect(described!.textContent).toMatch(/^Unread\. Warning: 3 messages.*default\/alpha/);
    }
  });

  it("[hostile] writes a name with markup as text", async () => {
    const project = "<img src=x onerror=alert(1)>\u202eabc";
    serve([notice("a", { project })]);
    await start(A);
    await openBell();
    expect(inbox()!.querySelector("img")).toBeNull();
    expect(row("a").querySelector("bdi")!.textContent).toBe(`default/${project}`);
  });

  it("follows the language", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    switchLocale("pt-BR");
    await settle();
    expect(row("a").textContent).toContain("3 mensagens esperam há mais de 7 dias.");
    expect(button("Ver detalhes", row("a"))).toBeDefined();
    expect(button("Marcar como lido", row("a"))).toBeDefined();
    switchLocale("es");
    await settle();
    expect(row("a").textContent).toContain("3 mensajes esperan desde hace más de 7 días.");
    expect(button("Ver detalles", row("a"))).toBeDefined();
  });

  it("Resolve closes the panel, opens the assistant and sends names and mentions, never ids; the card waits", async () => {
    net.status = { available: true, mentions: true, reason: "ok" };
    serve([sameName]);
    await start(B);
    const admin = () => net.calls.filter(({ url }) => url.includes("/admin/")).length;
    const before = admin();
    await openBell();
    expect(button("See details", row("same"))).toBeUndefined();
    await press("Resolve");
    await vi.waitFor(() => expect(inbox()).toBeNull());
    expect(shown()).toBe(true);
    expect(panel()!.contains(document.activeElement), "the focus goes with the question").toBe(true);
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
    expect(net.turns, "asked once").toHaveLength(1);
  });

  it("See details asks to explain, in the project of the notice, and only the one clicked", async () => {
    serve([notice("a"), notice("b", { count: 8, project: "gamma" })]);
    await start(B);
    await openBell();
    await press("See details", row("b"));
    expect(net.turns).toHaveLength(1);
    const { messages, scope } = net.turns[0].body as { messages: Array<{ text: string }>; scope: unknown };
    expect(messages[0].text).toBe(
      "In the project gamma of the workspace default: 8 messages have been waiting for more than 7 days. Explain what this means and what I can do.",
    );
    expect(messages[0]).not.toHaveProperty("mentions");
    expect(scope).toEqual({ project: "gamma", workspace: "default" });
  });

  it("with the assistant already open, it goes into the same conversation and the draft stays", async () => {
    serve([notice("a")]);
    await start(A);
    await open();
    const turn = await ask("hello");
    turn.push("answer", { citations: [], text: "hi" });
    turn.push("done");
    await settle();
    draft("half a question");
    await openBell();
    await press("See details");
    expect(net.turns).toHaveLength(2);
    expect((net.turns[1].body as { messages: unknown[] }).messages).toHaveLength(3);
    expect(composer().value).toBe("half a question");
  });

  it("a double click asks once, and while it answers the button stays, disabled", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    const details = button("See details", row("a"))!;
    details.click();
    details.click();
    await settle();
    expect(net.turns).toHaveLength(1);
    await vi.waitFor(() => expect(inbox()).toBeNull());
    await openBell();
    const again = button("See details", row("a"))!;
    expect(again.getAttribute("aria-disabled")).toBe("true");
    again.click();
    await settle();
    expect(net.turns).toHaveLength(1);
    expect(inbox(), "and the panel stays").not.toBeNull();
    net.turns[0].push("answer", { citations: [], text: "hi" });
    net.turns[0].push("done");
    await settle();
    expect(again.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("while the person dictates, the button stays, disabled, and works again after", async () => {
    net.status = { available: true, reason: "ok", transcription: { available: true, max_bytes: 1_000, max_seconds: 120 } };
    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported = () => true;
      mimeType = "audio/webm";
      state = "inactive";
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; }
      addEventListener() {}
    });
    const track = { addEventListener() {}, readyState: "live", removeEventListener() {}, stop() {} };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }) },
    });
    serve([notice("a")]);
    await start(A);
    await open();
    await press("Dictate", panel()!);
    expect(panel()!.querySelector<HTMLElement>('[data-testid="assistant-dictation"]')?.dataset.state).toBe("recording");
    await openBell();
    const details = button("See details", row("a"))!;
    expect(details.getAttribute("aria-disabled")).toBe("true");
    details.click();
    await settle();
    expect(net.turns).toHaveLength(0);
    key(composer(), "Escape");
    await settle();
    expect(details.getAttribute("aria-disabled")).not.toBe("true");
    await press("See details", row("a"));
    expect(net.turns).toHaveLength(1);
  });

  it("a question that could not leave is not sent later: closing the assistant drops it", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    net.status = { available: false, reason: "not_configured" };
    void queryClient.invalidateQueries({ queryKey: ["assistant", "status"] });
    button("See details", row("a"))!.click();
    await settle();
    const sent = net.turns.length;
    if (shown()) await press("Close", panel()!);
    net.status = { available: true, reason: "ok" };
    void queryClient.invalidateQueries({ queryKey: ["assistant", "status"] });
    await settle();
    await open();
    expect(net.turns).toHaveLength(sent);
  });
});

describe("mark as read", () => {
  it("stays in its place, says it, keeps the focus, and goes back to unread by the same button", async () => {
    serve([notice("a"), notice("b"), notice("c")]);
    await start(A);
    await openBell();
    const mark = button("Mark as read", row("b"))!;
    mark.focus();
    mark.click();
    await settle();
    expect(marks()).toEqual(["a", "(b)", "c"]);
    expect(document.activeElement).toBe(mark);
    expect(mark.textContent).toBe("Mark as unread");
    expect(said()).toBe("Marked as read. 3 messages have been waiting for more than 7 days. default/alpha");
    expect(document.getElementById(mark.getAttribute("aria-describedby")!)!.textContent).toMatch(/^Read\. Warning: 3 messages/);
    expect(row("b").querySelector("[data-notice-dot]")).toBeNull();
    expect(row("a").querySelector("[data-notice-dot]")!.closest("[aria-hidden=true]")).not.toBeNull();
    expect(kept()).toEqual([at("b", 3)]);
    mark.click();
    await settle();
    expect(marks()).toEqual(["a", "b", "c"]);
    expect(document.activeElement).toBe(mark);
    expect(mark.textContent).toBe("Mark as read");
    expect(said()).toBe("Marked as unread. 3 messages have been waiting for more than 7 days. default/alpha");
    expect(document.getElementById(mark.getAttribute("aria-describedby")!)!.textContent).toMatch(/^Unread\. /);
    expect(row("b").querySelector("[data-notice-dot]")).not.toBeNull();
    expect(kept()).toEqual([]);
    expect(asked(), "without asking the server").toBe(1);
  });

  it("two announcements in a row are both said, even with the same words", async () => {
    const [here, there] = [notice("a"), notice("b", { project: "beta" })];
    const twins = ["c", "d"].map((id) => notice(id, { project: null, workspace: null }));
    serve([here, there, ...twins]);
    await start(A);
    await openBell();
    const region = inbox()!.querySelector('[role="status"].sr-only')!;
    const spoken: string[] = [];
    const listener = new MutationObserver((records) => {
      for (const { addedNodes } of records) for (const node of addedNodes) spoken.push(node.textContent!);
    });
    listener.observe(region, { childList: true, subtree: true });
    const heard = () => spoken.splice(0);
    const text = "3 messages have been waiting for more than 7 days.";
    await markRead("a");
    await markRead("b");
    expect(heard()).toEqual([`Marked as read. ${text} default/alpha`, `Marked as read. ${text} default/beta`]);
    await markRead("c");
    await markRead("d");
    expect(heard()).toEqual([`Marked as read. ${text}`, `Marked as read. ${text}`]);
    await markUnread("c");
    await markUnread("d");
    expect(heard()).toEqual([`Marked as unread. ${text}`, `Marked as unread. ${text}`]);
    markAll().click();
    await settle();
    // Dois avisos novos: o mesmo número outra vez.
    serve([here, there, ...twins, notice("e"), notice("f")]);
    await readAgain();
    markAll().click();
    await settle();
    expect(heard()).toEqual(["2 notices marked as read.", "2 notices marked as read."]);
    listener.disconnect();
    expect(region.children, "only the last one stays").toHaveLength(1);
  });

  it("the second click of a double does not undo it; two separate clicks do", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    const click = async (detail: number) => {
      row("a").querySelector("[data-notice-mark]")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail }));
      await settle();
    };
    for (const detail of [1, 2, 3]) {
      await click(detail);
      expect(marks(), `click ${detail}`).toEqual(["(a)"]);
    }
    await click(1);
    expect(marks()).toEqual(["a"]);
    await click(0);
    expect(marks(), "the keyboard").toEqual(["(a)"]);
  });

  it("the unread ones come first at the next opening, each group in the order of the server", async () => {
    serve([failure, notice("a"), notice("b"), suggestion("s")]);
    await start(A);
    await openBell();
    await markRead("disk");
    await markRead("a");
    expect(marks()).toEqual(["(disk)", "(a)", "b", "s"]);
    await readAgain();
    expect(marks(), "another reading does not move them").toEqual(["(disk)", "(a)", "b", "s"]);
    await closeBell();
    await openBell();
    expect(marks()).toEqual(["b", "s", "(disk)", "(a)"]);
    await markUnread("disk");
    expect(marks()).toEqual(["b", "s", "disk", "(a)"]);
    await closeBell();
    await openBell();
    expect(marks()).toEqual(["disk", "b", "s", "(a)"]);
  });

  it("the order is made when the list arrives, if the bell was opened before it", async () => {
    keep([at("a", 3)]);
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    await start(A);
    await openBell();
    late(json({ more: 0, notices: [notice("a"), notice("b")] }));
    await settle();
    expect(marks()).toEqual(["b", "(a)"]);
  });

  it.each([["Resolve", sameName], ["See details", notice("a")]] as const)("%s marks it as read", async (label, one) => {
    serve([one, notice("z")]);
    await start(A);
    await openBell();
    await press(label, row(one.id));
    await vi.waitFor(() => expect(inbox()).toBeNull());
    expect(badge()).toBe("1");
    expect(kept()).toEqual([at(one.id, one.count)]);
  });

  it("the second click of a double on Resolve, at the same point, does not reach the page", async () => {
    serve([sameName]);
    await start(A);
    await openBell();
    const click = (target: Element, detail: number, x: number, type = "click") => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 200, detail });
      target.dispatchEvent(event);
      return event;
    };
    click(button("Resolve", row("same"))!, 1, 100);
    await settle();
    expect(click(document.body, 0, 103, "pointerdown").defaultPrevented).toBe(true);
    expect(click(document.body, 2, 103).defaultPrevented).toBe(true);
    expect(click(document.body, 0, 103).defaultPrevented, "the keyboard is not a double click").toBe(false);
    expect(click(document.body, 1, 180).defaultPrevented, "another point answers at once").toBe(false);
  });
});

describe("mark all as read", () => {
  it("is always there, off without unread ones, and keeps the focus", async () => {
    serve([failure, notice("a"), suggestion("s")]);
    await start(A);
    await openBell();
    expect(markAll().textContent).toBe("Mark all as read");
    expect(markAll().getAttribute("aria-disabled")).not.toBe("true");
    markAll().focus();
    markAll().click();
    await settle();
    expect(marks()).toEqual(["(disk)", "(a)", "(s)"]);
    expect(said()).toBe("3 notices marked as read.");
    expect(document.activeElement).toBe(markAll());
    expect(markAll().getAttribute("aria-disabled")).toBe("true");
    const written = kept();
    markAll().click();
    await settle();
    expect(said(), "off, it does nothing").toBe("3 notices marked as read.");
    expect(kept()).toEqual(written);
    await markUnread("a");
    expect(markAll().getAttribute("aria-disabled")).not.toBe("true");
    markAll().click();
    await settle();
    expect(said(), "a single one is named").toBe("Marked as read. 3 messages have been waiting for more than 7 days. default/alpha");
  });

  it("is only for the open tab", async () => {
    serve([failure, notice("a"), suggestion("s"), suggestion("s2")]);
    await start(A);
    await openBell();
    await openTab("Suggestions");
    markAll().click();
    await settle();
    expect(marks()).toEqual(["(s)", "(s2)"]);
    expect(kept().map(({ id }) => id)).toEqual(["s", "s2"]);
    expect(badge()).toBe("2");
    await openTab("Problems");
    expect(marks()).toEqual(["disk", "a"]);
    markAll().click();
    await settle();
    expect(marks()).toEqual(["(disk)", "(a)"]);
  });

  it("[concurrency] keeps what another tab marked, even before this one is told", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    keep([at("elsewhere", 1)]);
    await markRead("a");
    expect(kept().map(({ id }) => id)).toEqual(["elsewhere", "a"]);
  });
});

describe("the tabs", () => {
  it("All, Problems and Suggestions, with the unread of the last two", async () => {
    serve([failure, notice("a"), suggestion("s")]);
    await start(A);
    await openBell();
    expect(tabs().map((one) => one.textContent)).toEqual(["All", "Problems2, 2 unread", "Suggestions1, 1 unread"]);
    expect(tab("All").getAttribute("aria-selected")).toBe("true");
    expect(ids()).toEqual(["disk", "a", "s"]);
    await openTab("Problems");
    expect(ids()).toEqual(["disk", "a"]);
    await markRead("a");
    expect(unreadIn("Problems")).toBe("1");
    expect(ids(), "it stays in the tab").toEqual(["disk", "a"]);
    await markRead("disk");
    expect(unreadIn("Problems"), "no zero").toBeNull();
    expect(tab("Problems").textContent).toBe("Problems");
    await openTab("Suggestions");
    expect(ids()).toEqual(["s"]);
    expect(unreadIn("Suggestions")).toBe("1");
    await openTab("All");
    expect(marks()).toEqual(["(disk)", "(a)", "s"]);
  });

  it("opens in All every time", async () => {
    serve([notice("a"), suggestion("s")]);
    await start(A);
    await openBell();
    await openTab("Suggestions");
    await closeBell();
    await openBell();
    expect(tab("All").getAttribute("aria-selected")).toBe("true");
    expect(ids()).toEqual(["a", "s"]);
  });

  it("work with the arrows, and the panel is named by its tab", async () => {
    serve([notice("a"), suggestion("s")]);
    await start(A);
    await openBell();
    tab("All").focus();
    for (const [press, name] of [["ArrowRight", "Problems"], ["ArrowRight", "Suggestions"], ["ArrowRight", "All"], ["End", "Suggestions"], ["Home", "All"], ["ArrowLeft", "Suggestions"]]) {
      key(document.activeElement!, press);
      await settle();
      expect(document.activeElement, press).toBe(tab(name));
      expect(tab(name).getAttribute("aria-selected")).toBe("true");
    }
    expect(ids()).toEqual(["s"]);
    const shownPanel = row("s").closest('[role="tabpanel"]')!;
    expect(shownPanel.getAttribute("aria-labelledby")).toBe(tab("Suggestions").id);
    expect(tab("Suggestions").getAttribute("aria-controls")).toBe(shownPanel.id);
  });

  it("an empty one says so, and what the server left out is still told", async () => {
    serve([notice("a")], 4);
    await start(A);
    await openBell();
    await openTab("Suggestions");
    expect(ids()).toEqual([]);
    expect(inbox()!.textContent).toContain("No suggestions in this list.");
    expect(inbox()!.textContent).toContain("The server has 4 more");
    expect(inbox()!.textContent).not.toContain("in order");
    expect(markAll().getAttribute("aria-disabled")).toBe("true");
    serve([suggestion("s")]);
    await readAgain();
    expect(ids()).toEqual(["s"]);
    await openTab("Problems");
    expect(inbox()!.textContent).toContain("No problems in this list.");
  });

  it("the open one becomes empty, then everything ends: the focus stays in the panel", async () => {
    serve([notice("a"), suggestion("s")]);
    await start(A);
    await openBell();
    await openTab("Suggestions");
    button("Mark as read", row("s"))!.focus();
    serve([notice("a")]);
    await readAgain();
    expect(tab("Suggestions").getAttribute("aria-selected")).toBe("true");
    expect(inbox()!.textContent).toContain("No suggestions in this list.");
    expect(inbox()!.contains(document.activeElement)).toBe(true);
    tab("Suggestions").focus();
    serve([]);
    await readAgain();
    expect(tabs()).toEqual([]);
    expect(inbox()!.textContent).toContain("Everything is in order");
    expect(inbox()!.textContent).not.toContain("in this list");
    expect(inbox()!.contains(document.activeElement)).toBe(true);
  });

  it("a suggestion that becomes a problem changes tab, unread", async () => {
    keep([at("a", 3, "suggestion")]);
    serve([suggestion("a"), notice("b")]);
    await start(A);
    await openBell();
    await openTab("Suggestions");
    expect(marks()).toEqual(["(a)"]);
    button("Mark as unread", row("a"))!.focus();
    serve([notice("a"), notice("b")]);
    await readAgain();
    expect(ids()).toEqual([]);
    expect(inbox()!.contains(document.activeElement)).toBe(true);
    expect(badge()).toBe("2");
    await openTab("Problems");
    expect([...marks()].sort()).toEqual(["a", "b"]);
  });

  it("without notices there are none, and all is in order", async () => {
    await start(A);
    await openBell();
    expect(tabs()).toEqual([]);
    expect(inbox()!.textContent).toContain("Everything is in order");
    expect(markAll().getAttribute("aria-disabled")).toBe("true");
  });

  it("with only what the server left out, it does not say all is in order", async () => {
    serve([], 4);
    await start(A);
    await openBell();
    expect(inbox()!.textContent).toContain("The server has 4 more");
    expect(inbox()!.textContent).not.toContain("Everything is in order");
  });

  it("a list that fails and comes back keeps the tab and what was read", async () => {
    serve([notice("a"), suggestion("s")]);
    await start(A);
    await openBell();
    await openTab("Suggestions");
    await markRead("s");
    answer = () => json({ error: "boom" }, 500);
    await readAgain();
    expect(tabs()).toEqual([]);
    expect(inbox()!.querySelector('[role="alert"]')).not.toBeNull();
    serve([notice("a"), suggestion("s")]);
    await press("Try again");
    expect(tab("Suggestions").getAttribute("aria-selected")).toBe("true");
    expect(marks()).toEqual(["(s)"]);
  });

  it.each([["pt-BR", ["Todas", "Problemas", "Sugestões"], "Marcar todos como lidos"], ["es", ["Todas", "Problemas", "Sugerencias"], "Marcar todos como leídos"]] as const)("follow the language: %s", async (locale, names, all) => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    switchLocale(locale);
    await settle();
    names.forEach((name) => expect(tab(name)).toBeDefined());
    expect(markAll().textContent).toBe(all);
  });
});

describe("[E4] a serious error is unread again after one day", () => {
  it("with the screen open, by itself, and a warning is not", async () => {
    vi.useFakeTimers({ now: NOON, toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    serve([failure, notice("a"), suggestion("s")]);
    await start(A);
    await openBell();
    markAll().click();
    await settle();
    expect(badge()).toBeNull();
    await vi.advanceTimersByTimeAsync(DAY - 10_000);
    flush();
    expect(marks()).toEqual(["(disk)", "(a)", "(s)"]);
    await vi.advanceTimersByTimeAsync(11_000);
    flush();
    expect(marks()).toEqual(["disk", "(a)", "(s)"]);
    expect(badge()).toBe("1");
    expect(asked(), "without asking the server").toBe(1);
  });

  it.each<[string, () => Promise<void>]>([
    ["the tab comes back to the front", wake],
    ["the window gets the focus", async () => {
      window.dispatchEvent(new Event("focus"));
      await settle();
    }],
    ["the bell is opened", openBell],
  ])("after the computer slept, when %s", async (_name, act) => {
    keep([at("disk", 1, "error")]);
    serve([failure]);
    await start(A);
    vi.setSystemTime(NOON + DAY - 1000);
    await wake();
    expect(badge(), "one second before").toBeNull();
    vi.setSystemTime(NOON + DAY);
    await settle();
    expect(badge(), "nothing told the screen").toBeNull();
    await act();
    expect(badge()).toBe("1");
    expect(asked()).toBe(1);
    if (!inbox()) await openBell();
    expect(marks()).toEqual(["disk"]);
    await markRead("disk");
    expect(kept(), "and it can be read for another day").toEqual([at("disk", 1, "error", NOON + DAY)]);
    expect(badge()).toBeNull();
  });

  it("the other readings do not push the time", async () => {
    keep([at("disk", 1, "error")]);
    serve([failure]);
    await start(A);
    await readAgain();
    expect(kept()).toEqual([at("disk", 1, "error")]);
    vi.setSystemTime(NOON + DAY);
    await comeBack();
    expect(badge()).toBe("1");
    expect(kept(), "and it leaves the storage").toEqual([]);
  });

  it.each([["ten minutes", 10 * MIN], ["three days", 3 * DAY]])("read with the clock ahead by %s: once it is right, it is unread", async (_name, ahead) => {
    vi.setSystemTime(NOON + ahead);
    serve([failure, notice("a")]);
    await start(A);
    await openBell();
    markAll().click();
    await settle();
    vi.setSystemTime(NOON);
    await wake();
    expect(marks()).toEqual(["disk", "(a)"]);
    // Quando a hora da marca chega, ela já saiu.
    vi.setSystemTime(NOON + ahead + MIN);
    await wake();
    expect(marks()).toEqual(["disk", "(a)"]);
  });

  it("the day ends on time when the clock goes back in the middle of it", async () => {
    vi.useFakeTimers({ now: NOON, toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    serve([failure]);
    await start(A);
    await openBell();
    await markRead("disk");
    await vi.advanceTimersByTimeAsync(20 * HOUR);
    vi.setSystemTime(NOON + 15 * HOUR);
    await vi.advanceTimersByTimeAsync(4 * HOUR - MIN);
    flush();
    expect(badge()).toBeNull();
    await vi.advanceTimersByTimeAsync(2 * MIN);
    flush();
    expect(badge()).toBe("1");
  });

  it("a warning read years ago is still read", async () => {
    keep([at("a", 3, "warning", NOON - 700 * DAY)]);
    serve([notice("a")]);
    await start(A);
    await openBell();
    expect(marks()).toEqual(["(a)"]);
  });

  it("without the time of the reading, an error is unread, and the next one still answers", async () => {
    serve([failure, notice("a")]);
    await start(A);
    await openBell();
    await otherTab(`${HIDDEN}root`, ["disk", "a"]);
    expect(marks()).toEqual(["disk", "(a)"]);
  });
});

describe("[data] what the versions before kept becomes read", () => {
  it.each<[string, unknown]>([
    ["the first format", "a"],
    ["only the count", { count: 3, id: "a" }],
    ["count and severity", { count: 3, id: "a", severity: "warning" }],
    ["snoozed, before the time of the choice was kept", { count: 3, id: "a", severity: "warning", until: NOON + 2 * DAY }],
    ["snoozed", { ...at("a", 3, "warning", NOON - DAY), until: NOON + 2 * DAY }],
  ])("%s", async (_name, stored) => {
    keep([stored]);
    serve([notice("a"), notice("b")]);
    await start(A);
    expect(kept(), "at the same address").toEqual([at("a", 3)]);
    await openBell();
    expect(marks()).toEqual(["b", "(a)"]);
    expect(badge()).toBe("1");
    vi.setSystemTime(NOON + 3 * DAY);
    await comeBack();
    expect(marks(), "the old time to come back is gone").toEqual(["b", "(a)"]);
  });

  it.each<[string, unknown]>([
    ["the first format", "disk"],
    ["count and severity", { count: 1, id: "disk", severity: "error" }],
    ["snoozed", { ...at("disk", 1, "error", NOON - HOUR), until: NOON + 20 * HOUR }],
  ])("a serious error for one day: %s", async (_name, stored) => {
    keep([stored]);
    serve([failure]);
    await start(A);
    expect(badge()).toBeNull();
    expect(kept()).toEqual([at("disk", 1, "error")]);
    vi.setSystemTime(NOON + DAY);
    await wake();
    expect(badge()).toBe("1");
  });

  it("snoozed until a time that passed is unread", async () => {
    keep([{ ...at("a", 3, "warning", NOON - DAY), until: NOON - 1 }]);
    serve([notice("a")]);
    await start(A);
    expect(badge()).toBe("1");
  });

  it("one the list did not bring gets the time too, when the list is not complete", async () => {
    keep(["a"]);
    serve([notice("b")], 3);
    await start(A);
    expect(kept()).toEqual([at("a", null, null)]);
  });
});

describe("[data] the storage", () => {
  it("keeps the 500 newest", async () => {
    keep(Array.from({ length: 700 }, (_, n) => `old-${n}`));
    // Lista incompleta: numa completa, a leitura diria que os que não vieram acabaram.
    serve([notice("a")], 1);
    await start(A);
    await openBell();
    await markRead("a");
    expect(kept()).toHaveLength(500);
    expect([kept()[0], kept().at(-2), kept().at(-1)]).toEqual([at("old-201", null, null), at("old-699", null, null), at("a", 3)]);
  });

  it.each([
    ["{", ["a", "b"]],
    ["null", ["a", "b"]],
    ["5", ["a", "b"]],
    ['"a"', ["a", "b"]],
    ['{"a":1}', ["a", "b"]],
    ['[1,{},null,"a"]', ["b", "(a)"]],
    ['[{"id":7,"count":3},{"count":3}]', ["a", "b"]],
    ['[{"id":"a","count":3,"severity":"fatal"}]', ["b", "(a)"]],
    ['[{"id":"a","count":3,"severity":["error"]}]', ["b", "(a)"]],
    ['[{"id":7,"count":3},{"count":3},{"id":"a","count":"many"}]', ["b", "(a)"]],
    ['[{"id":"a","count":3,"until":"tomorrow"}]', ["a", "b"]],
    ['[{"id":"a","count":3,"until":[1]}]', ["a", "b"]],
    ['[{"id":"a","count":3,"severity":"warning","from":"today"}]', ["a", "b"]],
    ['[{"id":"a","count":3,"severity":"warning","from":-1}]', ["a", "b"]],
  ])("a stored value that is not the list does not break it: %s", async (raw, left) => {
    localStorage.setItem(`${HIDDEN}root`, raw);
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    expect(marks()).toEqual(left);
    await markRead("b");
    expect(kept()).toContainEqual(at("b", 3));
  });

  it.each<[string, number]>([["years ahead", NOON + 3650 * DAY], ["one second ahead", NOON + 1000], ["long ago", 0]])("a stored time that is not today's does not silence an error: %s", async (_name, from) => {
    keep([at("disk", 1, "error", from)]);
    serve([failure]);
    await start(A);
    expect(badge()).toBe("1");
    expect(kept()).toEqual([]);
  });

  it.each<[string, unknown]>([["in the future", NOON + 365 * DAY], ["text", "yesterday"], ["negative", -1], ["a list", [1]]])("a stored end that is not one does not silence the notice: %s", async (_name, when) => {
    keep([{ ...at("a", 3), ended: when }]);
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    expect(marks()).toEqual(["a", "b"]);
    await markRead("b");
    expect(kept()).toEqual([at("b", 3)]);
  });

  it("that cannot be written: read until the page is reloaded, and unread again by the button", async () => {
    keep(["a"]);
    serve([notice("a"), notice("b")]);
    const save = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try {
      await start(A);
      await openBell();
      await markRead("b");
      expect(marks()).toEqual(["(b)", "(a)"]);
      expect(badge()).toBeNull();
      expect(localStorage.getItem(`${HIDDEN}root`)).toBeNull();
    } finally {
      save.mockRestore();
    }
    await markUnread("a");
    await markUnread("b");
    expect(kept()).toEqual([]);
  });
});

describe("[E6] the assistant without the list", () => {
  it.each([["column", 1440, "complementary"], ["sheet", 360, "dialog"]])("has no notice, with and without a conversation: %s", async (_name, width, role) => {
    installViewport(width);
    serve([failure, notice("a")]);
    await start(A);
    await open();
    const clean = () => {
      expect(panel()!.querySelector("[data-notice-id]")).toBeNull();
      expect(panel()!.textContent).not.toContain("have been waiting");
      expect(panel()!.textContent).not.toMatch(/\d+ (hidden )?notices?/);
    };
    clean();
    const turn = await ask("hello");
    turn.push("answer", { citations: [], text: "hi" });
    turn.push("done");
    await settle();
    clean();
    expect(panel()!.getAttribute("role")).toBe(role);
  });
});

describe("[E7] without the assistant, and with an older engine", () => {
  it("assistant unavailable: the bell works, and nothing offers to ask", async () => {
    net.status = { available: false, reason: "not_configured" };
    serve([sameName, notice("a")]);
    await start(A);
    expect(badge()).toBe("2");
    await openBell();
    expect(ids()).toEqual(["same", "a"]);
    expect(button("Resolve", inbox()!)).toBeUndefined();
    expect(button("See details", inbox()!)).toBeUndefined();
    await markRead("a");
    expect(marks()).toEqual(["same", "(a)"]);
  });

  it("an engine without the route has no bell, and the assistant stays", async () => {
    answer = () => json({ error: "not found" }, 404);
    await start(A);
    expect(asked()).toBe(1);
    expect(bell()).toBeNull();
    expect(toggle()).not.toBeNull();
    await readAgain();
    expect(bell(), "nor while it asks again").toBeNull();
  });

  it.each([
    ["notices turned off", () => json({ more: 0, notices: [] })],
    ["another format", () => json([notice("a")])],
  ])("%s: the bell is there, without a number", async (_name, response) => {
    answer = response;
    await start(A);
    expect(bell()).not.toBeNull();
    expect(badge()).toBeNull();
  });
});

describe("a read notice that gets worse, ends or comes back is unread", () => {
  /** A pessoa volta à aba, e o servidor manda isto. */
  const now = async (...notices: unknown[]) => {
    serve(notices);
    await readAgain();
  };

  it("when the count passes the one of the reading", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    await markRead("a");
    await now(notice("a"));
    expect(marks(), "the same count").toEqual(["(a)"]);
    await now(notice("a", { count: 4 }));
    expect(marks()).toEqual(["a"]);
    expect(badge()).toBe("1");
    await markRead("a");
    expect(kept()).toEqual([at("a", 4, "warning", Date.now())]);
    await now(notice("a", { count: 4 }));
    expect(marks()).toEqual(["(a)"]);
  });

  it("a count that goes down and up stays read, up to the highest one that was read", async () => {
    serve([notice("a", { count: 5 })]);
    await start(A);
    await openBell();
    await markRead("a");
    for (const count of [4, 5, 1, 5]) {
      await now(notice("a", { count }));
      expect(marks(), `${count}`).toEqual(["(a)"]);
    }
    expect(kept()).toEqual([at("a", 5)]);
    await now(notice("a", { count: 6 }));
    expect(marks()).toEqual(["a"]);
    await now();
    await now(notice("a", { count: 2 }));
    expect(marks(), "it ended and came back").toEqual(["a"]);
    await markRead("a");
    await now(notice("a", { count: 3 }));
    expect(marks(), "the count of before it ended is not kept").toEqual(["a"]);
  });

  it("read again with a lower count, for being more severe, keeps the highest one", async () => {
    keep([at("a", 5)]);
    serve([notice("a", { count: 4, severity: "error" })]);
    await start(A);
    await openBell();
    expect(marks()).toEqual(["a"]);
    await markRead("a");
    await now(notice("a", { count: 5, severity: "error" }));
    expect(marks()).toEqual(["(a)"]);
  });

  it("the old formats get the count and the severity of the next reading", async () => {
    keep(["a", { count: 9, id: "b" }]);
    serve([notice("a", { count: 7 }), notice("b", { count: 9 })]);
    await start(A);
    await openBell();
    expect(marks()).toEqual(["(a)", "(b)"]);
    expect(kept()).toEqual([at("a", 7), at("b", 9)]);
    await now(notice("a", { count: 8 }), notice("b", { count: 9 }));
    expect(marks()).toEqual(["a", "(b)"]);
  });

  it("when it gets more severe, with the same count; less severe, it stays read, and the next rise shows", async () => {
    keep([at("a", 3, "suggestion"), at("b", 3), at("c", 3, "error")]);
    serve([suggestion("a"), notice("b"), notice("c")]);
    await start(A);
    await openBell();
    expect(marks()).toEqual(["(b)", "(c)", "(a)"]);
    expect(kept()).toContainEqual(at("c", 3));
    await now(notice("a", { kind: "waiting_handoffs" }), notice("b", { severity: "error" }), notice("c", { severity: "error" }));
    expect(marks()).toEqual(["b", "c", "a"]);
  });

  it("full disk: read while it lasts; freed and full again, it is unread", async () => {
    serve([failure]);
    await start(A);
    await openBell();
    await markRead("disk");
    await now(failure);
    expect(marks(), "the same occurrence").toEqual(["(disk)"]);
    await now();
    expect(kept()).toEqual([{ ...at("disk", 1, "error"), ended: Date.now() }]);
    await now(failure);
    expect(marks()).toEqual(["disk"]);
    expect(badge()).toBe("1");
  });

  it("gone and back with the panel open, it comes first", async () => {
    keep([at("a", 3)]);
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    expect(marks()).toEqual(["b", "(a)"]);
    await now(notice("b"));
    await now(notice("a"), notice("b"));
    expect(marks()).toEqual(["a", "b"]);
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ["some were left out", () => json({ more: 1, notices: [] })],
    ["a source failed", () => json({ more: 0, notices: [notice("s", { kind: "source_unavailable" })] })],
    ["an item is out of the contract", () => json({ more: 0, notices: [{ id: "disk" }] })],
    ["the reading failed", () => json({ error: "boom" }, 500)],
    ["the route is missing", () => json({ error: "not found" }, 404)],
    ["the network fell in the middle", () => new Response('{"more":0,"notices":[', { status: 200 })],
    ["there is no network", () => Promise.reject(new TypeError("offline"))],
  ])("stays read when the list does not tell that it ended: %s", async (_name, response) => {
    keep([at("disk", 1, "error")]);
    answer = response;
    await start(A);
    expect(asked()).toBe(1);
    expect(kept()).toEqual([at("disk", 1, "error")]);
    serve([failure]);
    await readAgain();
    await openBell();
    expect(marks()).toEqual(["(disk)"]);
  });

  it("a mark made while a reading is on its way is kept, and compared with the answer", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    await readAgain();
    await markRead("a");
    await markRead("b");
    const mine = kept();
    late(json({ more: 0, notices: [notice("a"), notice("b", { count: 5 })] }));
    await settle();
    expect(marks()).toEqual(["(a)", "b"]);
    expect(kept()).toEqual(mine);
  });
});

describe("another tab of the browser", () => {
  const ended = (id: string, when: number) => ({ ...at(id, 3), ended: when });

  it("what it marks or unmarks changes here at once, and only for the same person", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await otherTab(`${HIDDEN}root`, [at("a", 3)]);
    expect(marks(), "in its place").toEqual(["(a)", "b"]);
    expect(badge()).toBe("1");
    await otherTab(`${HIDDEN}bob`, [at("a", 3), at("b", 3)]);
    expect(marks(), "another person's list").toEqual(["(a)", "b"]);
    await otherTab(`${HIDDEN}root`, []);
    expect(marks()).toEqual(["a", "b"]);
    await otherTab(`${HIDDEN}root`, [at("b", 3)]);
    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    await settle();
    expect(marks(), "everything cleared").toEqual(["a", "b"]);
  });

  it("an answer asked for before it changed the list does not undo that", async () => {
    keep([at("old", 3), at("b", 9)]);
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    await start(A);
    await otherTab(`${HIDDEN}root`, [at("old", 3), at("b", 5), at("new", 2)]);
    late(json({ more: 0, notices: [notice("b", { count: 4 })] }));
    await settle();
    expect(kept(), "only what was there and did not change is settled").toEqual([{ ...at("old", 3), ended: Date.now() }, at("b", 5), at("new", 2)]);
  });

  it("two tabs do not answer each other: a change elsewhere is read, never written again", async () => {
    keep([at("a", 3), at("b", 3)]);
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    const calls = asked();
    const save = vi.spyOn(localStorage, "setItem");
    try {
      await otherTab(`${HIDDEN}root`, [at("b", 3)]);
      await otherTab(`${HIDDEN}root`, [at("b", 3)]);
      expect(marks()).toEqual(["a", "(b)"]);
      expect(save.mock.calls, "only the two writes of the other tab").toHaveLength(2);
      expect(asked()).toBe(calls);
      await readAgain();
      expect(asked()).toBe(calls + 1);
      expect(save.mock.calls, "a reading that changes nothing writes nothing").toHaveLength(2);
    } finally {
      save.mockRestore();
    }
  });

  it("saw the problem end: here it is read until a later reading brings it", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await markRead("a");
    await otherTab(`${HIDDEN}root`, [ended("a", Date.now())]);
    expect(marks()).toEqual(["(a)", "b"]);
    await readAgain();
    expect(marks(), "it is a problem again").toEqual(["a", "b"]);
    await otherTab(`${HIDDEN}root`, [ended("a", Date.now())]);
    await markUnread("a");
    expect(marks()).toEqual(["a", "b"]);
    expect(kept()).toEqual([]);
  });

  it("both see it end: the second does not write; and it leaves the storage after one day", async () => {
    keep([at("a", 3), ended("new", NOON - 23 * HOUR), ended("old", NOON - 25 * HOUR)]);
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    await start(A);
    const there = [ended("a", NOON), ended("new", NOON - 23 * HOUR)];
    await otherTab(`${HIDDEN}root`, there);
    vi.setSystemTime(NOON + 1000);
    late(json({ more: 0, notices: [] }));
    await settle();
    expect(kept()).toEqual(there);
    serve([]);
    vi.setSystemTime(NOON + 2 * HOUR);
    await comeBack();
    expect(kept()).toEqual([ended("a", NOON)]);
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
    await openBell();
    await markRead("a");
    const mine = kept();
    const cancel = vi.spyOn(queryClient, "cancelQueries");
    await bobReads(theirs);
    expect(ids()).toEqual([]);
    expect(badge()).toBeNull();
    expect(kept()).toEqual(mine);
    expect(kept("bob")).toEqual([]);
    expect(authMe()?.username).toBe("root");
    expect(inbox(), "the panel stays open").not.toBeNull();
    expect(cancel).not.toHaveBeenCalled();
    cancel.mockRestore();
    net.me = root;
    serve([notice("a"), notice("b")]);
    await readAgain();
    expect(marks(), "back to the first account").toEqual(["b", "(a)"]);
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
    await openBell();
    await markRead("a");
    const mine = kept();
    change();
    serve([notice("c")]);
    await readAgain();
    expect(ids()).toEqual([]);
    expect(kept()).toEqual(mine);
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
    await openBell();
    expect(authMe()?.username).toBe("bob");
    expect(ids()).toEqual(["b"]);
  });

  it("[F3] what another tab marks while it asks who is here is kept", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await markRead("a");
    const before = net.route!;
    let free!: () => void;
    const gate = new Promise<void>((resolve) => (free = resolve));
    net.route = (url, init) => (url.endsWith("/auth/me") ? gate.then(() => json(net.me)) : before(url, init));
    serve([notice("b")]);
    await readAgain();
    const mine = kept()[0];
    await otherTab(`${HIDDEN}root`, [mine, at("b", 3)]);
    free();
    await settle();
    expect(marks()).toEqual(["(b)"]);
    expect(kept()).toEqual([{ ...mine, ended: Date.now() }, at("b", 3)]);
  });
});

describe("[F4] the clock goes back after the problem ended", () => {
  it.each([["with storage", false], ["without storage", true]])("the problem that returned shows, and stays: %s", async (_name, full) => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    const save = vi.spyOn(localStorage, "setItem");
    if (full) save.mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    try {
      await markRead("a");
      serve([]);
      await readAgain();
      const end = Date.now();
      serve([notice("a")]);
      vi.setSystemTime(end - 60 * 60_000);
      await queryClient.invalidateQueries();
      await settle();
      expect(marks()).toEqual(["a"]);
      vi.setSystemTime(end + 1000);
      window.dispatchEvent(new StorageEvent("storage", { key: `${HIDDEN}root` }));
      await settle();
      expect(marks(), "the clock reached the mark").toEqual(["a"]);
    } finally {
      save.mockRestore();
    }
    // O que ficou em memória passa para o armazenamento, e não para o próximo teste.
    await markRead("a");
    expect(kept()).toEqual([at("a", 3, "warning", Date.now())]);
  });
});

describe("when it asks the server", () => {
  it("on entering, not on each screen, and on coming back only after five minutes", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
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

  it("a failure on coming back takes the notices away, and only the panel says it failed", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    expect(ids()).toEqual(["a"]);
    answer = () => json({ error: "boom" }, 500);
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await comeBack();
    expect(asked()).toBe(2);
    expect(ids()).toEqual([]);
    expect(badge()).toBeNull();
    expect(host.querySelector('[data-testid="stale-notice"]')).toBeNull();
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
    await openBell();
    expect(ids()).toEqual(["of-bob"]);
    net.me = null;
    await signOut();
    await settle();
    expect(badge()).toBeNull();
    expect(host.textContent).not.toContain("have been waiting");
  });

  it("does not see what the one before read, with the panel open when it changes", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await openTab("Problems");
    markAll().click();
    await settle();
    expect(badge()).toBeNull();
    await become(bob);
    await vi.waitFor(() => expect(inbox()).toBeNull());
    expect(badge()).toBe("2");
    await openBell();
    expect(marks()).toEqual(["a", "b"]);
    await markRead("b");
    expect(kept("bob").map(({ id }) => id)).toEqual(["b"]);
    expect(kept().map(({ id }) => id)).toEqual(["a", "b"]);
  });

  it("the reading of who was here before never changes what is kept of who is here now", async () => {
    keep([at("a", 5)]);
    keep([at("a", 5)], "bob");
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    await start(A);
    const lateForRoot = late;
    serve([notice("a", { count: 5 })]);
    await become(bob);
    lateForRoot(json({ more: 0, notices: [notice("a", { count: 1 })] }));
    await settle();
    expect(kept("bob")).toEqual([at("a", 5)]);
    expect(kept()).toEqual([at("a", 5)]);
  });
});
