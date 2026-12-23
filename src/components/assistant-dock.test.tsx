import { render } from "@solidjs/web";
import { QueryClientProvider } from "@tanstack/solid-query";
import { RouterProvider, createMemoryHistory } from "@tanstack/solid-router";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetAssistantPanel, resizeAssistant } from "~/lib/assistant-panel-state";
import { clearAssistant, useAssistantThread } from "~/lib/assistant-thread";
import { installViewport, setViewport } from "~/lib/assistant-viewport.testkit";
import { applyServerIdentity, signOut, type AuthMe } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";
import { createAppRouter } from "~/router";

// Painel do assistente na rota raiz, com o roteador, o Shell, as telas e o
// cache REAIS; só a rede é falsa.

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function () {};
Element.prototype.getAnimations ??= function () { return []; };
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= function () { return []; };
HTMLElement.prototype.showPopover ??= function () { this.removeAttribute("popover"); };
HTMLElement.prototype.hidePopover ??= function () { this.removeAttribute("popover"); };
Element.prototype.checkVisibility ??= function () { return true; };
window.scrollTo = () => undefined;
Element.prototype.setPointerCapture = () => undefined;

const root: AuthMe = {
  username: "root",
  name: "Root",
  role: "root",
  must_change_password: false,
  via: "session",
  capabilities: { normal_read: true, normal_write: true, admin: true, user_management: true },
};
const bob: AuthMe = { ...root, username: "bob", name: "Bob" };

const net = {
  calls: [] as Array<{ body: string; url: string }>,
  gate: undefined as Promise<void> | undefined,
  me: root,
  pages: ["notes/old.md"],
  status: { available: true, reason: "ok" },
  turns: [] as Array<{ body: { messages: unknown[]; scope: unknown }; push: (event: string, data?: unknown) => void }>,
  writeStatus: 200,
  pageStatus: 200,
};

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" }, status });
}

const summary = (path: string) => ({ kind: "note", path, tier: "core", title: path, updated_at: null });

async function network(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  net.calls.push({ body: String(init?.body ?? ""), url });
  if (url.endsWith("/auth/me")) return json(net.me);
  if (url.endsWith("/auth/logout")) return json({});
  if (url.endsWith("/assistant/status")) return json(net.status);
  if (url.endsWith("/assistant/turn")) {
    const encoder = new TextEncoder();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start: (value) => void (controller = value) });
    init?.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
    net.turns.push({
      body: JSON.parse(String(init?.body)),
      push: (event, data) =>
        controller.enqueue(encoder.encode(`event: ${event}\n${data === undefined ? "" : `data: ${JSON.stringify(data)}\n`}\n`)),
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
  }
  if (url.includes("/management/v1/pages/")) {
    await net.gate;
    return net.writeStatus === 200 ? json({ page_id: "p1" }) : json({ error: "conflict" }, net.writeStatus);
  }
  if (url.endsWith("/admin/commit")) {
    await net.gate;
    return json({ committed: true, oid: "abc" });
  }
  if (/\/projects\/[^/]+\/pages$/.test(url)) return json(net.pages.map(summary));
  if (url.includes("/pages/")) {
    if (net.pageStatus !== 200) return json({ error: "page not found" }, net.pageStatus);
    return json({
      ...summary("notes/old.md"),
      body_markdown: "# Old",
      backlinks: [],
      frontmatter: {},
      links: [],
      pinned: false,
      project: "beta",
      workspace: "default",
    });
  }
  return json([]);
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle(times = 14): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await tick();
    flush();
  }
}

type AppRouter = ReturnType<typeof createAppRouter>;
let router: AppRouter;
let host: HTMLElement;
let dispose: () => void;

async function start(path: string): Promise<void> {
  queryClient.mount();
  router = createAppRouter({ history: createMemoryHistory({ initialEntries: [path] }) });
  await router.load();
  host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(
    () => (
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    ),
    host,
  );
  await vi.waitFor(() => {
    flush();
    expect(toggle()).not.toBeNull();
  }, { timeout: 5000 });
  await settle();
}

const A = "/s/default/alpha";
const B = "/s/default/beta";
async function go(path: string): Promise<void> {
  await router.navigate({ to: path });
  await settle();
  await vi.waitFor(() => {
    flush();
    expect(toggle()).not.toBeNull();
  }, { timeout: 5000 });
}

const toggle = () => host.querySelector<HTMLButtonElement>('button[aria-label="Open the assistant"]');
const panel = () => host.querySelector<HTMLElement>("#assistant-panel");
const shown = () => panel() !== null && !panel()!.hidden;
const composer = () => panel()!.querySelector("textarea")!;
const handle = () => host.querySelector<HTMLElement>('[role="separator"][aria-controls="assistant-panel"]');
const nextScope = () => panel()!.querySelector('[data-testid="assistant-next-scope"]')!.textContent;
const askedIn = () =>
  [...panel()!.querySelectorAll('[data-testid="assistant-asked-in"]')].map((line) => line.textContent);
const button = (label: string, scope: ParentNode = panel()!) =>
  [...scope.querySelectorAll("button")].find((item) => item.textContent?.trim() === label);
const card = () => panel()!.querySelector<HTMLElement>("[data-proposal-id]")!;
const writes = () => net.calls.filter((call) => call.url.includes("/management/v1/pages/"));

async function open(): Promise<void> {
  toggle()!.focus();
  toggle()!.click();
  await settle();
  expect(shown()).toBe(true);
}

function draft(text: string): void {
  composer().value = text;
  composer().dispatchEvent(new Event("input", { bubbles: true }));
  flush();
}

async function ask(text: string): Promise<(typeof net.turns)[number]> {
  const before = net.turns.length;
  draft(text);
  key(composer(), "Enter");
  await settle();
  expect(net.turns).toHaveLength(before + 1);
  return net.turns.at(-1)!;
}

function key(target: Element, name: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: name });
  target.dispatchEvent(event);
  return event;
}

const writeInAlpha = {
  action: "write_page",
  body: { content: "# New", create_only: true, path: "notes/new.md", project: "alpha", workspace: "default" },
  id: "write-alpha",
  path: "notes/new.md",
  project: "alpha",
  summary: "create it",
  workspace: "default",
};

const commit = {
  action: "operation",
  body: { message: "save" },
  id: "op",
  operation: "commit",
  preview: false,
  summary: "commit",
  target: {},
};

beforeEach(() => {
  Object.assign(net, {
    calls: [],
    gate: undefined,
    me: root,
    pages: ["notes/old.md"],
    status: { available: true, reason: "ok" },
    turns: [],
    writeStatus: 200,
    pageStatus: 200,
  });
  vi.stubGlobal("fetch", vi.fn(network));
  localStorage.clear();
  installViewport(1440);
  resizeAssistant(384, { save: false });
  applyServerIdentity(root);
  flush();
});

afterEach(async () => {
  dispose?.();
  router?.dispose();
  clearAssistant();
  resetAssistantPanel();
  queryClient.unmount();
  queryClient.clear();
  applyServerIdentity(null);
  await settle(2);
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("[D1] one instance beside the router outlet", () => {
  it("navigation keeps the same panel element and the same open state", async () => {
    await start(A);
    await open();
    const element = panel();
    const firstToggle = toggle();
    await go(B);
    await go("/workspaces");
    await go("/help");
    expect(panel()).toBe(element);
    expect(shown()).toBe(true);
    expect(toggle(), "each screen has its own header button").not.toBe(firstToggle);
    expect(toggle()!.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelectorAll("#assistant-panel")).toHaveLength(1);
  });

  it("starts closed, and a screen without the panel has no handle", async () => {
    await start(A);
    expect(panel()).toBeNull();
    expect(handle()).toBeNull();
  });

  it("never shows on the login page nor during a forced password change", async () => {
    await start(A);
    await open();
    applyServerIdentity({ ...root, must_change_password: true });
    await router.navigate({ to: "/login" });
    await settle();
    expect(router.latestLocation.pathname).toBe("/login");
    expect(panel()).toBeNull();
    expect(toggle()).toBeNull();
  });
});

describe("[D2][D5] desktop: a complementary region, not a modal", () => {
  it("has no backdrop, no aria-modal and no focus trap", async () => {
    await start(A);
    await open();
    expect(panel()!.getAttribute("role")).toBe("complementary");
    expect(panel()!.hasAttribute("aria-modal")).toBe(false);
    expect(panel()!.getAttribute("aria-labelledby")).toBe("assistant-panel-title");
    expect(host.querySelector(".backdrop-blur-sm")).toBeNull();
    const stops = [...panel()!.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    stops.at(-1)!.focus();
    expect(key(stops.at(-1)!, "Tab").defaultPrevented, "Tab leaves the panel").toBe(false);
  });

  it("Escape keeps it open; the X and the header button close it", async () => {
    await start(A);
    await open();
    key(composer(), "Escape");
    await settle();
    expect(shown()).toBe(true);
    panel()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    await settle();
    expect(shown()).toBe(false);
    await open();
    toggle()!.click();
    await settle();
    expect(shown()).toBe(false);
  });
});

describe("[D3] below 1024px: a modal sheet", () => {
  it("is a dialog with a backdrop, traps Tab and closes on Escape, returning the focus", async () => {
    installViewport(390);
    await start(A);
    await open();
    expect(panel()!.getAttribute("role")).toBe("dialog");
    expect(panel()!.getAttribute("aria-modal")).toBe("true");
    expect(handle()).toBeNull();
    const stops = [...panel()!.querySelectorAll<HTMLElement>("button:not(:disabled), textarea")];
    composer().focus();
    expect(stops.at(-1)).toBe(composer());
    expect(key(composer(), "Tab").defaultPrevented, "Tab wraps").toBe(true);
    expect(panel()!.contains(document.activeElement)).toBe(true);
    key(composer(), "Escape");
    await settle();
    expect(shown()).toBe(false);
    expect(document.activeElement).toBe(toggle());
  });

  it("Escape still closes it when the focus fell to the body", async () => {
    installViewport(390);
    await start(A);
    await open();
    composer().blur();
    expect(document.activeElement).toBe(document.body);
    key(document.body, "Escape");
    await settle();
    expect(shown()).toBe(false);
  });

  it("following a link closes it and the next screen's button gets the focus", async () => {
    installViewport(390);
    await start(A);
    await open();
    const turn = await ask("where?");
    turn.push("answer", {
      citations: [{ path: "notes/old.md", project: "beta", title: "Old", workspace: "default" }],
      text: "there",
    });
    turn.push("done");
    await settle();
    button("1 source")!.click();
    await settle();
    [...panel()!.querySelectorAll("a")].find((link) => link.textContent === "Old")!.click();
    await settle();
    await vi.waitFor(() => expect(router.latestLocation.pathname).toBe(`${B}/pages/notes/old.md`));
    await settle();
    expect(shown()).toBe(false);
    expect(document.activeElement).toBe(toggle());
  });

  it("on desktop, following a link keeps the panel open", async () => {
    await start(A);
    await open();
    const turn = await ask("where?");
    turn.push("answer", {
      citations: [{ path: "notes/old.md", project: "beta", title: "Old", workspace: "default" }],
      text: "there",
    });
    turn.push("done");
    await settle();
    button("1 source")!.click();
    await settle();
    [...panel()!.querySelectorAll("a")].find((link) => link.textContent === "Old")!.click();
    await settle();
    expect(router.latestLocation.pathname).toBe(`${B}/pages/notes/old.md`);
    expect(shown()).toBe(true);
    expect(button("1 source")!.getAttribute("aria-expanded"), "[D8] sources stay open").toBe("true");
  });

  it("crossing the breakpoint keeps the conversation, the draft and the running answer", async () => {
    await start(A);
    await open();
    const turn = await ask("long question");
    turn.push("delta", { text: "first " });
    await settle();
    draft("next one");
    const element = panel();
    setViewport(800);
    await settle();
    expect(panel()).toBe(element);
    expect(panel()!.getAttribute("role")).toBe("dialog");
    expect(panel()!.contains(document.activeElement), "a modal holds the focus").toBe(true);
    turn.push("delta", { text: "second" });
    await settle();
    setViewport(1440);
    await settle();
    expect(panel()!.getAttribute("role")).toBe("complementary");
    expect(panel()!.textContent).toContain("first second");
    expect(composer().value).toBe("next one");
    expect(net.turns).toHaveLength(1);
  });

  it("narrowing the window moves a focus left on the page into the sheet", async () => {
    await start(A);
    await open();
    toggle()!.focus();
    setViewport(800);
    await settle();
    expect(panel()!.contains(document.activeElement)).toBe(true);
  });
});

describe("[D4] width", () => {
  const value = () => Number(handle()!.getAttribute("aria-valuenow"));

  it("resizes by keyboard within 320 and 576 and stores the width", async () => {
    await start(A);
    await open();
    expect(value()).toBe(384);
    expect(panel()!.style.width).toBe("384px");
    key(handle()!, "ArrowLeft");
    await settle(2);
    expect(value()).toBe(400);
    key(handle()!, "ArrowRight");
    key(handle()!, "End");
    await settle(2);
    expect(value()).toBe(576);
    key(handle()!, "ArrowLeft");
    await settle(2);
    expect(value()).toBe(576);
    key(handle()!, "Home");
    await settle(2);
    expect(value()).toBe(320);
    expect(panel()!.style.width).toBe("320px");
    expect(localStorage.getItem("ai-memory-ui.assistant-width")).toBe("320");
    expect(handle()!.getAttribute("aria-valuemin")).toBe("320");
    expect(handle()!.getAttribute("aria-valuemax")).toBe("576");
  });

  it("resizes by pointer and stores only the final width", async () => {
    await start(A);
    await open();
    const pointer = (type: string, clientX: number) =>
      handle()!.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, cancelable: true, clientX }));
    pointer("pointermove", 900);
    await settle(2);
    expect(value(), "no drag without a press").toBe(384);
    pointer("pointerdown", 1000);
    pointer("pointermove", 950);
    await settle(2);
    expect(value()).toBe(434);
    expect(localStorage.getItem("ai-memory-ui.assistant-width")).toBeNull();
    pointer("pointerup", 900);
    await settle(2);
    expect(value()).toBe(484);
    expect(localStorage.getItem("ai-memory-ui.assistant-width")).toBe("484");
    pointer("pointermove", 800);
    await settle(2);
    expect(value(), "released").toBe(484);
  });

  it("the content keeps 320px beside the sidebar, and the stored width comes back", async () => {
    installViewport(1024);
    resizeAssistant(576, { save: true });
    await start(A);
    await open();
    // 1024 - 220 (sidebar) - 1 (handle) - 320 (content)
    expect(value()).toBe(483);
    host.querySelector<HTMLButtonElement>('button[aria-label="Toggle sidebar"]')!.click();
    await settle();
    expect(value(), "the collapsed sidebar frees room").toBe(576);
    setViewport(1440);
    await settle();
    expect(value()).toBe(576);
    expect(localStorage.getItem("ai-memory-ui.assistant-width")).toBe("576");
  });

  it("a reload starts closed with the stored width; a broken value falls back", async () => {
    const load = async (stored: string) => {
      localStorage.setItem("ai-memory-ui.assistant-width", stored);
      vi.resetModules();
      return import("~/lib/assistant-panel-state");
    };
    const saved = await load("500");
    expect([saved.assistantWidth(), saved.assistantOpen()]).toEqual([500, false]);
    expect((await load("banana")).assistantWidth()).toBe(384);
    expect((await load("9000")).assistantWidth()).toBe(576);
    vi.resetModules();
  });
});

describe("[D6] focus", () => {
  it("opening focuses the composer; navigation, start and end of an answer leave the page alone", async () => {
    await start(A);
    await open();
    expect(document.activeElement).toBe(composer());
    const field = document.createElement("input");
    document.body.appendChild(field);
    draft("question");
    key(composer(), "Enter");
    field.focus();
    await settle();
    expect(document.activeElement, "answer started").toBe(field);
    await go(B);
    expect(document.activeElement, "navigation").toBe(field);
    net.turns[0]!.push("delta", { text: "hi" });
    net.turns[0]!.push("done");
    await settle();
    expect(composer().disabled).toBe(false);
    expect(document.activeElement, "answer ended").toBe(field);
  });

  it("a click on plain page text also counts as leaving the panel", async () => {
    await start(A);
    await open();
    const turn = await ask("question");
    host.querySelector("header")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    turn.push("done");
    await settle();
    expect(composer().disabled).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });

  it("closing returns the focus to the current screen's button only from inside the panel", async () => {
    await start(A);
    await open();
    await go(B);
    composer().focus();
    const close = panel()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    close.focus();
    close.click();
    await settle();
    expect(document.activeElement).toBe(toggle());

    await open();
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    close.click();
    await settle();
    expect(shown()).toBe(false);
    expect(document.activeElement).toBe(field);
  });

  it("a finished operation leaves the focus on the page", async () => {
    await start(A);
    await open();
    const turn = await ask("commit");
    turn.push("proposal", commit);
    turn.push("done");
    await settle();
    let release!: () => void;
    net.gate = new Promise((resolve) => (release = resolve));
    button("Execute", card())!.click();
    await settle();
    expect(document.activeElement, "the person's own action").toBe(card());
    card().blur();
    release();
    await settle();
    expect(card().getAttribute("data-status")).toBe("done");
    expect(document.activeElement).toBe(document.body);
  });

  it("two quick toggles end closed, without moving the focus", async () => {
    await start(A);
    toggle()!.focus();
    toggle()!.click();
    toggle()!.click();
    await settle();
    expect(shown()).toBe(false);
    expect(document.activeElement).toBe(toggle());

    // Com a abertura já aplicada, mas antes de o foco se mover.
    toggle()!.click();
    flush();
    toggle()!.click();
    flush();
    await settle();
    expect(shown()).toBe(false);
    expect(document.activeElement).toBe(toggle());
  });

  it("navigating while it opens still ends open, once, with the composer focused", async () => {
    await start(A);
    toggle()!.click();
    await go(B);
    expect(shown()).toBe(true);
    expect(host.querySelectorAll("#assistant-panel")).toHaveLength(1);
    expect(document.activeElement).toBe(composer());
  });
});

describe("[D7] the project is fixed when the question is asked", () => {
  it("ask in A, navigate to B during the answer: it continues and the proposal executes in A", async () => {
    await start(A);
    await open();
    expect(nextScope()).toBe("In this project: default/alpha");
    const turn = await ask("create a page");
    expect(turn.body.scope).toEqual({ project: "alpha", workspace: "default" });
    turn.push("delta", { text: "before " });
    await settle();
    expect(askedIn(), "same project: no extra line").toEqual([]);

    await go(B);
    expect(nextScope()).toBe("In this project: default/beta");
    expect(askedIn()).toEqual(["Asked in default/alpha", "Asked in default/alpha"]);
    turn.push("proposal", writeInAlpha);
    turn.push("answer", { citations: [], text: "before after, see [[notes/old]]" });
    turn.push("done");
    await settle();
    expect(panel()!.textContent).toContain("before after");
    expect(net.turns, "the answer was not restarted").toHaveLength(1);
    await vi.waitFor(() => {
      flush();
      expect(panel()!.querySelector("a.wikilink")?.getAttribute("href")).toContain("/s/default/alpha/pages/");
    }, { timeout: 5000 });

    button("Confirm", card())!.click();
    await settle();
    expect(card().getAttribute("data-status")).toBe("done");
    expect(writes()).toHaveLength(1);
    expect(JSON.parse(writes()[0]!.body)).toMatchObject({ project: "alpha", workspace: "default" });
    expect(card().querySelector("a")!.getAttribute("href")).toBe("/s/default/alpha/pages/notes/new.md");

    const next = await ask("and here?");
    expect(next.body.scope).toEqual({ project: "beta", workspace: "default" });
    expect(askedIn()).toHaveLength(2);
    await go(A);
    expect(askedIn()).toEqual(["Asked in default/beta", "Asked in default/beta"]);
  });

  it("ask again keeps the project of the question after navigating", async () => {
    net.writeStatus = 409;
    await start(A);
    await open();
    const turn = await ask("create a page");
    turn.push("proposal", writeInAlpha);
    turn.push("done");
    await settle();
    await go(B);
    button("Confirm", card())!.click();
    await settle();
    expect(card().getAttribute("data-status")).toBe("failed");
    button("Ask the assistant again", card())!.click();
    await settle();
    expect(net.turns).toHaveLength(2);
    expect(net.turns[1]!.body.scope).toEqual({ project: "alpha", workspace: "default" });
    expect(askedIn()).toHaveLength(4);
  });

  it("outside a project the scope is null and a project message shows where it was asked", async () => {
    await start(A);
    await open();
    (await ask("one")).push("done");
    await settle();
    await go("/workspaces");
    expect(nextScope()).toBe("Across everything you can read");
    expect(askedIn()).toHaveLength(2);
    const turn = await ask("two");
    expect(turn.body.scope).toBeNull();
    await go(A);
    expect(askedIn()).toEqual(["Asked outside a project", "Asked outside a project"]);
  });
});

describe("[D8] state that survives navigation and closing", () => {
  it("keeps the draft and an executing card, and records its result", async () => {
    await start(A);
    await open();
    const turn = await ask("create a page");
    turn.push("proposal", writeInAlpha);
    turn.push("done");
    await settle();
    draft("half a thought");
    let release!: () => void;
    net.gate = new Promise((resolve) => (release = resolve));
    const element = card();
    button("Confirm", element)!.click();
    await settle();
    expect(element.getAttribute("data-status")).toBe("running");
    await go(B);
    toggle()!.click();
    await settle();
    expect(shown()).toBe(false);
    release();
    await settle();
    await open();
    expect(card()).toBe(element);
    expect(card().getAttribute("data-status")).toBe("done");
    expect(composer().value).toBe("half a thought");
    expect(writes()).toHaveLength(1);
  });

  it("a server operation keeps running while the panel is closed on another screen", async () => {
    await start(A);
    await open();
    const turn = await ask("commit");
    turn.push("proposal", commit);
    turn.push("done");
    await settle();
    let release!: () => void;
    net.gate = new Promise((resolve) => (release = resolve));
    button("Execute", card())!.click();
    await settle();
    toggle()!.click();
    await go("/workspaces");
    release();
    await settle();
    await open();
    expect(card().getAttribute("data-status")).toBe("done");
  });
});

describe("[D9] fresh content", () => {
  it("the page list beside the panel shows the page the assistant created", async () => {
    await start(A);
    await open();
    const turn = await ask("create a page");
    turn.push("proposal", writeInAlpha);
    turn.push("done");
    await settle();
    expect(host.textContent).toContain("notes/old.md");
    const screen = host.querySelector(".\\@container\\/app")!;
    expect(screen.textContent).not.toContain("fresh/page.md");
    net.pages = ["notes/old.md", "fresh/page.md"];
    button("Confirm", card())!.click();
    await settle();
    await vi.waitFor(() => {
      flush();
      expect(screen.textContent).toMatch(/fresh/);
    });
  });
});

describe("[D12] the editor beside the panel", () => {
  it("keeps the typed text when the refreshed page is gone", async () => {
    await start(A);
    await router.navigate({ search: { mode: "edit" }, to: "/s/default/alpha/pages/notes/old.md" } as never);
    await settle();
    await vi.waitFor(() => {
      flush();
      expect(host.querySelector('[data-testid="page-editor"]')).not.toBeNull();
    }, { timeout: 5000 });
    const editor = host.querySelector('[data-testid="page-editor"]');
    await open();
    const turn = await ask("delete this page");
    turn.push("proposal", { ...writeInAlpha, body: { ...writeInAlpha.body, path: "notes/old.md" }, path: "notes/old.md" });
    turn.push("done");
    await settle();
    net.pageStatus = 404;
    button("Confirm", card())!.click();
    await settle();
    await vi.waitFor(() => {
      flush();
      expect(host.textContent).toContain("Could not load");
    }, { timeout: 4000 });
    expect(host.querySelector('[data-testid="page-editor"]')).toBe(editor);
  });
});

describe("[D10] identity", () => {
  const messages = () => useAssistantThread().messages();

  async function conversation(): Promise<void> {
    await start(A);
    await open();
    (await ask("secret")).push("done");
    await settle();
    draft("secret draft");
    expect(messages()).toHaveLength(2);
  }

  async function expectClean(): Promise<void> {
    expect(messages()).toHaveLength(0);
    if (router.latestLocation.pathname === "/login") {
      applyServerIdentity(root);
      flush();
      await go(A);
    }
    expect(shown()).toBe(false);
    await open();
    expect(composer().value).toBe("");
    expect(panel()!.textContent).not.toContain("secret");
  }

  it("logout closes the panel and clears the conversation and the draft", async () => {
    await conversation();
    await signOut();
    await router.navigate({ to: "/login" });
    await settle();
    expect(panel()).toBeNull();
    await expectClean();
  });

  it("losing the session does the same", async () => {
    await conversation();
    applyServerIdentity(null);
    await settle();
    expect(router.latestLocation.pathname).toBe("/login");
    expect(panel()).toBeNull();
    await expectClean();
  });

  it("another user does the same, and the same user does not", async () => {
    await conversation();
    applyServerIdentity({ ...root });
    await settle();
    expect(shown()).toBe(true);
    expect(composer().value).toBe("secret draft");
    applyServerIdentity(bob);
    await settle();
    expect(panel()).toBeNull();
    await expectClean();
  });
});

describe("UI lifecycle: unavailable model and failed answer", () => {
  it("an unavailable model warns, blocks the composer and focuses the panel", async () => {
    net.status = { available: false, reason: "not_configured" };
    await start(A);
    await open();
    expect(panel()!.querySelector('[role="alert"]')!.textContent).toContain("not configured");
    expect(composer().disabled).toBe(true);
    expect(document.activeElement).toBe(panel());
  });

  it("a failed answer shows its error in the message and frees the composer", async () => {
    await start(A);
    await open();
    const turn = await ask("hi");
    turn.push("error", { code: "x", message: "the model failed" });
    turn.push("done");
    await settle();
    expect(panel()!.querySelector('[role="alert"]')!.textContent).toContain("the model failed");
    expect(composer().disabled).toBe(false);
  });
});
