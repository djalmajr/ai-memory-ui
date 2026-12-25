import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ask,
  bob,
  button,
  card,
  composer,
  draft,
  host,
  json,
  key,
  net,
  open,
  root,
  router,
  setUpApp,
  settle,
  start,
  tearDownApp,
  writeInAlpha,
} from "~/components/assistant-app.testkit";
import { applyServerIdentity, authMe, refreshTier, type AuthMe } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";

// The person on the page changes while the screen waits for the server. The app,
// the router and the cache are the real ones. The list of workspaces carries the
// name of who asked for it, so an answer that reached the wrong person shows.

const carol: AuthMe = { ...root, username: "carol", name: "Carol" };

interface Held {
  answer: (response: Response) => void;
  asker: string | undefined;
}
let held: Held[];
/** The other reads of the page, the assistant's included, when they stop too. */
let silent: number | undefined;
let holding: boolean;
let halts: unknown[];

const listOf = (name: string | undefined) =>
  json([{ last_updated: null, page_count: 1, project_count: 1, workspace_name: `list-of-${name}` }]);
const shows = (name: string) => host.textContent!.includes(`list-of-${name}`);
const cached = () => JSON.stringify(queryClient.getQueriesData({}));
const asked = () => net.calls.filter(({ url }) => url.endsWith("/api/v1/workspaces")).length;
const username = () => host.querySelector<HTMLInputElement>('[data-testid="login-username"]');

/** Late answers of everyone who left: none may show or reach the cache. */
async function answerLate(): Promise<void> {
  for (const { answer, asker } of held.splice(0)) answer(listOf(asker));
  await settle();
}

async function logIn(me: AuthMe): Promise<void> {
  await vi.waitFor(() => {
    flush();
    expect(username()).not.toBeNull();
  });
  net.me = me;
  const type = (id: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  type("login-username", me.username!);
  type("login-password", "secret");
  await settle(2);
  host.querySelector<HTMLButtonElement>('[data-testid="login-submit"]')!.click();
  await settle(30);
  expect(authMe()?.username).toBe(me.username);
  await router.navigate({ to: "/workspaces" });
  await settle();
}

async function seesOwnList(name: string): Promise<void> {
  await vi.waitFor(() => {
    flush();
    expect(shows(name)).toBe(true);
  });
}

/** `refetch`: a list on the screen being read again. `first load`: nothing yet. */
const PHASES = ["refetch", "first load"] as const;

async function waiting(phase: (typeof PHASES)[number], ready?: () => Promise<void>): Promise<void> {
  holding = phase === "first load";
  await start("/workspaces");
  await ready?.();
  if (phase === "refetch") {
    await seesOwnList("root");
    holding = true;
    silent = 0;
    void queryClient.invalidateQueries();
    await settle();
    expect(silent, "the assistant reads its state again too").toBeGreaterThan(0);
  }
  expect(held, "a request with no answer yet").toHaveLength(1);
}

const typed = async () => {
  await open();
  draft("hello");
};
const withCard = async () => {
  await open();
  const turn = await ask("write");
  turn.push("proposal", writeInAlpha);
  turn.push("done");
  await settle();
};
const send = () => void key(composer(), "Enter");

beforeEach(() => {
  held = [];
  silent = undefined;
  holding = false;
  halts = [];
  setUpApp();
  // Solid hands here the error that stops the page.
  vi.stubGlobal("reportError", (error: unknown) => halts.push(error));
  net.route = (url) => {
    if (url.endsWith("/auth/login")) return json(net.me);
    if (!url.endsWith("/api/v1/workspaces")) {
      if (silent === undefined || !holding || !/\/api\/v1\/(?!assistant\/(notices|turn))/.test(url)) return undefined;
      silent += 1;
      return new Promise(() => {});
    }
    const asker = net.me?.username ?? undefined;
    return holding ? new Promise((answer) => held.push({ answer, asker })) : listOf(asker);
  };
});
afterEach(tearDownApp);

const leaving: Array<[string, (() => Promise<void>) | undefined, () => Promise<void> | void]> = [
  [
    "signing out by the menu",
    undefined,
    async () => {
      host.querySelector<HTMLButtonElement>("header button:last-of-type[aria-haspopup]")!.click();
      await settle(3);
      const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((one) =>
        one.textContent?.includes("Sign out"),
      );
      item!.click();
    },
  ],
  [
    "a 401 to the question",
    typed,
    () => {
      const before = net.route!;
      net.route = (url, init) => (url.endsWith("/assistant/turn") ? json({}, 401) : before(url, init));
      send();
    },
  ],
  [
    "a question with the session gone",
    typed,
    () => {
      net.me = null;
      send();
    },
  ],
  [
    "a card with the session gone",
    withCard,
    () => {
      net.me = null;
      button("Confirm", card())!.click();
    },
  ],
  [
    "a check of the session that fails",
    undefined,
    async () => {
      const before = net.route!;
      net.route = (url, init) => (url.endsWith("/auth/me") ? json({}, 500) : before(url, init));
      await refreshTier();
      net.route = before;
    },
  ],
];

describe.each(PHASES)("during a %s that is never answered", (phase) => {
  it.each(leaving)("%s: the page goes to the login, and the next person gets in", async (_name, ready, leave) => {
    await waiting(phase, ready);
    const before = asked();
    await leave();
    await settle(30);
    expect(router.latestLocation.pathname).toBe("/login");
    expect(username(), "the login is on the page").not.toBeNull();
    expect(shows("root")).toBe(false);
    expect(asked(), "nobody asks without a session").toBe(before);
    expect(cached()).not.toContain("list-of-root");

    holding = false;
    await logIn(bob);
    await seesOwnList("bob");
    await answerLate();
    expect(shows("bob")).toBe(true);
    expect(shows("root")).toBe(false);
    expect(cached()).not.toContain("list-of-root");
    expect(halts).toEqual([]);
  });

  it.each<[string, (() => Promise<void>) | undefined, () => void]>([
    ["the server says so", undefined, () => void applyServerIdentity(bob)],
    ["a question finds out", typed, send],
    ["a card finds out", withCard, () => button("Confirm", card())!.click()],
  ])("another person in the same tab, %s: the old list goes at once", async (_name, ready, change) => {
    await waiting(phase, ready);
    net.me = bob;
    change();
    await settle(30);
    expect(authMe()?.username).toBe("bob");
    expect(shows("root")).toBe(false);
    expect(held.map(({ asker }) => asker), "asked again, as the new person").toEqual(["root", "bob"]);

    held.shift()!.answer(listOf("root"));
    await settle();
    expect(shows("root")).toBe(false);
    expect(cached()).not.toContain("list-of-root");
    await answerLate();
    await seesOwnList("bob");
    expect(halts).toEqual([]);
  });

  it("two changes in a row: only the last person's list shows", async () => {
    await waiting(phase);
    net.me = bob;
    applyServerIdentity(bob);
    await settle();
    net.me = carol;
    applyServerIdentity(carol);
    await settle();
    expect(held.map(({ asker }) => asker)).toEqual(["root", "bob", "carol"]);
    const last = held.pop()!;
    await answerLate();
    expect(shows("root") || shows("bob")).toBe(false);
    expect(cached()).not.toContain("list-of-");
    last.answer(listOf("carol"));
    await seesOwnList("carol");
    expect(halts).toEqual([]);
  });

  it("two changes in the same instant: the page stays alive", async () => {
    await waiting(phase);
    net.me = bob;
    applyServerIdentity(null);
    applyServerIdentity(bob);
    await settle(30);
    holding = false;
    await router.navigate({ to: "/workspaces" });
    await settle();
    await seesOwnList("bob");
    await answerLate();
    expect(shows("root")).toBe(false);
    expect(cached()).not.toContain("list-of-root");
    expect(halts).toEqual([]);
  });
});

it("a 401 to a read keeps the person on the page, and signing out still works", async () => {
  await waiting("refetch");
  const refuse = () => held.splice(0)[0]!.answer(json({ error: "unauthorized" }, 401));
  const askedAgain = () => vi.waitFor(() => expect(held).toHaveLength(1), { timeout: 5000 });
  refuse();
  // The query tries once more before it gives up.
  await askedAgain();
  refuse();
  await settle();
  expect(shows("root")).toBe(false);
  expect(authMe()?.username).toBe("root");
  void queryClient.invalidateQueries({ queryKey: ["api", "workspaces"] });
  await askedAgain();
  await leaving[0]![2]();
  await settle(30);
  holding = false;
  await logIn(bob);
  await seesOwnList("bob");
  expect(halts).toEqual([]);
});

it("a request that starts while the server is still signing out does not stop the page", async () => {
  await start("/workspaces");
  await seesOwnList("root");
  let signedOut!: () => void;
  const before = net.route!;
  net.route = (url, init) =>
    url.endsWith("/auth/logout")
      ? new Promise((resolve) => (signedOut = () => resolve(json({}))))
      : before(url, init);
  await leaving[0]![2]();
  await settle();
  holding = true;
  void queryClient.invalidateQueries({ queryKey: ["api", "workspaces"] });
  await settle();
  expect(held).toHaveLength(1);
  signedOut();
  await settle(30);
  expect(username()).not.toBeNull();
  holding = false;
  await logIn(bob);
  await answerLate();
  await seesOwnList("bob");
  expect(shows("root")).toBe(false);
  expect(cached()).not.toContain("list-of-root");
  expect(halts).toEqual([]);
});
