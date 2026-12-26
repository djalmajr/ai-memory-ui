import { focusManager } from "@tanstack/solid-query";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { A, bob, button, json, key, net, root, settle, setUpApp, start, tearDownApp } from "~/components/assistant-app.testkit";
import { badge, bell, closeBell, ids, inbox, openBell, openTab, row, said } from "~/components/notifications.testkit";
import { applyServerIdentity, type AuthMe } from "~/lib/auth";
import { switchLocale } from "~/lib/i18n";

// "São projetos diferentes" no sino, com o Shell e o cache reais. A rede falsa guarda os
// pares como o engine: o aviso some quando todos os pares do nome foram decididos.

const ACTION = "They are different projects";
const NOON = new Date(2026, 11, 26, 12, 0, 0).getTime();
const common: AuthMe = {
  ...root,
  capabilities: { admin: false, normal_read: true, normal_write: true, user_management: false },
  name: "Carol",
  role: "user",
  username: "carol",
};
const other = (id: string, more: Record<string, unknown> = {}) => ({
  count: 3, id, kind: "waiting_messages", operation: null, params: { days: 7 }, project: "alpha", severity: "warning", since: null, workspace: "default", ...more,
});

interface Decision { at: string; by: string | null; ids: [string, string] }
const engine = {
  /** O engine sabe da rota nova e manda os ids. */
  current: true,
  /** O que ele responde à lista quando não sabe dela. */
  unknown: () => json({ error: "not found" }, 404),
  decisions: [] as Decision[],
  names: {} as Record<string, string>,
  others: [] as unknown[],
};
const pairs = (all: string[]) => all.flatMap((one, at) => all.slice(at + 1).map((two): [string, string] => [one, two]));
const same = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join();
const isDecided = (pair: string[]) => engine.decisions.some((one) => same(one.ids, pair));
const sharedName = () => {
  const all = Object.keys(engine.names);
  return other("same", {
    count: all.length,
    kind: "shared_project_name",
    operation: all.length === 2 ? { arguments: {}, id: "merge_project" } : null,
    params: { name: "api", projects: Object.values(engine.names), ...(engine.current && { project_ids: all }) },
    project: null,
  });
};
const notices = () => {
  const open = pairs(Object.keys(engine.names)).some((pair) => !isDecided(pair));
  const [first, ...rest] = engine.others;
  return json({ more: 0, notices: [first, ...(open ? [sharedName()] : []), ...rest].filter(Boolean) });
};

interface Sent { body: { project_ids: string[]; workspace_id: string }; headers: Record<string, string>; method: string }
let sent: Sent[];
let listed: number;
/** Responde no lugar do engine; `undefined` deixa o engine responder. */
let instead: (method: string) => Promise<Response> | Response | undefined;

function distinct(init?: RequestInit): Promise<Response> | Response {
  const method = init?.method ?? "GET";
  if (method === "GET") {
    listed += 1;
    const answered = instead(method);
    if (answered) return answered;
    if (!engine.current) return engine.unknown();
    return json({
      decisions: engine.decisions.map(({ at, by, ids: pair }) => ({
        decided_at: at,
        decided_by: by,
        project_ids: pair,
        projects: pair.map((id) => engine.names[id] ?? id),
        workspace: "default",
        workspace_id: "ws-1",
      })),
    });
  }
  const body = JSON.parse(String(init!.body)) as Sent["body"];
  sent.push({ body, headers: init!.headers as Record<string, string>, method });
  return instead(method) ?? apply(method, body);
}
function apply(method: string, body: Sent["body"]): Response {
  const asked = pairs(body.project_ids);
  const before = engine.decisions.length;
  if (method === "POST") {
    const fresh = asked.filter((pair) => !isDecided(pair));
    engine.decisions = [...fresh.map((pair) => ({ at: "2026-12-26T15:04:05Z", by: "root", ids: pair })), ...engine.decisions];
  } else engine.decisions = engine.decisions.filter((one) => !asked.some((pair) => same(pair, one.ids)));
  return json({ changed: Math.abs(engine.decisions.length - before) });
}

const line = () => [...(inbox()?.querySelectorAll<HTMLElement>("[data-distinct-line]") ?? [])].find((one) => !one.closest("[hidden]"));
/** Avisos e linhas da aba aberta, na ordem da tela. */
const order = () =>
  [...inbox()!.querySelectorAll<HTMLElement>("[data-notice-id], [data-distinct-line]")]
    .filter((one) => !one.closest("[hidden]"))
    .map(({ dataset }) => dataset.noticeId ?? `[${dataset.distinctLine}]`);
const listButton = () => inbox()!.querySelector<HTMLButtonElement>("[data-distinct-open]");
const pairRows = () => [...inbox()!.querySelectorAll<HTMLElement>("[data-distinct-pair]")];
const problem = () => inbox()!.querySelector<HTMLElement>("[data-distinct-problem]")?.textContent ?? null;
const text = (element: Element | undefined | null) => (element?.textContent ?? "").replace(/[\u2068\u2069]/g, "");
const heard = () => said().replace(/[\u2068\u2069]/g, "");
const click = async (target: HTMLElement) => {
  target.click();
  await settle();
};
const declare = () => click(button(ACTION, row("same"))!);
const undo = () => click(button("Undo", line())!);
const openList = () => click(listButton()!);
const gate = () => {
  let answer!: (response: Response) => void;
  const waits = new Promise<Response>((resolve) => (answer = resolve));
  return { answer, waits };
};
const comeBack = async () => {
  vi.setSystemTime(Date.now() + 6 * 60_000);
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await settle();
};
const become = async (me: AuthMe) => {
  net.me = me;
  applyServerIdentity(me);
  await settle();
};

beforeEach(() => {
  setUpApp();
  vi.setSystemTime(NOON);
  document.cookie = "ai_memory_csrf=token-1";
  Object.assign(engine, { current: true, decisions: [], names: { a: "acme-api", b: "beta-api" }, others: [other("first"), other("last")] });
  sent = [];
  listed = 0;
  instead = () => undefined;
  net.route = (url, init) => {
    if (url.includes("/assistant/notices/distinct-projects")) return distinct(init);
    if (url.includes("/assistant/notices")) return notices();
    if (url.includes("/projects?workspace="))
      return json(Object.entries(engine.names).map(([id, name]) => ({ page_count: 1, project_id: id, project_name: name, workspace_id: "ws-1", workspace_name: "default" })));
    return undefined;
  };
});
afterEach(async () => {
  vi.useRealTimers();
  focusManager.setFocused(undefined);
  switchLocale("en");
  document.cookie = "ai_memory_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  await tearDownApp();
});

describe("[D1] who sees the action", () => {
  it("an administrator, only in the notice of the repeated name, as the third action", async () => {
    await start(A);
    await openBell();
    expect([...row("same").querySelectorAll("button")].map((one) => one.textContent)).toEqual(["Resolve", "Mark as read", ACTION]);
    expect(button(ACTION, row("first"))).toBeUndefined();
    const about = document.getElementById(button(ACTION, row("same"))!.getAttribute("aria-describedby")!);
    expect(text(about)).toContain("“acme-api” and “beta-api”");
  });

  it("not who is not an administrator, who does not ask for the decisions either", async () => {
    engine.decisions = [{ at: "2026-12-26T15:04:05Z", by: "root", ids: ["x", "y"] }];
    await become(common);
    await start(A);
    await openBell();
    expect(ids()).toContain("same");
    expect(button(ACTION, inbox()!)).toBeUndefined();
    expect(listButton()).toBeNull();
    expect(listed).toBe(0);
  });

  it.each([
    ["404", () => json({ error: "not found" }, 404)],
    ["the page of the interface", () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } })],
  ])("nothing changes with an older engine that answers %s, and it is asked for the decisions only once", async (_, unknown) => {
    Object.assign(engine, { current: false, unknown });
    await start(A);
    await openBell();
    expect([...row("same").querySelectorAll("button")].map((one) => one.textContent)).toEqual(["Resolve", "Mark as read"]);
    expect(listButton()).toBeNull();
    await closeBell();
    await openBell();
    expect(listed).toBe(1);
  });

  it.each([
    ["one id", ["a"], ["acme-api"]],
    ["eleven ids", Array.from({ length: 11 }, (_, n) => `p${n}`), Array.from({ length: 11 }, (_, n) => `p${n}`)],
    ["a repeated id", ["a", "a"], ["acme-api", "beta-api"]],
    ["ids that are not text", [1, 2], ["acme-api", "beta-api"]],
    ["fewer names than ids", ["a", "b", "c"], ["acme-api", "beta-api"]],
  ])("[hostile] not with %s", async (_, project_ids, projects) => {
    engine.names = {};
    engine.others = [other("same", { kind: "shared_project_name", params: { project_ids, projects }, project: null })];
    await start(A);
    await openBell();
    expect(ids()).toEqual(["same"]);
    expect(button(ACTION, inbox()!)).toBeUndefined();
  });
});

describe("[D2] saying they are different", () => {
  it("sends the ids with the CSRF token, and the line takes the place, the focus and the number", async () => {
    await start(A);
    await openBell();
    expect(badge()).toBe("3");
    await declare();
    expect(sent).toEqual([
      { body: { project_ids: ["a", "b"], workspace_id: "ws-1" }, headers: expect.objectContaining({ "X-CSRF-Token": "token-1" }), method: "POST" },
    ]);
    expect(order()).toEqual(["first", "[same]", "last"]);
    expect(text(line())).toContain("“acme-api” and “beta-api” are marked as different projects. This applies to everyone");
    expect(badge()).toBe("2");
    expect(document.activeElement).toBe(button("Undo", line()));
    expect(heard()).toBe("“acme-api” and “beta-api” are marked as different projects. This applies to everyone: nobody gets this notice anymore.");
    expect(text(listButton())).toBe("Different projects (1)");
  });

  it("is in the tab of the notice and not in the other, and is gone at the next opening", async () => {
    await start(A);
    await openBell();
    await declare();
    await openTab("Problems");
    expect(line()).toBeDefined();
    await openTab("Suggestions");
    expect(line()).toBeUndefined();
    await closeBell();
    await openBell();
    expect(order()).toEqual(["first", "last"]);
  });

  it("as the only notice, the line stays and nothing says that all is in order until the next opening", async () => {
    engine.others = [];
    await start(A);
    await openBell();
    await declare();
    expect(order()).toEqual(["[same]"]);
    expect(badge()).toBeNull();
    expect(inbox()!.textContent).not.toContain("All clear");
    await closeBell();
    await openBell();
    expect(order()).toEqual([]);
  });

  it("the spinner waits 300 ms, the button keeps its name and focus, and a second click sends nothing", async () => {
    const { answer, waits } = gate();
    instead = (method) => (method === "POST" ? waits : undefined);
    await start(A);
    await openBell();
    vi.useFakeTimers({ now: NOON, toFake: ["setTimeout", "clearTimeout"] });
    const pressed = button(ACTION, row("same"))!;
    pressed.click();
    await vi.advanceTimersByTimeAsync(290);
    flush();
    expect(pressed.getAttribute("aria-busy")).toBe("true");
    expect(row("same").querySelector("[data-spinner]")).toBeNull();
    await vi.advanceTimersByTimeAsync(20);
    flush();
    expect(row("same").querySelector("[data-spinner]")).not.toBeNull();
    pressed.click();
    await vi.advanceTimersByTimeAsync(10);
    vi.useRealTimers();
    vi.setSystemTime(NOON);
    expect(document.activeElement).toBe(pressed);
    expect(pressed.textContent).toBe(ACTION);
    answer(apply("POST", sent[0].body));
    await settle();
    expect(sent).toHaveLength(1);
    expect(line()!.querySelector("[data-spinner]")).toBeNull();
  });

  it("two clicks in the same tick send once, and the second of a double does not undo", async () => {
    await start(A);
    await openBell();
    const pressed = button(ACTION, row("same"))!;
    pressed.click();
    pressed.click();
    await settle();
    button("Undo", line())!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
    await settle();
    expect(sent.map(({ method }) => method)).toEqual(["POST"]);
    expect(line()).toBeDefined();
  });

  it("Enter held down does not repeat the click", async () => {
    await start(A);
    await openBell();
    const held = (repeat: boolean) => {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter", repeat });
      button(ACTION, row("same"))!.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(held(true)).toBe(true);
    expect(held(false)).toBe(false);
  });

  it("[concurrency] a third project with the name brings the notice back in place of the line", async () => {
    await start(A);
    await openBell();
    await declare();
    engine.names = { ...engine.names, c: "gamma-api" };
    await comeBack();
    expect(order()).toEqual(["first", "same", "last"]);
    expect(text(row("same"))).toContain("gamma-api");
    expect(inbox()!.contains(document.activeElement)).toBe(true);
    // Desfazer a segunda decisão não leva a primeira junto.
    await declare();
    expect(engine.decisions).toHaveLength(3);
    await undo();
    expect(engine.decisions.map((one) => one.ids)).toEqual([["a", "b"]]);
    expect(ids()).toContain("same");
  });

  it("[concurrency] the line and the focus do not wait for the list to be read again", async () => {
    await start(A);
    await openBell();
    const { answer, waits } = gate();
    const route = net.route!;
    net.route = (url, init) => (url.endsWith("/assistant/notices") ? waits : route(url, init));
    await declare();
    expect(order()).toEqual(["first", "[same]", "last"]);
    expect(badge()).toBe("2");
    expect(document.activeElement).toBe(button("Undo", line()));
    answer(notices());
    await settle();
    expect(order()).toEqual(["first", "[same]", "last"]);
  });

  it("[concurrency] a list asked for before the decision does not bring the notice back", async () => {
    await start(A);
    await openBell();
    const old = notices();
    const { answer, waits } = gate();
    const route = net.route!;
    let held = true;
    net.route = (url, init) => {
      if (held && url.endsWith("/assistant/notices")) {
        held = false;
        return waits;
      }
      return route(url, init);
    };
    await comeBack();
    expect(held).toBe(false);
    await declare();
    answer(old);
    await settle();
    expect(order()).toEqual(["first", "[same]", "last"]);
    expect(badge()).toBe("2");
  });
});

describe("[F1] Undo takes back only what the click made", () => {
  const byBob = (...pair: [string, string]): Decision => ({ at: "2026-12-20T15:00:00Z", by: "bob", ids: pair });
  const three = () => (engine.names = { a: "acme-api", b: "beta-api", c: "gamma-api" });
  /** Só o par de `bob` sobra, com o autor e a hora dele. */
  const expectOnlyBobs = () => expect(engine.decisions).toEqual([byBob("a", "b")]);
  const failing = (status = 503) => json({ code: "unavailable", error: "file" }, status);
  const expectNoUndo = () => {
    expect(button("Undo", line())).toBeUndefined();
    expect(text(line())).toContain("are marked as different projects. This applies to everyone");
  };

  it("someone decided while the panel was open: the line says it was already so, and leads to the list", async () => {
    await start(A);
    await openBell();
    engine.decisions = [byBob("a", "b")];
    await declare();
    expect(order()).toEqual(["first", "[same]", "last"]);
    expect(text(line())).toContain("“acme-api” and “beta-api” were already marked as different projects. Nothing changed.");
    expect(heard()).toContain("were already marked as different projects");
    expect(button("Undo", line())).toBeUndefined();
    const see = button("Different projects (1)", line())!;
    expect(document.activeElement).toBe(see);
    await click(see);
    expect(text(pairRows()[0])).toContain("Marked by “bob”");
    expect(document.activeElement).toBe(button("Back to the notifications", inbox()!));
    expectOnlyBobs();
  });

  it("already decided when the panel opened, with the notice still on the screen: the same", async () => {
    await start(A);
    engine.decisions = [byBob("a", "b")];
    await openBell();
    await declare();
    expect(text(line())).toContain("were already marked");
    expect(button("Undo", line())).toBeUndefined();
    expectOnlyBobs();
  });

  it("three projects, and someone decides two of them with the panel open: their pair stays", async () => {
    three();
    await start(A);
    await openBell();
    engine.decisions = [byBob("a", "b")];
    await declare();
    expect(engine.decisions).toHaveLength(3);
    await undo();
    expectOnlyBobs();
    expect(ids()).toContain("same");
  });

  it("three projects, two decided before, and the list of the opening fails: their pair stays", async () => {
    three();
    engine.decisions = [byBob("a", "b")];
    instead = (method) => (method === "GET" ? failing() : undefined);
    await start(A);
    await openBell();
    instead = () => undefined;
    await declare();
    await undo();
    expectOnlyBobs();
  });

  it("three projects, saved with the answer lost, opened again, repeated and undone: their pair stays, and ours leave", async () => {
    three();
    engine.decisions = [byBob("a", "b")];
    await start(A);
    await openBell();
    instead = (method) => {
      if (method !== "POST") return undefined;
      apply("POST", sent.at(-1)!.body);
      return Promise.reject(new TypeError("network"));
    };
    await declare();
    expect(engine.decisions).toHaveLength(3);
    instead = () => undefined;
    await closeBell();
    await openBell();
    await declare();
    await undo();
    expectOnlyBobs();
  });

  it("three projects, two decided before and read: their pair stays", async () => {
    three();
    engine.decisions = [byBob("a", "b")];
    await start(A);
    await openBell();
    await declare();
    await undo();
    expectOnlyBobs();
    expect(sent.filter(({ method }) => method === "DELETE").map(({ body }) => body.project_ids)).toEqual([["a", "c"], ["b", "c"]]);
  });

  it("a click before the list of the opening arrives, which is older: their pair stays", async () => {
    three();
    engine.decisions = [byBob("a", "b")];
    const { answer, waits } = gate();
    let first = true;
    instead = (method) => {
      if (method !== "GET" || !first) return undefined;
      first = false;
      return waits;
    };
    await start(A);
    await openBell();
    await declare();
    answer(json({ decisions: [] }));
    await settle();
    expect(text(listButton()), "the older list does not count").toBe("Different projects (3)");
    await undo();
    expectOnlyBobs();
  });

  it("someone decides between the reading and the saving: no Undo, and nothing of theirs is taken", async () => {
    three();
    await start(A);
    await openBell();
    instead = (method) => {
      if (method === "POST") engine.decisions = [byBob("a", "b")];
      return undefined;
    };
    await declare();
    expectNoUndo();
    expect(button("Different projects (3)", line())).toBeDefined();
    expect(inbox()!.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(inbox());
  });

  it("the list cannot be read before saving: it is saved, without Undo", async () => {
    await start(A);
    await openBell();
    instead = (method) => (method === "GET" ? failing() : undefined);
    await declare();
    expect(engine.decisions).toHaveLength(1);
    expectNoUndo();
    expect(line()!.querySelector("button"), "nor a way to a list that is not known").toBeNull();
    expect(line()!.contains(document.activeElement), "the focus is on the sentence").toBe(true);
  });

  it("nor when the answer was lost after a list that could not be read", async () => {
    await start(A);
    await openBell();
    instead = (method) => {
      if (method === "GET") return failing();
      if (method === "POST") apply("POST", sent.at(-1)!.body);
      return Promise.reject(new TypeError("network"));
    };
    await declare();
    instead = () => undefined;
    await declare();
    expectNoUndo();
  });

  it("a refusal saved nothing: the next click, with the list read, has its Undo", async () => {
    await start(A);
    await openBell();
    instead = () => failing();
    await declare();
    expect(problem()).toContain("cannot read or save");
    instead = () => undefined;
    await declare();
    expect(button("Undo", line())).toBeDefined();
  });

  it("the answer lost before it was saved, and someone decides then: it is theirs", async () => {
    await start(A);
    await openBell();
    instead = (method) => (method === "POST" ? Promise.reject(new TypeError("network")) : undefined);
    await declare();
    instead = () => undefined;
    engine.decisions = [byBob("a", "b")];
    await declare();
    expect(text(line())).toContain("were already marked");
    expect(button("Undo", line())).toBeUndefined();
    expectOnlyBobs();
  });

  it("someone undoes ours and marks it again before our Undo: it is theirs now, and the line says so", async () => {
    await start(A);
    await openBell();
    await declare();
    engine.decisions = [byBob("a", "b")];
    await undo();
    expect(sent.map(({ method }) => method)).toEqual(["POST"]);
    expect(text(line())).toContain("were already marked");
    expect(heard()).toContain("were already marked");
    expect(document.activeElement).toBe(button("Different projects (1)", line()));
    expectOnlyBobs();
  });

  it.each([null, "operator"])("a server without users: what is recorded as of %s is ours", async (by) => {
    await become({ ...root, role: null, username: null, via: "anonymous", capabilities: { ...root.capabilities, user_management: false } });
    await start(A);
    await openBell();
    await declare();
    engine.decisions = engine.decisions.map((one) => ({ ...one, by }));
    await undo();
    expect(engine.decisions).toEqual([]);
    expect(ids()).toContain("same");
  });

  it("the list of notices that never answers does not hold Undo, which is saved", async () => {
    await start(A);
    await openBell();
    await declare();
    const route = net.route!;
    net.route = (url, init) => (url.endsWith("/assistant/notices") ? new Promise(() => undefined) : route(url, init));
    vi.useFakeTimers({ now: NOON, toFake: ["setTimeout", "clearTimeout"] });
    button("Undo", line())!.click();
    await vi.advanceTimersByTimeAsync(31_000);
    flush();
    vi.useRealTimers();
    vi.setSystemTime(NOON);
    await settle();
    expect(engine.decisions).toEqual([]);
    expect(line()).toBeUndefined();
    expect(heard()).toContain("Undone.");
  });
});

describe("[D3] taking it back", () => {
  it("from the line: the notice returns with the focus on its action, and it is said", async () => {
    await start(A);
    await openBell();
    await declare();
    await undo();
    expect(sent.map(({ body, method }) => [method, body.project_ids])).toEqual([["POST", ["a", "b"]], ["DELETE", ["a", "b"]]]);
    expect(sent[1].headers["X-CSRF-Token"]).toBe("token-1");
    expect(line()).toBeUndefined();
    expect(ids()).toContain("same");
    expect(badge()).toBe("3");
    expect(document.activeElement).toBe(button(ACTION, row("same")));
    expect(heard()).toBe("Undone. “acme-api” and “beta-api” are no longer marked as different projects.");
    expect(listButton()).toBeNull();
  });

  it("from the list: names, workspace, who and when; each pair by itself, and the focus goes on", async () => {
    engine.names = { a: "acme-api", b: "beta-api", c: "<b>gamma</b>" };
    engine.decisions = [
      { at: "2026-12-26T15:04:05Z", by: "root", ids: ["a", "b"] },
      { at: "2026-12-25T15:04:05Z", by: null, ids: ["a", "c"] },
      { at: "2026-12-24T15:04:05Z", by: "bob", ids: ["b", "c"] },
    ];
    await start(A);
    await openBell();
    expect(ids()).not.toContain("same");
    expect(text(listButton())).toBe("Different projects (3)");
    await openList();
    expect(document.activeElement).toBe(button("Back to the notifications", inbox()!));
    expect(document.getElementById(inbox()!.getAttribute("aria-labelledby")!)?.textContent).toBe("Different projects");
    expect(pairRows().map((one) => text(one.querySelector("p")))).toEqual(["acme-api · beta-api", "acme-api · <b>gamma</b>", "beta-api · <b>gamma</b>"]);
    expect(text(pairRows()[0])).toMatch(/default · Marked by “root” on .*2026/);
    expect(text(pairRows()[1])).toMatch(/Marked on .*2026.*, no record of who did it/);
    expect(inbox()!.querySelector("b")).toBeNull();

    await click(button("Undo", pairRows()[1])!);
    expect(sent.at(-1)).toMatchObject({ body: { project_ids: ["a", "c"], workspace_id: "ws-1" }, method: "DELETE" });
    expect(pairRows()).toHaveLength(2);
    expect(document.activeElement).toBe(button("Undo", pairRows()[1]));
    expect(heard()).toContain("Undone. “acme-api” and “<b>gamma</b>”");
    await click(button("Undo", pairRows()[1])!);
    expect(document.activeElement, "the last one gives it to the one before").toBe(button("Undo", pairRows()[0]));
    await click(button("Undo", pairRows()[0])!);
    expect(inbox()!.textContent).toContain("No projects are marked as different.");
    expect(document.activeElement).toBe(button("Back to the notifications", inbox()!));
    await click(button("Back to the notifications", inbox()!)!);
    expect(ids()).toContain("same");
    expect(listButton()).toBeNull();
    expect(inbox()!.contains(document.activeElement)).toBe(true);
  });

  it("Back returns the focus to the button that opened the list, and the panel always opens in the notices", async () => {
    engine.decisions = [{ at: "2026-12-26T15:04:05Z", by: "root", ids: ["a", "b"] }];
    await start(A);
    await openBell();
    await openList();
    await click(button("Back to the notifications", inbox()!)!);
    expect(document.activeElement).toBe(listButton());
    await openList();
    await closeBell();
    await openBell();
    expect(order()).toEqual(["first", "last"]);
  });

  it("undone in the list, the line of the same projects does not stay", async () => {
    await start(A);
    await openBell();
    await declare();
    await openList();
    await click(button("Undo", pairRows()[0])!);
    await click(button("Back to the notifications", inbox()!)!);
    expect(line()).toBeUndefined();
    expect(ids()).toContain("same");
  });

  it("nor when the notices cannot be read after that", async () => {
    await start(A);
    await openBell();
    await declare();
    await openList();
    const route = net.route!;
    net.route = (url, init) => (url.endsWith("/assistant/notices") ? json({ error: "x" }, 500) : route(url, init));
    await click(button("Undo", pairRows()[0])!);
    await click(button("Back to the notifications", inbox()!)!);
    expect(line()).toBeUndefined();
    expect(inbox()!.querySelector('[role="alert"]')).not.toBeNull();
  });
});

describe("[D4] when it fails", () => {
  const SESSION = "Your session ended. Sign in again and repeat this.";
  const LOST = "The server did not answer, and the change may or may not have been saved. It is safe to try again.";
  it.each<[string, () => Promise<Response> | Response, string]>([
    ["400", () => json({ error: "bad" }, 400), "The server could not save this. Try again."],
    ["401", () => json({ error: "no session" }, 401), SESSION],
    ["403", () => new Response("cross-origin", { status: 403 }), "Your account may not do this. Only an administrator can."],
    ["404", () => json({ error: "project not found" }, 404), "One of these projects no longer exists, or you no longer have access to it."],
    ["409", () => json({ error: "too many" }, 409), "The server already keeps as many of these decisions as it can. Undo one in “Different projects” and try again."],
    ["503", () => json({ code: "unavailable", error: "file" }, 503), "The server cannot read or save these decisions right now. Try again later."],
    ["no answer", () => Promise.reject(new TypeError("network")), LOST],
    ["no answer in time", () => Promise.reject(new DOMException("late", "TimeoutError")), LOST],
    ["an answer that cannot be read", () => new Response("{", { status: 200 }), LOST],
  ])("%s has its own sentence, the notice stays with the focus, and trying again works", async (_, answer, sentence) => {
    instead = (method) => (method === "POST" ? answer() : undefined);
    await start(A);
    await openBell();
    await declare();
    expect(problem()).toBe(sentence);
    expect(heard()).toBe(sentence);
    expect(order()).toEqual(["first", "same", "last"]);
    expect(badge()).toBe("3");
    expect(document.activeElement).toBe(button(ACTION, row("same")));
    instead = () => undefined;
    await declare();
    expect(problem()).toBeNull();
    expect(order()).toEqual(["first", "[same]", "last"]);
  });

  it("the session that ended is seen before anything is sent", async () => {
    await start(A);
    await openBell();
    net.me = null;
    await declare();
    expect(problem()).toBe(SESSION);
    expect(sent).toEqual([]);
    expect(ids()).toContain("same");
  });

  it("an answer lost after it was saved: trying again and undoing leave it as it was", async () => {
    await start(A);
    await openBell();
    instead = (method) => {
      if (method !== "POST") return undefined;
      apply("POST", sent.at(-1)!.body);
      return Promise.reject(new TypeError("network"));
    };
    await declare();
    expect(problem()).toBe(LOST);
    instead = () => undefined;
    await declare();
    expect(engine.decisions).toHaveLength(1);
    await undo();
    expect(engine.decisions).toEqual([]);
    expect(ids()).toContain("same");
  });

  it("an undo that fails keeps the line, or the pair in the list, with the sentence", async () => {
    await start(A);
    await openBell();
    await declare();
    instead = (method) => (method === "DELETE" ? json({ code: "unavailable", error: "file" }, 503) : undefined);
    await undo();
    expect(text(line())).toContain("cannot read or save");
    expect(document.activeElement).toBe(button("Undo", line()));
    await openList();
    await click(button("Undo", pairRows()[0])!);
    expect(text(pairRows()[0])).toContain("cannot read or save");
    expect(document.activeElement).toBe(button("Undo", pairRows()[0]));
    expect(engine.decisions).toHaveLength(1);
  });

  it("a list of decisions that is out of contract is not shown", async () => {
    instead = (method) => (method === "GET" ? json({ decisions: [{ project_ids: ["a", "b"] }] }) : undefined);
    await start(A);
    await openBell();
    expect(ids()).toContain("same");
    expect(listButton()).toBeNull();
  });
});

describe("[D5] in the middle of it", () => {
  it("the panel closed: it is saved, the focus is not taken, and the next opening has no line", async () => {
    const { answer, waits } = gate();
    instead = (method) => (method === "POST" ? waits : undefined);
    await start(A);
    await openBell();
    await declare();
    await closeBell();
    const focus = document.activeElement;
    answer(apply("POST", sent[0].body));
    await settle();
    expect(document.activeElement).toBe(focus);
    expect(badge()).toBe("2");
    await openBell();
    expect(order()).toEqual(["first", "last"]);
    expect(text(listButton())).toBe("Different projects (1)");
  });

  it.each([
    ["closed", async () => closeBell()],
    ["back in the notices", async () => click(button("Back to the notifications", inbox()!)!)],
  ])("[F4] an Undo of the list that fails with the panel %s is on the pair when the list is seen, once", async (_, leave) => {
    engine.decisions = [{ at: "2026-12-26T15:04:05Z", by: "root", ids: ["a", "b"] }];
    const { answer, waits } = gate();
    instead = (method) => (method === "DELETE" ? waits : undefined);
    await start(A);
    await openBell();
    await openList();
    await click(button("Undo", pairRows()[0])!);
    await leave();
    answer(json({ code: "unavailable", error: "file" }, 503));
    await settle();
    if (inbox()) await closeBell();
    await openBell();
    await openList();
    expect(text(pairRows()[0])).toContain("cannot read or save");
    await closeBell();
    await openBell();
    await openList();
    expect(pairRows()).toHaveLength(1);
    expect(problem()).toBeNull();
  });

  it("closed and it fails: the next opening says it, once", async () => {
    const { answer, waits } = gate();
    instead = (method) => (method === "POST" ? waits : undefined);
    await start(A);
    await openBell();
    await declare();
    await closeBell();
    answer(json({ code: "unavailable", error: "file" }, 503));
    await settle();
    await openBell();
    expect(problem()).toContain("cannot read or save");
    await closeBell();
    await openBell();
    expect(problem()).toBeNull();
  });

  it("the person who went to another button stays there", async () => {
    const { answer, waits } = gate();
    instead = (method) => (method === "POST" ? waits : undefined);
    await start(A);
    await openBell();
    await declare();
    const elsewhere = button("Mark as read", row("last"))!;
    elsewhere.focus();
    answer(apply("POST", sent[0].body));
    await settle();
    expect(line()).toBeDefined();
    expect(document.activeElement).toBe(elsewhere);
  });

  it("another person signs in: they see no line, no sentence and no decision of the one before", async () => {
    const { answer, waits } = gate();
    instead = (method) => (method === "POST" ? waits : undefined);
    await start(A);
    await openBell();
    await declare();
    await become(bob);
    if (!inbox()) await openBell();
    expect(button(ACTION, row("same"))!.getAttribute("aria-busy")).toBeNull();
    expect(line()).toBeUndefined();
    expect(heard()).toBe("");
    instead = () => undefined;
    await declare();
    expect(line(), "the lock of the other does not hold them").toBeDefined();
    const before = heard();
    answer(json({ code: "unavailable", error: "file" }, 503));
    await settle();
    expect(problem()).toBeNull();
    expect(line()).toBeDefined();
    expect(heard()).toBe(before);
  });

  it("[F2] the same person who may no longer decide does not keep the list", async () => {
    const anonymous = (admin: boolean): AuthMe => ({ ...root, capabilities: { admin, normal_read: true, normal_write: true, user_management: false }, role: null, username: null, via: "anonymous" });
    engine.decisions = [{ at: "2026-12-26T15:04:05Z", by: null, ids: ["a", "b"] }];
    await become(anonymous(true));
    await start(A);
    await openBell();
    await openList();
    expect(pairRows()).toHaveLength(1);
    await become(anonymous(false));
    expect(inbox(), "the panel stays").not.toBeNull();
    expect(pairRows()).toEqual([]);
    expect(order()).toEqual(["first", "last"]);
    expect(listButton()).toBeNull();
  });

  it("another account signed in in another tab: nothing is written in its name", async () => {
    await start(A);
    await openBell();
    net.me = bob;
    await declare();
    expect(sent).toEqual([]);
    expect(bell()).not.toBeNull();
  });
});

it("follows the language", async () => {
  await start(A);
  switchLocale("pt-BR");
  await openBell();
  await click(button("São projetos diferentes", row("same"))!);
  expect(text(line())).toContain("“acme-api” e “beta-api” estão marcados como projetos diferentes. Vale para todos");
  expect(text(listButton())).toBe("Projetos diferentes (1)");
  key(inbox()!, "Escape");
});
