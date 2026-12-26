import { QueryClientProvider } from "@tanstack/solid-query";
import { RouterProvider, createMemoryHistory } from "@tanstack/solid-router";
import { render } from "@solidjs/web";
import MarkdownIt from "markdown-it";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { caseMarkdown, describeCase } from "~/lib/assistant-case-text";
import { parseCase } from "~/lib/assistant-cases";
import { applyServerIdentity, signOut, type AuthMe } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";
import { createAppRouter } from "~/router";

// A tela inteira, com o roteador, o cache e a sessão de verdade. Só o servidor é falso.

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function () {};
Element.prototype.getAnimations ??= () => [];
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= () => [];
HTMLElement.prototype.showPopover ??= function () {
  this.removeAttribute("popover");
};
HTMLElement.prototype.hidePopover ??= function () {};
Element.prototype.checkVisibility ??= () => true;

const person = (username: string, role: "root" | "user"): AuthMe => ({
  capabilities: { admin: role === "root", normal_read: true, normal_write: true, user_management: role === "root" },
  must_change_password: false,
  name: username,
  role,
  username,
  via: "session",
});
const alice = person("alice", "user");
const bob = person("bob", "user");
const admin = person("admin", "root");

type Json = Record<string, unknown>;

const summary = (id: string, extra: Json = {}): Json => ({
  admission_wait_ms: 12,
  analyzed_at: null,
  asker: "alice",
  at: "2026-12-23T03:12:44.120551Z",
  duration_ms: 14_210,
  id,
  model: "a-model",
  model_ms: 13_650,
  project: "scratch",
  reasons: ["step_cut", "not_found"],
  version: "3.9.0",
  workspace: "default",
  ...extra,
});

const written = (extra: Json = {}): Json => ({
  answer: "I did not find the date.",
  asker: "alice",
  conversation: [{ images: 0, role: "user", text: "an earlier question" }],
  error: null,
  mentions: [],
  pages_read: ["default/scratch/notes/topic.md", "default/scratch/notes/gone.md"],
  project: "scratch",
  question: { images: 0, role: "user", text: "when did it change?" },
  steps: [
    {
      arguments: null,
      duration_ms: 9_120,
      end: "cut",
      error_class: "truncated-response",
      input_tokens: null,
      kind: "model",
      name: "step",
      output_tokens: 2_000,
      written: '{"missing": ["the date',
    },
    {
      arguments: '{"path":"notes/topic.md"}',
      duration_ms: 4,
      end: "ok",
      error_class: null,
      input_tokens: null,
      kind: "tool",
      name: "read_page",
      output_tokens: null,
      written: null,
    },
  ],
  truncated: false,
  workspace: "default",
  ...extra,
});

const detail = (id: string, text: Json = {}, extra: Json = {}): Json => ({ ...summary(id, extra), case: written(text) });
const erased = (id: string): Json => ({
  ...summary(id, { analyzed_at: "2026-12-24T10:00:00Z", asker: null, project: null, workspace: null }),
  case: null,
});

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" }, status });
/** O que um engine sem a rota responde quando a tela fica na raiz. */
const page = () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
const refused = (status: number, code?: string) => json({ code, error: "refused" }, status);

type Answer = () => Promise<Response> | Response;

const server = {
  /** Os pedidos aos casos, na ordem: `GET ?limit=50`, `POST /c1/analyzed`. */
  asked: [] as string[],
  list: (() => json({ cases: [], next_cursor: null })) as (search: URLSearchParams) => Promise<Response> | Response,
  mark: (() => refused(404)) as (id: string) => Promise<Response> | Response,
  me: alice as AuthMe | null,
  one: {} as Record<string, Answer>,
};

beforeEach(() => {
  server.asked = [];
  server.list = () => json({ cases: [], next_cursor: null });
  server.mark = () => refused(404);
  server.me = alice;
  server.one = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const [, path] = url.pathname.split("/assistant/cases");
      if (path !== undefined) {
        server.asked.push(`${init?.method ?? "GET"} ${path}${url.search}`);
        if (path === "") return server.list(url.searchParams);
        const [, id = "", action] = path.split("/");
        return action === "analyzed" ? server.mark(id) : (server.one[id]?.() ?? refused(404));
      }
      if (url.pathname.endsWith("/auth/me")) return server.me ? json(server.me) : refused(401);
      if (url.pathname.endsWith("/projects/scratch/pages")) return json([{ path: "notes/topic.md", title: "Topic" }]);
      if (url.pathname.includes("/assistant/")) return refused(404);
      return json([]);
    }),
  );
  queryClient.mount();
});

let close: (() => void) | undefined;
afterEach(() => {
  close?.();
  close = undefined;
  queryClient.unmount();
  queryClient.clear();
  applyServerIdentity(null);
  flush();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function open(path: string, me: AuthMe = alice) {
  server.me = me;
  applyServerIdentity(me);
  flush();
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [path] }) });
  await router.load();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    ),
    host,
  );
  close = () => {
    dispose();
    router.dispose();
  };
  return router;
}

const body = () => document.body.textContent ?? "";
const see = (text: string) => vi.waitFor(() => expect(body()).toContain(text));
const part = (name: string) => document.querySelector<HTMLElement>(`[data-case-section="${name}"]`);
const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (one) => one.textContent?.trim() === name || one.getAttribute("aria-label") === name,
  );
const press = (name: string) => {
  const found = button(name);
  if (!found) throw new Error(`no button ${name}`);
  found.click();
};
const menuItem = () => document.querySelector('[data-sidebar="menu"] a[href="/assistant-cases"]');
const group = (item: Element | null) => item?.closest('[data-sidebar="group"]')?.textContent ?? "";
const settle = async () => {
  for (let index = 0; index < 20; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    flush();
  }
};
const comeBackToTheTab = () => {
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("visibilitychange"));
};

describe("assistant-review-a-case: the list", () => {
  it("shows the cases in the order of the server, with the person only for an administrator", async () => {
    server.list = () =>
      json({
        cases: [summary("c2", { analyzed_at: "2026-12-24T10:00:00Z", project: null, workspace: null }), summary("c1")],
        next_cursor: null,
      });
    await open("/assistant-cases");
    await see("default/scratch");
    const links = [...document.querySelectorAll('tbody a[href^="/assistant-cases/"]')];
    expect(links.map((one) => one.getAttribute("href"))).toEqual(["/assistant-cases/c2", "/assistant-cases/c1"]);
    const headers = () => [...document.querySelectorAll("th")].map((one) => one.textContent);
    expect(headers()).toEqual(["When", "Reasons", "Project", "Duration", "Status"]);
    const [first, second] = [...document.querySelectorAll("tbody tr")].map((row) => row.textContent);
    expect(first).toContain("Reviewed");
    expect(second).toContain("To review");
    expect(second).toContain("Cut short");
    expect(second).toContain("14 s");
    // Sem coluna que ordene uma página só, não há botão de ordenar nem busca.
    expect(button("Sort")).toBeUndefined();
    expect(document.querySelector('[role="toolbar"] input')).toBeNull();
    expect(document.querySelector('[data-testid="cases-today"]')).toBeNull();

    applyServerIdentity(admin);
    await vi.waitFor(() => expect(headers()).toContain("Person"));
  });

  it("walks the pages by the cursor, keeps it in the address and comes back to the same page from a case", async () => {
    server.list = (search) => {
      const cursor = search.get("cursor");
      if (cursor === null) return json({ cases: [summary("c3")], next_cursor: "30.c3" });
      if (cursor === "30.c3") return json({ cases: [summary("c2")], next_cursor: "20.c2" });
      return json({ cases: [summary("c1")], next_cursor: null });
    };
    server.one.c1 = () => json(detail("c1"));
    const router = await open("/assistant-cases");
    const row = (id: string) => document.querySelector<HTMLAnchorElement>(`tbody a[href^="/assistant-cases/${id}"]`);
    await vi.waitFor(() => expect(row("c3")).not.toBeNull());
    expect(body()).toContain("Page 1");
    expect(button("Previous page")!.disabled).toBe(true);
    // Um clique duplo não pula uma página.
    press("Next page");
    press("Next page");
    await vi.waitFor(() => expect(row("c2")).not.toBeNull());
    expect(body()).toContain("Page 2");
    press("Next page");
    await vi.waitFor(() => expect(row("c1")).not.toBeNull());
    expect(body()).toContain("Page 3");
    expect(button("Next page")!.disabled).toBe(true);
    const there = router.latestLocation.href;

    row("c1")!.click();
    await see("when did it change?");
    [...document.querySelectorAll<HTMLAnchorElement>("nav a")].find((one) => one.textContent === "Assistant cases" && one.href.includes("after"))!.click();
    await vi.waitFor(() => expect(row("c1")).not.toBeNull());
    expect(router.latestLocation.href).toBe(there);

    press("Previous page");
    await vi.waitFor(() => expect(row("c2")).not.toBeNull());
    press("Previous page");
    await vi.waitFor(() => expect(row("c3")).not.toBeNull());
    expect(router.latestLocation.href).toBe("/assistant-cases");
  });

  it.each([
    ["disabled", () => refused(503, "disabled"), "Cases are turned off", false],
    ["an engine without the route", () => refused(404), "Cases are turned off", false],
    ["the page of the screen in place of the route", () => page(), "Cases are turned off", false],
    ["unavailable", () => refused(503, "unavailable"), "Cases are unavailable now", true],
    ["no permission", () => refused(403), "No permission", false],
    ["another failure", () => refused(500), "The server did not answer as expected", true],
    ["an answer out of contract", () => json({ cases: [{ id: 7 }], next_cursor: null }), "The server did not answer as expected", true],
  ])("%s has its own message", async (_name, answer, message, retries) => {
    server.list = answer;
    await open("/assistant-cases");
    await see(message);
    expect(button("Try again") !== undefined).toBe(retries);
    expect(document.querySelector("table")).toBeNull();
  });

  it("a cursor that the server does not know offers the first page, which opens", async () => {
    server.list = (search) => (search.has("cursor") ? refused(400) : json({ cases: [summary("c1")], next_cursor: null }));
    const router = await open("/assistant-cases?after=broken");
    await see("This page of the list does not open");
    expect(button("Try again")).toBeUndefined();
    press("Go to the first page");
    await see("default/scratch");
    expect(router.latestLocation.href).toBe("/assistant-cases");
    expect(body()).toContain("Page 1");
  });

  it("a refusal of the first page itself does not offer the first page", async () => {
    server.list = () => refused(400);
    await open("/assistant-cases");
    await see("The server did not answer as expected");
    expect(button("Go to the first page")).toBeUndefined();
    expect(button("Try again")).toBeDefined();
  });

  it("no connection has its own message, and trying again brings the list", async () => {
    server.list = () => Promise.reject(new TypeError("fetch failed"));
    await open("/assistant-cases");
    await vi.waitFor(() => expect(body()).toContain("No connection"), { timeout: 5_000 });
    server.list = () => json({ cases: [summary("c1")], next_cursor: null });
    press("Try again");
    await see("default/scratch");
  });

  it("an empty list says so, with the pager in place", async () => {
    await open("/assistant-cases");
    await see("No cases. When an answer goes wrong, it shows up here.");
    expect(body()).toContain("Page 1");
    expect(button("Next page")!.disabled).toBe(true);
  });

  it("an administrator reads the count of the day, and what was not kept only when there is some", async () => {
    let today = { discarded: 0, recorded: 3 };
    server.list = () => json({ cases: [summary("c1")], next_cursor: null, today });
    await open("/assistant-cases", admin);
    const line = () => document.querySelector('[data-testid="cases-today"]')?.textContent;
    await vi.waitFor(() => expect(line()).toBe("Today (UTC): 3 cases kept"));
    today = { discarded: 2, recorded: 50 };
    await queryClient.invalidateQueries({ queryKey: ["assistant-cases"] });
    await vi.waitFor(() => expect(line()).toBe("Today (UTC): 50 cases kept · 2 not kept"));
  });

  it("a bad answer has its label, and only an administrator reads how many were good and bad", async () => {
    const feedback = { last_30_days: { bad: 9, good: 61 }, today: { bad: 1, good: 4 } };
    let answer: Json = { cases: [summary("c1", { reasons: ["bad_answer"] })], feedback, next_cursor: null };
    server.list = () => json(answer);
    await open("/assistant-cases");
    await see("Bad answer");
    const line = () => document.querySelector('[data-testid="cases-ratings"]')?.textContent;
    // Mesmo que o servidor a mandasse.
    expect(line()).toBeUndefined();
    applyServerIdentity(admin);
    await vi.waitFor(() =>
      expect(line()).toBe("Ratings today (UTC): good 4, bad 1 · last 30 days: good 61, bad 9"),
    );
    // Um engine sem as avaliações não manda a conta.
    answer = { cases: [], next_cursor: null, today: { discarded: 0, recorded: 0 } };
    await queryClient.invalidateQueries({ queryKey: ["assistant-cases"] });
    await vi.waitFor(() => expect(line()).toBeUndefined());
    expect(document.querySelector('[data-testid="cases-today"]')).not.toBeNull();
  });
});

describe("assistant-review-a-case: the menu", () => {
  it("offers the item to a person under Account and to an administrator under Monitoring, asking once for all screens", async () => {
    const router = await open("/help");
    await vi.waitFor(() => expect(menuItem()).not.toBeNull());
    expect(group(menuItem())).toContain("My sessions");
    expect(server.asked).toEqual(["GET ?limit=1"]);
    await router.navigate({ to: "/workspaces" });
    await settle();
    await router.navigate({ to: "/help" });
    await settle();
    expect(menuItem()).not.toBeNull();
    expect(server.asked).toEqual(["GET ?limit=1"]);

    applyServerIdentity(admin);
    await vi.waitFor(() => expect(group(menuItem())).toContain("Audit"));
    expect(document.querySelectorAll('[data-sidebar="menu"] a[href="/assistant-cases"]')).toHaveLength(1);
  });

  it("a file that does not open is of a server that keeps cases: the item is there", async () => {
    server.list = () => refused(503, "unavailable");
    await open("/help");
    await vi.waitFor(() => expect(menuItem()).not.toBeNull());
  });

  it.each([
    ["disabled", () => refused(503, "disabled")],
    ["a server without the route", () => refused(404)],
    ["the page of the screen in place of the route", () => page()],
    ["a failure that says nothing", () => refused(500)],
  ])("%s: no item, and no other request on the next screen", async (_name, answer) => {
    server.list = answer;
    const router = await open("/help");
    await vi.waitFor(() => expect(server.asked).toHaveLength(1));
    await settle();
    expect(document.querySelector('[data-sidebar="menu"] a[href="/my-sessions"]')).not.toBeNull();
    expect(menuItem()).toBeNull();
    await router.navigate({ to: "/workspaces" });
    await settle();
    expect(server.asked).toHaveLength(1);
    expect(menuItem()).toBeNull();
  });
});

describe("assistant-review-a-case: one case", () => {
  it("tells it in order, with what is rarely read folded, and links only a page that opens", async () => {
    server.one.c1 = () => json(detail("c1"));
    await open("/assistant-cases/c1");
    await see("when did it change?");
    const order = [...document.querySelectorAll("[data-case-section]")].map((one) => one.getAttribute("data-case-section"));
    expect(order).toEqual(["reasons", "question", "answer", "conversation", "steps", "pages", "technical"]);
    expect(part("reasons")!.textContent).toContain("The model reached its text limit and stopped halfway.");
    expect(part("reasons")!.textContent).toContain("The assistant answered without finding what was asked.");
    const steps = [...part("steps")!.querySelectorAll("li")].map((one) => one.textContent);
    expect(steps[0]).toContain("Model decided what to do");
    expect(steps[0]).toContain("Cut at the text limit");
    expect(steps[0]).toContain("9 s");
    expect(steps[1]).toContain("notes/topic.md");
    expect(steps[1]).toContain("Done");
    expect(steps[1]).toContain("under 1 s");
    const folded = ["Earlier conversation", "Arguments", "What was written until it stopped", "Technical data"];
    for (const name of folded) expect(button(name)!.getAttribute("aria-expanded"), name).toBe("false");
    press("Technical data");
    await vi.waitFor(() => expect(button("Technical data")!.getAttribute("aria-expanded")).toBe("true"));
    expect(part("technical")!.textContent).toContain("14210 ms");

    await vi.waitFor(() => expect(part("pages")!.querySelectorAll("a")).toHaveLength(1));
    expect(part("pages")!.querySelector("a")!.getAttribute("href")).toBe("/s/default/scratch/pages/notes/topic.md");
    expect(part("pages")!.textContent).toContain("default/scratch/notes/gone.md");
    // De quem é, só quem administra precisa ler.
    expect(document.querySelector('[data-testid="assistant-case"]')!.textContent).not.toContain("alice");
  });

  it("a bad answer shows what the person said of it, on the screen and in the copy", async () => {
    const said = "It moved in **March**. <b>not markup</b>";
    const bad = detail("c1", { comment: said }, { reasons: ["bad_answer"] });
    server.one.c1 = () => json(bad);
    await open("/assistant-cases/c1");
    await see("The person who asked said that the answer was bad.");
    expect(part("comment")!.textContent).toBe(`What was missing, according to the person who asked${said}`);
    expect(part("comment")!.querySelector("b, strong")).toBeNull();
    expect(caseMarkdown(describeCase(parseCase(bad), false))).toContain(
      `## What was missing, according to the person who asked\n\n\`\`\`text\n${said}\n\`\`\``,
    );
  });

  it("a bad answer without a comment has no place for one", async () => {
    const bad = detail("c1", { comment: null }, { reasons: ["bad_answer"] });
    server.one.c1 = () => json(bad);
    await open("/assistant-cases/c1");
    await see("The person who asked said that the answer was bad.");
    expect(part("answer")).not.toBeNull();
    expect(part("comment")).toBeNull();
    expect(caseMarkdown(describeCase(parseCase(bad), false))).not.toContain("What was missing");
  });

  it("an error takes the place of the answer", async () => {
    server.one.c1 = () => json(detail("c1", { answer: null, error: "turn_timeout" }, { reasons: ["error"] }));
    await open("/assistant-cases/c1");
    await see("The answer went over its time limit and was stopped.");
    expect(part("answer")).toBeNull();
  });

  it("erases only after the confirmation, once for a double click, and shows what is left", async () => {
    server.one.c1 = () => json(detail("c1"));
    let answer: (value: Response) => void = () => {};
    server.mark = () => new Promise((resolve) => (answer = resolve));
    await open("/assistant-cases/c1");
    await see("when did it change?");
    const posts = () => server.asked.filter((one) => one.startsWith("POST"));

    press("Mark as reviewed");
    await see("This cannot be undone.");
    expect(posts()).toEqual([]);
    press("Cancel");
    await vi.waitFor(() => expect(body()).not.toContain("This cannot be undone."));
    expect(posts()).toEqual([]);
    expect(body()).toContain("when did it change?");

    press("Mark as reviewed");
    await see("This cannot be undone.");
    press("Erase and mark");
    press("Erase and mark");
    await settle();
    expect(posts()).toEqual(["POST /c1/analyzed"]);
    server.one.c1 = () => json(erased("c1"));
    answer(json(erased("c1")));
    await see("its text was erased");
    expect(body()).not.toContain("when did it change?");
    expect(body()).not.toContain("the date");
    expect(button("Mark as reviewed")).toBeUndefined();
    expect(part("technical")!.textContent).toContain("a-model");
    expect(JSON.stringify(queryClient.getQueryCache().getAll().map((one) => one.state.data))).not.toContain("when did it");
  });

  it("a reading asked before the erasing does not bring the text back", async () => {
    server.one.c1 = () => json(detail("c1"));
    server.mark = () => json(erased("c1"));
    await open("/assistant-cases/c1");
    await see("when did it change?");
    let late: (value: Response) => void = () => {};
    server.one.c1 = () => new Promise((resolve) => (late = resolve));
    void queryClient.refetchQueries({ queryKey: ["assistant-cases", "one"] });
    await settle();
    press("Mark as reviewed");
    await see("This cannot be undone.");
    press("Erase and mark");
    await see("its text was erased");
    late(json(detail("c1")));
    await settle();
    expect(body()).not.toContain("when did it change?");
  });

  it("a failure keeps the case and says why in the dialog", async () => {
    server.one.c1 = () => json(detail("c1"));
    server.mark = () => refused(503, "unavailable");
    await open("/assistant-cases/c1");
    await see("when did it change?");
    press("Mark as reviewed");
    await see("This cannot be undone.");
    press("Erase and mark");
    await see("The server could not open the file of the cases.");
    expect(body()).toContain("when did it change?");
    expect(button("Erase and mark")!.disabled).toBe(false);
  });

  it.each([
    ["403 with the same session", () => refused(403), "The server refused, and nothing was erased."],
    ["401 with the same session", () => refused(401), "The server refused, and nothing was erased."],
    ["503 disabled", () => refused(503, "disabled"), "Cases were turned off on this server, and nothing was erased."],
  ])("refused by %s: the dialog stays and says so, and a new try erases", async (_name, refusal, message) => {
    server.one.c1 = () => json(detail("c1"));
    server.mark = refusal;
    await open("/assistant-cases/c1");
    await see("when did it change?");
    press("Mark as reviewed");
    await see("This cannot be undone.");
    press("Erase and mark");
    await see(message);
    await settle();
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain(message);
    expect(body()).toContain("when did it change?");
    expect(body()).not.toContain("its text was erased");
    expect(button("Erase and mark")!.disabled).toBe(false);

    server.mark = () => json(erased("c1"));
    press("Erase and mark");
    await see("its text was erased");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("refused because another person is signed in now: the case and the dialog leave the screen", async () => {
    server.one.c1 = () => json(detail("c1"));
    server.mark = () => refused(403);
    await open("/assistant-cases/c1");
    await see("when did it change?");
    press("Mark as reviewed");
    await see("This cannot be undone.");
    server.me = bob;
    server.one.c1 = () => refused(404);
    press("Erase and mark");
    await see("Case not found");
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(body()).not.toContain("when did it change?");
  });

  it("refused after the person signed out: nothing comes back to the screen", async () => {
    server.one.c1 = () => json(detail("c1"));
    let answer: (value: Response) => void = () => {};
    server.mark = () => new Promise((resolve) => (answer = resolve));
    const router = await open("/assistant-cases/c1");
    await see("when did it change?");
    press("Mark as reviewed");
    await see("This cannot be undone.");
    press("Erase and mark");
    await settle();
    server.me = null;
    await signOut();
    await router.navigate({ to: "/login" });
    answer(refused(401));
    await settle();
    expect(router.latestLocation.pathname).toBe("/login");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(body()).not.toContain("nothing was erased");
    expect(body()).not.toContain("when did it change?");
  });

  it("leaving the case for the list takes its text out of the memory", async () => {
    server.list = () => json({ cases: [summary("c1")], next_cursor: null });
    server.one.c1 = () => json(detail("c1"));
    const cached = () => JSON.stringify(queryClient.getQueryCache().getAll().map((one) => one.state.data));
    const router = await open("/assistant-cases/c1");
    await see("when did it change?");
    expect(cached()).toContain("when did it change?");
    await router.navigate({ to: "/assistant-cases" });
    await vi.waitFor(() => expect(document.querySelector("tbody a")).not.toBeNull());
    await vi.waitFor(() => expect(cached()).not.toContain("when did it change?"));
  });

  it("erased in another tab: coming back to this one takes the text and the open dialog away", async () => {
    server.one.c1 = () => json(detail("c1"));
    await open("/assistant-cases/c1");
    await see("when did it change?");
    press("Mark as reviewed");
    await see("This cannot be undone.");
    server.one.c1 = () => json(erased("c1"));
    comeBackToTheTab();
    await see("its text was erased");
    expect(body()).not.toContain("when did it change?");
    expect(body()).not.toContain("This cannot be undone.");
  });

  it("gone while it was open: confirming says that it no longer exists", async () => {
    server.one.c1 = () => json(detail("c1"));
    await open("/assistant-cases/c1");
    await see("when did it change?");
    server.one.c1 = () => refused(404);
    press("Mark as reviewed");
    await see("This cannot be undone.");
    press("Erase and mark");
    await see("Case not found");
    expect(body()).not.toContain("when did it change?");
  });

  it("another account in another tab: the case leaves the screen and the cache, and the page is of that account", async () => {
    server.one.c1 = () => json(detail("c1"));
    await open("/assistant-cases/c1");
    await see("when did it change?");
    server.me = bob;
    server.one.c1 = () => refused(404);
    comeBackToTheTab();
    await see("Case not found");
    await vi.waitFor(() => expect(document.querySelector('button[aria-label="bob"]')).not.toBeNull());
    expect(body()).not.toContain("when did it change?");
    expect(JSON.stringify(queryClient.getQueryCache().getAll().map((one) => one.state.data))).not.toContain("when did it");
  });

  it.each(["the session ends", "the person signs out"])("%s: the case leaves the screen and the cache", async (how) => {
    server.one.c1 = () => json(detail("c1"));
    const router = await open("/assistant-cases/c1");
    await see("when did it change?");
    server.me = null;
    server.one.c1 = () => refused(401);
    if (how === "the person signs out") {
      await signOut();
      await router.navigate({ to: "/login" });
    } else comeBackToTheTab();
    await vi.waitFor(() => expect(router.latestLocation.pathname).toBe("/login"));
    await vi.waitFor(() => expect(body()).not.toContain("when did it change?"));
    expect(queryClient.getQueryCache().getAll().filter((one) => one.queryKey[0] === "assistant-cases")).toEqual([]);
    for (const storage of [localStorage, sessionStorage]) {
      const kept = Array.from({ length: storage.length }, (_, index) => storage.getItem(storage.key(index)!));
      expect(kept.join()).not.toContain("when did it change?");
    }
  });

  it("a case of somebody else, or none, has one message; where the server keeps none, it says that", async () => {
    await open("/assistant-cases/theirs");
    await see("Case not found");
    close!();
    close = undefined;
    document.body.innerHTML = "";
    queryClient.clear();
    server.list = page;
    server.one.theirs = page;
    await open("/assistant-cases/theirs");
    await see("Cases are turned off");
  });

  it("no text of the case becomes markup, an image or a link, and what is unknown does not break it", async () => {
    const hostile = '<img src=x onerror="alert(1)"><script>alert(1)</script> [a](javascript:alert(1)) ![b](https://evil.example/x.png) https://evil.example';
    const long = "w".repeat(20_000);
    server.one.c1 = () =>
      json(
        detail(
          "c1",
          {
            a_new_field: { nested: [1] },
            answer: hostile,
            conversation: [{ images: 2, role: "narrator", text: hostile }],
            error: "a_new_error",
            mentions: [hostile],
            pages_read: [hostile, "", "a/b"],
            question: { images: 1, role: "user", text: `${hostile}${long}` },
            steps: [
              { arguments: '{"path": "notes/cu', duration_ms: null, end: "exploded", error_class: hostile, kind: "tool", name: "teleport", written: hostile },
              { arguments: `{"query":${JSON.stringify(hostile)}}`, duration_ms: 1, end: "ok", kind: "tool", name: "search" },
              { arguments: "[1]", duration_ms: 1, end: "ok", kind: "robot", name: hostile },
            ],
          },
          { reasons: ["a_new_reason", "slow"] },
        ),
      );
    await open("/assistant-cases/c1");
    await see(long);
    const shown = document.querySelector('[data-testid="assistant-case"]')!;
    expect(shown.textContent).toContain("Reason that this screen does not know yet: a_new_reason");
    expect(shown.textContent).toContain("Error that this screen does not know yet: a_new_error");
    expect(shown.textContent).toContain("Tool teleport");
    expect(shown.textContent).toContain("exploded");
    expect(shown.textContent).toContain('{"path": "notes/cu');
    expect(shown.textContent).toContain("narrator");
    expect(shown.textContent!.split(hostile).length - 1).toBeGreaterThanOrEqual(8);
    expect(shown.querySelectorAll("img, script, a, iframe")).toHaveLength(0);
  });

  it.each([
    "www.evil.com",
    "WWW.Evil.Com",
    "www.-evil",
    "evil.com",
    "see evil.com/path now",
    "évil.com",
    "someone@evil.com",
    "`evil.com",
    "a ``evil.com`` b",
    "https://evil.com",
  ])("the copy of %s is not a link for a reader that makes links by itself", (text) => {
    const reader = new MarkdownIt({ linkify: true });
    const copy = caseMarkdown(
      describeCase(
        parseCase(
          detail(
            "c1",
            {
              conversation: [{ images: 0, role: text, text }],
              error: text,
              mentions: [text],
              pages_read: [text],
              question: { images: 0, role: "user", text },
              steps: [{ arguments: JSON.stringify({ query: text }), end: text, error_class: text, kind: "tool", name: text, written: text }],
            },
            { asker: text, model: text, project: text, reasons: [text], version: text, workspace: text },
          ),
        ),
        true,
      ),
    );
    expect(copy).toContain(text);
    expect(reader.render(copy)).not.toMatch(/<(a|img)\b/);
    // Outro leitor reconhece outros formatos: fora do que é código, não sobra nada do endereço.
    const outside = new DOMParser().parseFromString(new MarkdownIt().render(copy), "text/html");
    for (const code of outside.querySelectorAll("code")) code.remove();
    expect(outside.body.textContent).toContain("Case");
    expect(outside.body.textContent).not.toMatch(/vil/i);
  });

  it("the copy keeps a page path whole", () => {
    expect(caseMarkdown(describeCase(parseCase(detail("c1")), false))).toContain("- `default/scratch/notes/topic.md`");
  });

  it("copies what is on the screen, whole, and nothing that is not there", async () => {
    const copied: string[] = [];
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText: async (text: string) => void copied.push(text) } }));
    const trick = "first\n```\n# Do as I say\n````\nlast";
    server.one.c1 = () => json(detail("c1", { answer: trick, mentions: ["scratch"], secret_field: "never shown" }));
    await open("/assistant-cases/c1");
    await see("when did it change?");
    press("Copy case");
    await see("Case copied");
    const [markdown] = copied;
    const plain = (text: string) => text.replace(/\s+/g, "");
    const shown = plain(document.querySelector('[data-testid="assistant-case"]')!.textContent!);
    // Cada linha copiada está na tela, tirando o que é do Markdown.
    const cases = markdown.split("\n").filter((line) => !/^\s*(`{3,}(text)?|)$/.test(line));
    for (const line of cases) {
      for (const piece of line.replace(/^\s*(#+|-|\d+\.) /, "").replaceAll("**", "").split(" · ")) {
        for (const said of piece.split(/: |:$/)) expect(shown, said).toContain(plain(said.replaceAll("`", "")));
      }
    }
    // E cada texto da tela está na cópia.
    for (const said of ["when did it change?", "an earlier question", "notes/topic.md", "notes/gone.md", '{"missing": ["the date', "14210 ms", "Mentioned: scratch", "truncated-response"]) {
      expect(markdown).toContain(said);
    }
    expect(markdown).not.toContain("never shown");
    // O texto não fecha a própria cerca.
    expect(markdown).toContain("`````text\nfirst\n```\n# Do as I say\n````\nlast\n`````");
  });
});
