import { focusManager } from "@tanstack/solid-query";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { A, B, ask, bob, button, card, commit, composer, draft, go, host, json, key, net, open, panel, root, settle, setUpApp, shown, start, tearDownApp, toggle } from "~/components/assistant-app.testkit";
import { badge, bell, calendar, closeBell, day, ids, inbox, menuItems, month, openBell, openCalendar, openMenu, row, said, snooze, snoozedButton, snoozedIds } from "~/components/notifications.testkit";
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
/** A aba volta à frente: os prazos são conferidos, sem outra leitura. */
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
/** Adiado, com muito prazo pela frente. */
const at = (id: string, count: number | null, severity: string | null = "warning", until: number = severity === "error" ? TOMORROW : NOON + 6 * DAY, from: number = NOON) => ({ count, from, id, severity, until });
/** Outra aba gravou: o navegador já mudou o armazenamento quando avisa esta. */
const otherTab = async (key: string, hidden: unknown[]) => {
  localStorage.setItem(key, JSON.stringify(hidden));
  window.dispatchEvent(new StorageEvent("storage", { key }));
  await settle();
};
/** Meio-dia no horário de quem usa. `TOMORROW` é o "amanhã" da versão anterior, às 9h. */
const NOON = new Date(2026, 11, 25, 12, 0, 0).getTime();
const TOMORROW = new Date(2026, 11, 26, 9, 0, 0).getTime();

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
  it("counts errors and warnings, never suggestions, and only the bell says it", async () => {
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

  it("the bell itself closes it, and it opens again with the snoozed ones folded", async () => {
    keep([at("a", 3)]);
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await press("1 snoozed");
    expect(snoozedIds()).toEqual(["a"]);
    await closeBell();
    expect(document.activeElement).toBe(bell());
    await openBell();
    expect(snoozedButton()!.getAttribute("aria-expanded")).toBe("false");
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
    for (const label of ["See details", "Remind me later"]) {
      const described = document.getElementById(button(label, row("a"))!.getAttribute("aria-describedby")!);
      expect(described!.textContent).toMatch(/^Warning: 3 messages.*default\/alpha/);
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
    expect(button("Lembrar mais tarde", row("a"))).toBeDefined();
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

describe("[E4] remind me later", () => {
  it.each<[string, number]>([
    ["In 1 hour", NOON + HOUR],
    ["In 2 hours", NOON + 2 * HOUR],
    ["In 4 hours", NOON + 4 * HOUR],
    ["End of the day", new Date(2026, 11, 25, 18, 0, 0).getTime()],
    ["In 1 day", NOON + DAY],
    ["In 1 week", NOON + 7 * DAY],
  ])("%s: it leaves the list and the number, and is back at its time with the screen open", async (choice, until) => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await snooze("a", choice);
    expect(kept()).toEqual([at("a", 3, "warning", until)]);
    expect(ids()).toEqual(["b"]);
    expect(badge()).toBe("1");
    vi.useFakeTimers({ now: until - 1000, toFake: ["setTimeout", "clearTimeout", "Date"] });
    // O relógio andou sem o temporizador: a aba volta à frente e o arma de novo.
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    flush();
    expect(ids(), "one second before").toEqual(["b"]);
    vi.setSystemTime(until);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    flush();
    expect(ids()).toEqual(["a", "b"]);
    expect(badge()).toBe("2");
    expect(asked(), "without asking the server").toBe(1);
  });

  it("the time ends on time when the clock goes back in the middle of it and nothing is read again", async () => {
    vi.useFakeTimers({ now: NOON, toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    serve([notice("a")]);
    await start(A);
    await openBell();
    await snooze("a", "In 1 hour");
    await vi.advanceTimersByTimeAsync(50 * MIN);
    // O relógio volta meia hora; passaram 50 minutos de verdade.
    vi.setSystemTime(NOON + 20 * MIN);
    await vi.advanceTimersByTimeAsync(9 * MIN);
    flush();
    expect(badge()).toBeNull();
    await vi.advanceTimersByTimeAsync(2 * MIN);
    flush();
    expect(badge()).toBe("1");
    expect(ids()).toEqual(["a"]);
  });

  it("the time ends by itself, without coming back to the tab", async () => {
    serve([notice("a")]);
    vi.useFakeTimers({ now: NOON, toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    await start(A);
    await openBell();
    await snooze("a", "In 1 hour");
    expect(badge()).toBeNull();
    await vi.advanceTimersByTimeAsync(HOUR - 10 * 1000);
    flush();
    expect(badge()).toBeNull();
    await vi.advanceTimersByTimeAsync(11 * 1000);
    flush();
    expect(badge()).toBe("1");
    expect(ids()).toEqual(["a"]);
  });

  it("the options are only their names, in order; a serious error has none past one day", async () => {
    serve([failure, notice("p", { kind: "model_provider", params: { model: "gpt" }, severity: "error" }), notice("a"), suggestion("s")]);
    await start(A);
    await openBell();
    const all = ["In 1 hour", "In 2 hours", "In 4 hours", "End of the day", "In 1 day", "In 1 week", "Pick a date…"];
    for (const [id, choices] of [["disk", 5], ["p", 5], ["a", 7], ["s", 7]] as const) {
      await openMenu(id);
      expect(menuItems().map((item) => item.textContent)).toEqual(all.slice(0, choices));
      key(document.activeElement!, "Escape");
      await settle();
      await vi.waitFor(() => expect(menuItems()).toEqual([]));
      expect(inbox(), "Escape closed only the menu").not.toBeNull();
    }
  });

  it.each<[string, [number, number, number], boolean]>([
    ["after midnight", [0, 30, 0], true],
    ["one hour before", [17, 0, 0], true],
    ["one second less than one hour before", [17, 0, 1], false],
    ["at six", [18, 0, 0], false],
    ["at seven in the evening", [19, 0, 0], false],
    ["at the end of the night", [23, 59, 59], false],
  ])("the end of the day is at six, and is offered up to one hour before: %s", async (_name, [hours, minutes, seconds], offered) => {
    vi.setSystemTime(new Date(2026, 11, 25, hours, minutes, seconds));
    serve([notice("a")]);
    await start(A);
    await openBell();
    await openMenu("a");
    expect(menuItems().map((item) => item.textContent).includes("End of the day")).toBe(offered);
    expect(menuItems()).toHaveLength(offered ? 7 : 6);
  });

  it("the hour passes with the menu open: the option leaves, and the focus stays in the menu", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 25, 16, 59, 50), shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    serve([notice("a")]);
    await start(A);
    await openBell();
    await openMenu("a");
    menuItems()[3].focus();
    expect(document.activeElement?.textContent).toBe("End of the day");
    await vi.advanceTimersByTimeAsync(12_000);
    await settle();
    expect(menuItems().map((item) => item.textContent)).toEqual(["In 1 hour", "In 2 hours", "In 4 hours", "In 1 day", "In 1 week", "Pick a date…"]);
    expect(menuItems()).toContain(document.activeElement);
  });

  it("the hour passes and the option is clicked before the menu knows: nothing is snoozed, and the menu stays", async () => {
    vi.setSystemTime(new Date(2026, 11, 25, 16, 59, 59));
    serve([notice("a")]);
    await start(A);
    await openBell();
    await openMenu("a");
    const stale = menuItems()[3];
    vi.setSystemTime(new Date(2026, 11, 25, 18, 30, 0));
    stale.click();
    await settle();
    expect(ids()).toEqual(["a"]);
    expect(kept()).toEqual([]);
    expect(said()).toBe("");
    expect(menuItems().map((item) => item.textContent)).not.toContain("End of the day");
    menuItems()[0].click();
    await settle();
    expect(kept()[0].until, "and another one still works").toBe(new Date(2026, 11, 25, 19, 30, 0).getTime());
  });

  it("the menu works by keyboard, the time is said once chosen, and the focus goes to the next notice", async () => {
    serve([notice("a"), notice("b"), notice("c")]);
    await start(A);
    await openBell();
    const trigger = button("Remind me later", row("b"))!;
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    trigger.focus();
    key(trigger, "ArrowDown");
    await settle();
    expect(document.activeElement).toBe(menuItems()[0]);
    key(menuItems()[0], "ArrowDown");
    await settle();
    expect(document.activeElement).toBe(menuItems()[1]);
    key(menuItems()[1], "Enter");
    await settle();
    expect(ids()).toEqual(["a", "c"]);
    expect((document.activeElement as HTMLElement).closest<HTMLElement>("[data-notice-id]")?.dataset.noticeId).toBe("c");
    expect(said()).toMatch(/^Snoozed until Dec 25, 2026, 02:00.*3 messages have been waiting/);
  });

  it("[concurrency] the second click of a double, at the same point, does not reach the next notice", async () => {
    serve([notice("a"), notice("b"), notice("c")]);
    await start(A);
    await openBell();
    const click = (target: Element, detail: number, x: number, type = "click") => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 200, detail });
      target.dispatchEvent(event);
      return event;
    };
    await openMenu("a");
    click(menuItems()[0], 1, 100);
    await settle();
    expect(ids()).toEqual(["b", "c"]);
    const next = button("See details", row("b"))!;
    expect(click(next, 0, 100, "pointerdown").defaultPrevented).toBe(true);
    click(next, 2, 103);
    await settle();
    expect(net.turns, "not asked").toHaveLength(0);
    expect(ids(), "not snoozed").toEqual(["b", "c"]);
    click(next, 1, 180);
    await settle();
    expect(net.turns, "another point answers at once").toHaveLength(1);
  });

  it("without another notice, the focus stays in the panel", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    await snooze("a", "In 1 hour");
    expect(document.activeElement).toBe(inbox());
  });

  it("no button of the list looks filled because it is open", async () => {
    keep([at("a", 3)]);
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    // O CSS é provado no navegador (`e2e-cli/assistant-notices.e2e.ts`); aqui, que
    // os dois que abrem algo não herdam o fundo do componente.
    for (const one of [snoozedButton()!, button("Remind me later", row("b"))!]) {
      expect(one.getAttribute("aria-expanded")).toBe("false");
      expect(one.classList.contains("aria-expanded:bg-muted")).toBe(false);
    }
  });
});

describe("pick a date", () => {
  const pick = async (date: string) => {
    day(date).click();
    await settle();
  };
  const pickable = () =>
    [...calendar()!.querySelectorAll<HTMLElement>("[data-value]")].filter((one) => !one.hasAttribute("data-disabled")).map((one) => one.dataset.value);

  it("goes from tomorrow to thirty days ahead, and the notice comes back at nine of that day", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await openCalendar("a");
    expect(menuItems()).toEqual([]);
    expect(calendar()!.getAttribute("role")).toBe("dialog");
    expect(document.getElementById(calendar()!.getAttribute("aria-labelledby")!)!.textContent).toBe("Pick a date");
    expect(calendar()!.textContent).toContain("The notice comes back at 9:00 AM on the day you pick.");
    expect(month()).toBe("December 2026");
    expect(document.activeElement).toBe(day("2026-12-26"));
    expect(day("2026-12-26").getAttribute("aria-label")).toBe("Saturday, December 26, 2026");
    expect(pickable()[0], "neither today nor before").toBe("2026-12-26");
    button("Next month", calendar()!)!.click();
    await settle();
    expect(month()).toBe("January 2027");
    expect(pickable().at(-1)).toBe("2027-01-24");
    await pick("2027-01-24");
    const until = new Date(2027, 0, 24, 9, 0, 0).getTime();
    expect(kept()).toEqual([at("a", 3, "warning", until)]);
    expect(ids()).toEqual(["b"]);
    expect(said()).toMatch(/^Snoozed until Jan 24, 2027, 09:00.*3 messages/);
    expect((document.activeElement as HTMLElement).closest<HTMLElement>("[data-notice-id]")?.dataset.noticeId).toBe("b");
    await vi.waitFor(() => expect(calendar()).toBeNull());
    await press("1 snoozed");
    expect(row("a").textContent).toContain("Back on Jan 24, 2027, 09:00 AM");
  });

  it("today, the past and the day after the last one are refused", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    await openCalendar("a");
    await pick("2026-12-25");
    await pick("2026-12-24");
    button("Next month", calendar()!)!.click();
    await settle();
    await pick("2027-01-25");
    expect(kept()).toEqual([]);
    expect(ids()).toEqual(["a"]);
    expect(calendar()).not.toBeNull();
  });

  it("midnight passes with the calendar open: the day that became today is refused", async () => {
    vi.setSystemTime(new Date(2026, 11, 25, 23, 59, 59));
    serve([notice("a")]);
    await start(A);
    await openBell();
    await openCalendar("a");
    const stale = day("2026-12-26");
    vi.setSystemTime(new Date(2026, 11, 26, 0, 0, 1));
    stale.click();
    await settle();
    expect(kept()).toEqual([]);
    expect(calendar()).not.toBeNull();
    expect(pickable()[0]).toBe("2026-12-27");
    await pick("2026-12-27");
    expect(kept()[0].until).toBe(new Date(2026, 11, 27, 9, 0, 0).getTime());
  });

  it("on the last day of the year it opens in January", async () => {
    vi.setSystemTime(new Date(2026, 11, 31, 12, 0, 0));
    serve([notice("a")]);
    await start(A);
    await openBell();
    await openCalendar("a");
    expect(month()).toBe("January 2027");
    expect(document.activeElement).toBe(day("2027-01-01"));
    await pick("2027-01-01");
    expect(kept()[0].until).toBe(new Date(2027, 0, 1, 9, 0, 0).getTime());
  });

  it("works by keyboard, and Escape goes back to the menu, then to the button, with the bell open", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    await openCalendar("a");
    key(document.activeElement!, "ArrowDown");
    await settle();
    expect(document.activeElement).toBe(day("2027-01-02"));
    key(document.activeElement!, "Escape");
    await settle();
    await vi.waitFor(() => expect(calendar()).toBeNull());
    expect(menuItems()).toHaveLength(7);
    expect(document.activeElement?.textContent).toBe("Pick a date…");
    expect(inbox()).not.toBeNull();
    key(document.activeElement!, "Enter");
    await settle();
    expect(document.activeElement).toBe(day("2026-12-26"));
    key(document.activeElement!, "Escape");
    await settle();
    key(document.activeElement!, "Escape");
    await settle();
    await vi.waitFor(() => expect(menuItems()).toEqual([]));
    expect(inbox()).not.toBeNull();
    expect(document.activeElement).toBe(button("Remind me later", row("a")));
    expect(kept()).toEqual([]);
    await openCalendar("a");
    key(document.activeElement!, "ArrowRight");
    await settle();
    key(document.activeElement!, "Enter");
    await settle();
    expect(kept()[0].until).toBe(new Date(2026, 11, 27, 9, 0, 0).getTime());
  });

  it("follows the language", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    await openCalendar("a");
    switchLocale("pt-BR");
    await settle();
    expect(month()).toBe("dezembro de 2026");
    expect(calendar()!.textContent).toContain("O aviso volta às 9h do dia escolhido.");
    expect(button("Próximo mês", calendar()!)).toBeDefined();
    switchLocale("es");
    await settle();
    expect(button("Mes siguiente", calendar()!)).toBeDefined();
    expect(day("2026-12-26").getAttribute("aria-label")).toMatch(/^sábado, 26 de diciembre/);
  });

  it("[concurrency] two clicks on a day, or on two days, snooze once and only that notice", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await openCalendar("a");
    const [one, other] = [day("2026-12-28"), day("2026-12-30")];
    one.click();
    one.click();
    other.click();
    await settle();
    expect(kept()).toEqual([at("a", 3, "warning", new Date(2026, 11, 28, 9, 0, 0).getTime())]);
    expect(ids()).toEqual(["b"]);
  });

  it("[concurrency] the second click of a double, outside the panel, does not close the bell; a click elsewhere does", async () => {
    const press = (target: Element, x: number, type = "click", detail = 1) =>
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 600, detail }));
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await openMenu("a");
    press(menuItems().at(-1)!, 100);
    await settle();
    press(document.body, 100, "pointerdown", 0);
    press(day("2026-12-29"), 102, "click", 2);
    await settle();
    expect(calendar(), "the second click picks no day").not.toBeNull();
    expect(kept()).toEqual([]);
    press(day("2026-12-29"), 300);
    await settle();
    expect(ids()).toEqual(["b"]);
    press(document.body, 302, "pointerdown", 0);
    await settle();
    expect(inbox()).not.toBeNull();
    press(document.body, 500, "pointerdown", 0);
    await settle();
    await vi.waitFor(() => expect(inbox()).toBeNull());
  });

  it("the notice becomes a serious error with the calendar open: back to the menu, without the date", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await openCalendar("a");
    const stale = day("2026-12-30");
    serve([notice("a", { severity: "error" }), notice("b")]);
    await readAgain();
    stale.click();
    await settle();
    expect(kept()).toEqual([]);
    await vi.waitFor(() => expect(calendar()).toBeNull());
    expect(menuItems().map((item) => item.textContent)).toEqual(["In 1 hour", "In 2 hours", "In 4 hours", "End of the day", "In 1 day"]);
    expect(menuItems()).toContain(document.activeElement);
  });

  it("the notice grows with the calendar open: it stays, and the new count is the one snoozed", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    await openCalendar("a");
    serve([notice("a", { count: 9 })]);
    await readAgain();
    await pick("2026-12-28");
    expect(kept()).toMatchObject([{ count: 9, id: "a" }]);
  });

  it("the notice ends with the calendar open: the calendar leaves, and the focus stays in the panel", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await openCalendar("a");
    serve([notice("b")]);
    await readAgain();
    expect(ids()).toEqual(["b"]);
    await vi.waitFor(() => expect(calendar()).toBeNull());
    expect(menuItems()).toEqual([]);
    expect(inbox()!.contains(document.activeElement)).toBe(true);
    expect(kept()).toEqual([]);
  });

  it("another person signs in with the calendar open: it closes, and nothing is snoozed for either", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    await openCalendar("a");
    const stale = day("2026-12-28");
    await become(bob);
    stale.click();
    await settle();
    await vi.waitFor(() => expect(calendar()).toBeNull());
    expect(inbox()).toBeNull();
    expect(menuItems()).toEqual([]);
    expect([kept("root"), kept("bob")]).toEqual([[], []]);
    expect(badge()).toBe("1");
  });

  it("the longest one does not come back at once, and comes back by itself on its day", async () => {
    // Um temporizador do navegador não passa de 24 dias.
    const until = new Date(2027, 0, 24, 9, 0, 0).getTime();
    keep([at("a", 3, "warning", until)]);
    serve([notice("a")]);
    vi.useFakeTimers({ now: NOON, toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    await start(A);
    await vi.advanceTimersByTimeAsync(MIN);
    flush();
    expect(badge()).toBeNull();
    await vi.advanceTimersByTimeAsync(until - Date.now() - MIN);
    flush();
    expect(badge()).toBeNull();
    await vi.advanceTimersByTimeAsync(2 * MIN);
    flush();
    expect(badge()).toBe("1");
  });

  describe("when the clocks change", () => {
    const zone = process.env.TZ;
    beforeEach(() => {
      process.env.TZ = "America/New_York";
    });
    afterEach(() => {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    });

    it.each<[string, string, string, string]>([
      ["ahead", "2027-03-12T17:00:00Z", "2027-03-14", "2027-03-14T13:00:00Z"],
      ["back", "2026-10-31T16:00:00Z", "2026-11-01", "2026-11-01T14:00:00Z"],
    ])("%s on the day picked, it is still nine in the morning", async (_name, now, date, until) => {
      vi.setSystemTime(new Date(now));
      serve([notice("a")]);
      await start(A);
      await openBell();
      await openCalendar("a");
      await pick(date);
      expect(kept()[0].until).toBe(Date.parse(until));
      vi.setSystemTime(Date.parse(until) - 1000);
      await wake();
      expect(ids()).toEqual([]);
      vi.setSystemTime(Date.parse(until));
      await wake();
      expect(ids()).toEqual(["a"]);
    });
  });
});

describe("[hostile] the limit of thirty days", () => {
  it.each<[string, Record<string, unknown>, number | null]>([
    ["the last day it can be picked", { until: new Date(2027, 0, 24, 9, 0, 0).getTime() }, new Date(2027, 0, 24, 9, 0, 0).getTime()],
    ["a little past it", { until: NOON + 30 * DAY + 5 * HOUR }, new Date(2027, 0, 24, 9, 0, 0).getTime()],
    ["counted from the choice, not from today", { from: NOON - 20 * DAY, until: NOON + 25 * DAY }, new Date(2027, 0, 4, 9, 0, 0).getTime()],
    ["a choice older than thirty days", { from: NOON - 31 * DAY, until: NOON + DAY }, null],
    ["far past it", { until: NOON + 40 * DAY }, null],
    ["without the hour of the choice", { from: null, until: NOON + 40 * DAY }, null],
    ["an hour of the choice that is no date", { from: Number.MAX_SAFE_INTEGER, until: NOON + DAY }, null],
  ])("%s", async (_name, stored, until) => {
    keep([{ ...at("a", 3), ...stored }]);
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    expect(ids()).toEqual(until === null ? ["a", "b"] : ["b"]);
    if (until === null) return;
    vi.setSystemTime(until - 1000);
    await wake();
    expect(ids()).toEqual(["b"]);
    vi.setSystemTime(until);
    await wake();
    expect(ids()).toEqual(["a", "b"]);
  });
});

describe("[E5] the snoozed ones", () => {
  it("are at the end, with when they come back, and Show now brings one back", async () => {
    keep([at("a", 3, "warning", NOON + HOUR), at("b", 3, "warning", NOON + 2 * HOUR)]);
    serve([notice("a"), notice("b"), notice("c")]);
    await start(A);
    await openBell();
    expect(ids()).toEqual(["c"]);
    expect(snoozedIds()).toEqual([]);
    await press("2 snoozed");
    expect(snoozedButton()!.getAttribute("aria-expanded")).toBe("true");
    expect(snoozedIds()).toEqual(["a", "b"]);
    expect(row("a").textContent).toContain("Back on Dec 25, 2026, 01:00 PM");
    expect(button("See details", row("a"))).toBeUndefined();
    await press("Show now", row("a"));
    expect(ids()).toEqual(["a", "c"]);
    expect(snoozedIds()).toEqual(["b"]);
    expect(snoozedButton()!.textContent).toBe("1 snoozed");
    expect(kept()).toEqual([at("b", 3, "warning", NOON + 2 * HOUR)]);
    expect(badge()).toBe("2");
    expect((document.activeElement as HTMLElement).closest<HTMLElement>("[data-notice-id]")?.dataset.noticeId).toBe("b");
    expect(said()).toContain("Back in the list.");
    await press("Show now", row("b"));
    expect(snoozedButton()).toBeNull();
    expect(inbox()!.contains(document.activeElement)).toBe(true);
  });

  it("with nothing, all is in order; with only snoozed ones, it does not say so", async () => {
    await start(A);
    await openBell();
    expect(inbox()!.textContent).toContain("Everything is in order");
    expect(snoozedButton()).toBeNull();
    await closeBell();
    serve([notice("a")]);
    await readAgain();
    await openBell();
    expect(inbox()!.textContent).not.toContain("Everything is in order");
    await snooze("a", "In 1 hour");
    expect(inbox()!.textContent).toContain("Nothing new here");
    expect(inbox()!.textContent).not.toContain("Everything is in order");
    expect(snoozedButton()!.textContent).toBe("1 snoozed");
  });

  it("with only what the server left out, it does not say all is in order", async () => {
    serve([], 4);
    await start(A);
    await openBell();
    expect(inbox()!.textContent).toContain("The server has 4 more");
    expect(inbox()!.textContent).not.toContain("Everything is in order");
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
    await snooze("a", "In 1 hour");
    expect(ids()).toEqual(["same"]);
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

describe("[E8] what was hidden for good", () => {
  it.each<[string, unknown]>([
    ["the first format", "a"],
    ["only the count", { count: 3, id: "a" }],
    ["count and severity", { count: 3, id: "a", severity: "warning" }],
  ])("becomes snoozed for one week from the first reading: %s", async (_name, stored) => {
    keep([stored]);
    serve([notice("a")]);
    await start(A);
    expect(kept()).toEqual([at("a", 3, "warning", NOON + 7 * DAY)]);
    await openBell();
    expect(ids()).toEqual([]);
    expect(snoozedButton()!.textContent).toBe("1 snoozed");
    // As leituras seguintes não empurram o prazo.
    await readAgain();
    expect(kept()[0].until).toBe(NOON + 7 * DAY);
    vi.setSystemTime(NOON + 7 * DAY);
    await comeBack();
    expect(ids()).toEqual(["a"]);
    expect(kept(), "and leaves the storage").toEqual([]);
  });

  it.each<[string, unknown]>([
    ["the first format", "disk"],
    ["only the count", { count: 1, id: "disk" }],
    ["count and severity", { count: 1, id: "disk", severity: "error" }],
  ])("a serious error is back in one day, not in a week: %s", async (_name, stored) => {
    keep([stored]);
    serve([failure]);
    await start(A);
    expect(kept()).toEqual([at("disk", 1, "error", NOON + DAY)]);
    expect(badge()).toBeNull();
    vi.setSystemTime(NOON + DAY - 1000);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(badge()).toBeNull();
    vi.setSystemTime(NOON + DAY);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(badge()).toBe("1");
  });

  it("one the list did not bring gets its week too, when the list is not complete", async () => {
    keep(["a"]);
    serve([notice("b")], 3);
    await start(A);
    expect(kept()).toEqual([at("a", null, null, NOON + 7 * DAY)]);
  });

  it("with a storage that cannot be written, it is not hidden again on each visit", async () => {
    keep(["a"]);
    serve([notice("a")]);
    const save = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try {
      await start(A);
      expect(badge(), "snoozed until the page is reloaded").toBeNull();
      expect(localStorage.getItem(`${HIDDEN}root`)).toBeNull();
    } finally {
      save.mockRestore();
    }
    await openBell();
    await press("1 snoozed");
    await press("Show now");
    expect(kept()).toEqual([]);
  });
});

const WEEK = NOON + 7 * DAY;

describe("[F2] the limits of what is kept", () => {
  it("keeps the 500 newest", async () => {
    localStorage.setItem(`${HIDDEN}root`, JSON.stringify(Array.from({ length: 700 }, (_, at) => `old-${at}`)));
    // Lista incompleta: numa completa, a leitura tiraria os que não vieram.
    serve([notice("a")], 1);
    await start(A);
    await openBell();
    await snooze("a", "In 1 week");
    expect(ids()).toEqual([]);
    const kept = JSON.parse(localStorage.getItem(`${HIDDEN}root`)!) as unknown[];
    expect(kept).toHaveLength(500);
    expect([kept[0], kept.at(-2), kept.at(-1)]).toEqual([
      at("old-201", null, null, WEEK),
      at("old-699", null, null, WEEK),
      at("a", 3, "warning", WEEK),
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
    await openBell();
    expect(ids()).toEqual(left);
    await snooze(left[0], "In 1 week");
    expect(ids()).toEqual(left.slice(1));
    expect(kept()).toContainEqual(at(left[0], 3, "warning", WEEK));
  });

  it.each<[string, unknown]>([
    ["years ahead", NOON + 3650 * DAY],
    ["text", "tomorrow"],
    ["negative", -1],
    ["a list", [1]],
    ["past", NOON - 1],
    ["now", NOON],
  ])("a stored time to come back that is not one does not silence the notice: %s", async (_name, until) => {
    keep([{ count: 3, id: "a", severity: "warning", until }]);
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    expect(ids()).toEqual(["a", "b"]);
    await snooze("b", "In 1 hour");
    expect(kept(), "and does not stay in the storage").toEqual([at("b", 3, "warning", NOON + HOUR)]);
  });

  it.each<[string, unknown]>([
    ["years ahead", NOON + 3650 * DAY],
    ["one second ahead", NOON + 1000],
    ["text", "today"],
    ["negative", -1],
    ["long ago", 0],
  ])("a stored time of the choice that is not one does not silence the notice: %s", async (_name, from) => {
    keep([{ ...at("a", 3), from }]);
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    expect(ids()).toEqual(["a", "b"]);
    await snooze("b", "In 1 hour");
    expect(kept(), "and does not stay in the storage").toEqual([at("b", 3, "warning", NOON + HOUR)]);
  });
});

describe("the clock of the computer is set", () => {
  it.each<[string, number, boolean]>([
    ["back ten minutes", -10 * MIN, false],
    ["back three days", -3 * DAY, false],
    ["ahead, before the time", 30 * MIN, true],
    ["ahead, past the time", 2 * HOUR, false],
  ])("%s, with the page open", async (_name, by, stays) => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    await snooze("a", "In 1 hour");
    expect(badge()).toBeNull();
    vi.setSystemTime(NOON + by);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(ids()).toEqual(stays ? [] : ["a"]);
    expect(badge()).toBe(stays ? null : "1");
    // O relógio volta ao certo: o que saiu não se esconde de novo.
    vi.setSystemTime(NOON + 10 * MIN);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(ids()).toEqual(stays ? [] : ["a"]);
  });

  it("back, before the page is opened", async () => {
    keep([at("a", 3, "warning", NOON + HOUR)]);
    vi.setSystemTime(NOON - 3 * DAY);
    serve([notice("a")]);
    await start(A);
    expect(badge()).toBe("1");
    expect(kept()).toEqual([]);
  });
});

describe("opening the bell checks the times again", () => {
  it.each<[string, number]>([
    ["the time passed and the timer did not fire", 2 * HOUR],
    ["the clock went back", -2 * HOUR],
  ])("the number and the list agree: %s", async (_name, by) => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await snooze("a", "In 1 hour");
    await closeBell();
    expect(badge()).toBe("1");
    vi.setSystemTime(NOON + by);
    await settle();
    expect(badge(), "nothing told the screen").toBe("1");
    await openBell();
    expect(ids()).toEqual(["a", "b"]);
    expect(badge()).toBe("2");
    expect(snoozedButton()).toBeNull();
    expect(asked(), "without asking the server").toBe(1);
  });
});

describe("what was kept before the time of the choice was", () => {
  const before = (id: string, severity: string, until: number) => ({ count: 1, id, severity, until });

  it("stays until its own time, and the time does not move", async () => {
    keep([before("a", "warning", NOON + 2 * DAY)]);
    serve([notice("a", { count: 1 })]);
    await start(A);
    expect(kept()).toEqual([at("a", 1, "warning", NOON + 2 * DAY)]);
    // Uma aba da versão anterior grava de novo, sem a hora.
    await otherTab(`${HIDDEN}root`, [before("a", "warning", NOON + 2 * DAY)]);
    expect(badge()).toBeNull();
    await readAgain();
    expect(kept()[0].until).toBe(NOON + 2 * DAY);
    vi.setSystemTime(NOON + 2 * DAY);
    await comeBack();
    expect(badge()).toBe("1");
  });

  it("a serious error with more than one day gets one day", async () => {
    keep([before("disk", "error", NOON + 6 * DAY)]);
    serve([failure]);
    await start(A);
    expect(badge()).toBeNull();
    expect(kept()).toEqual([at("disk", 1, "error", NOON + DAY)]);
    vi.setSystemTime(NOON + DAY);
    await comeBack();
    expect(badge()).toBe("1");
  });

  it("tomorrow and one week of the version before last until their own time", async () => {
    keep([at("disk", 1, "error", TOMORROW), at("a", 3, "warning", TOMORROW), at("b", 3, "warning", NOON + 7 * DAY)]);
    serve([failure, notice("a"), notice("b")]);
    await start(A);
    expect(badge()).toBeNull();
    expect(kept().map(({ until }) => until)).toEqual([TOMORROW, TOMORROW, NOON + 7 * DAY]);
    vi.setSystemTime(TOMORROW);
    await comeBack();
    await openBell();
    expect(ids()).toEqual(["disk", "a"]);
    vi.setSystemTime(NOON + 7 * DAY);
    await comeBack();
    expect(ids()).toEqual(["disk", "a", "b"]);
  });
});

describe("[E4] a snoozed notice and its count", () => {
  /** A pessoa volta à aba, e o servidor manda esta contagem. */
  const now = async (count: number) => {
    serve([notice("a", { count })]);
    await readAgain();
  };

  it("comes back when the count passes the one of when it was hidden, and hides again at the new one", async () => {
    serve([notice("a", { count: 3 })]);
    await start(A);
    await openBell();
    await snooze("a", "In 1 week");
    expect(kept()).toEqual([at("a", 3, "warning", WEEK)]);
    await now(3);
    expect(ids(), "the same count").toEqual([]);
    await now(4);
    expect(ids()).toEqual(["a"]);
    expect(badge()).toBe("1");
    await snooze("a", "In 1 hour");
    expect(kept()).toEqual([at("a", 4, "warning", Date.now() + HOUR, Date.now())]);
    await now(4);
    expect(ids()).toEqual([]);
  });

  it("goes down with the problem, so a new rise shows even under the first count", async () => {
    localStorage.setItem(`${HIDDEN}root`, JSON.stringify([at("a", 5)]));
    serve([notice("a", { count: 2 })]);
    await start(A);
    await openBell();
    expect(ids()).toEqual([]);
    expect(kept()).toEqual([at("a", 2)]);
    await now(3);
    expect(ids()).toEqual(["a"]);
  });

  it("the old formats stay hidden and get the count and the severity of the next reading", async () => {
    localStorage.setItem(`${HIDDEN}root`, JSON.stringify(["a", { count: 9, id: "b" }]));
    serve([notice("a", { count: 7 }), notice("b", { count: 9 })]);
    await start(A);
    await openBell();
    expect(ids()).toEqual([]);
    expect(kept()).toEqual([at("a", 7, "warning", WEEK), at("b", 9, "warning", WEEK)]);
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

describe("[E4] a snoozed notice whose problem ends or gets worse", () => {
  it("full disk: hidden while it lasts; freed and full again, it is told again", async () => {
    serve([failure]);
    await start(A);
    await openBell();
    await snooze("disk", "In 1 day");
    const until = kept()[0].until as number;
    await readAgain();
    expect(ids(), "the same occurrence").toEqual([]);
    serve([]);
    await readAgain();
    expect(kept()).toEqual([{ ...at("disk", 1, "error", until), ended: Date.now() }]);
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
    expect(asked()).toBe(1);
    expect(kept()).toEqual([at("disk", 1, "error")]);
    serve([failure]);
    await readAgain();
    await openBell();
    expect(ids()).toEqual([]);
  });

  it("comes back when it gets more severe, with the same count", async () => {
    keep([at("a", 3, "suggestion"), at("b", 3)]);
    serve([notice("a", { severity: "suggestion" }), notice("b")]);
    await start(A);
    await openBell();
    expect(ids()).toEqual([]);
    serve([notice("a"), notice("b", { severity: "error" })]);
    await readAgain();
    expect(ids()).toEqual(["b", "a"]);
    await snooze("b", "In 1 hour");
    expect(kept()).toContainEqual(at("b", 3, "error", Date.now() + HOUR, Date.now()));
    expect(ids()).toEqual(["a"]);
  });

  it("what another tab hid as more severe stays hidden in a list read before", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    expect(ids()).toEqual(["a"]);
    await otherTab(`${HIDDEN}root`, [at("a", 3, "error")]);
    expect(ids()).toEqual([]);
  });

  it("an unknown severity in the storage is not kept", async () => {
    keep([at("other", 3, "fatal")]);
    serve([notice("a")], 1);
    await start(A);
    await openBell();
    await snooze("a", "In 1 week");
    expect(kept()).toEqual([at("other", 3, null), at("a", 3, "warning", WEEK)]);
  });

  it("less severe, it stays hidden, and the next rise shows", async () => {
    keep([at("a", 3, "error")]);
    serve([notice("a")]);
    await start(A);
    await openBell();
    expect(ids()).toEqual([]);
    expect(kept()).toEqual([at("a", 3, "warning", TOMORROW)]);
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
    await openBell();
    expect(ids()).toEqual([]);
  });

  it("an answer asked for before another tab changed the list does not undo that", async () => {
    keep([at("old", 3), at("b", 9)]);
    let late!: (response: Response) => void;
    answer = () => new Promise((resolve) => (late = resolve));
    await start(A);
    await openBell();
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
    await openBell();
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
  const ended = (id: string, when: number) => ({ ...at(id, 3), ended: when });

  it("does not come back until a later reading brings it", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await snooze("a", "In 1 week");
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
    await openBell();
    await otherTab(`${HIDDEN}root`, [ended("a", Date.now())]);
    late(json({ more: 0, notices: [notice("a")] }));
    await settle();
    expect(ids()).toEqual([]);
  });

  it("bringing back takes it out for good", async () => {
    serve([notice("a")]);
    await start(A);
    await openBell();
    await otherTab(`${HIDDEN}root`, [ended("a", Date.now())]);
    expect(ids()).toEqual([]);
    await press("1 snoozed");
    await press("Show now");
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
    await openBell();
    await snooze("a", "In 1 hour");
    expect(kept()).toHaveLength(500);
    expect(kept()[0]).toEqual(ended("e1", now));
  });

  it.each<[string, unknown]>([
    ["in the future", NOON + 365 * DAY],
    ["text", "yesterday"],
    ["negative", -1],
    ["a list", [1]],
  ])("a stored time that is not one does not silence the notice: %s", async (_name, when) => {
    keep([{ ...at("a", 3), ended: when }]);
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    expect(ids()).toEqual(["a", "b"]);
    await snooze("b", "In 1 week");
    expect(kept(), "and does not stay in the storage").toEqual([at("b", 3, "warning", WEEK)]);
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
    await snooze("a", "In 1 week");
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
    await openBell();
    await snooze("a", "In 1 week");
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

  it("[F3] what another tab hides while it asks who is here is kept", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await snooze("a", "In 1 week");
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
    expect(ids()).toEqual([]);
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
      await snooze("a", "In 1 week");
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
    await snooze("a", "In 1 hour");
    expect(kept()).toEqual([at("a", 3, "warning", Date.now() + HOUR, Date.now())]);
  });
});

describe("another tab", () => {
  it("what it hides or brings back changes here at once, and only for the same person", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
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

describe("[concurrency] a tab of the version before", () => {
  const picked = new Date(2027, 0, 20, 9, 0, 0).getTime();

  it("writes the list without a date it does not know, or with its own limit: the notice is back earlier, never later", async () => {
    serve([notice("a"), notice("b")]);
    await start(A);
    await openBell();
    await openCalendar("a");
    button("Next month", calendar()!)!.click();
    await settle();
    day("2027-01-20").click();
    await settle();
    expect(kept()).toEqual([at("a", 3, "warning", picked)]);
    // Ela limita a uma semana o que lê e, passada uma semana do prazo, nem lê.
    await otherTab(`${HIDDEN}root`, [at("a", 3, "warning", NOON + 7 * DAY), at("b", 3, "warning", TOMORROW)]);
    expect(ids()).toEqual([]);
    await otherTab(`${HIDDEN}root`, [at("b", 3, "warning", TOMORROW)]);
    expect(ids()).toEqual(["a"]);
    expect(kept(), "and this tab does not answer").toEqual([at("b", 3, "warning", TOMORROW)]);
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
});
