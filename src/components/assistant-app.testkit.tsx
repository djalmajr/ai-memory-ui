import { render } from "@solidjs/web";
import { QueryClientProvider } from "@tanstack/solid-query";
import { RouterProvider, createMemoryHistory } from "@tanstack/solid-router";
import type { RouterHistory } from "@tanstack/solid-router";
import { flush } from "solid-js";
import { expect, vi } from "vitest";

import type { AssistantStatus } from "~/lib/assistant-api";
import { CATALOG, type CatalogEntry } from "~/lib/assistant-operations.testkit";
import { resetAssistantPanel, resizeAssistant } from "~/lib/assistant-panel-state";
import { clearAssistant } from "~/lib/assistant-thread";
import { installViewport } from "~/lib/assistant-viewport.testkit";
import { applyServerIdentity, type AuthMe } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";
import { createAppRouter } from "~/router";

// App de teste do assistente: o roteador, o Shell, as telas e o cache são os
// REAIS; só a rede é falsa.

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
// O jsdom não mede texto: cada caractere tem 1px, numa linha só.
Range.prototype.getClientRects ??= function (this: Range) {
  return [new DOMRect(this.startOffset, 0, this.endOffset - this.startOffset, 20)] as unknown as DOMRectList;
};
Element.prototype.scrollIntoView ??= function () {};
Element.prototype.getAnimations ??= function () { return []; };
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= function () { return []; };
HTMLElement.prototype.showPopover ??= function () { this.removeAttribute("popover"); };
HTMLElement.prototype.hidePopover ??= function () { this.removeAttribute("popover"); };
Element.prototype.checkVisibility ??= function () { return true; };
window.scrollTo = () => undefined;
Element.prototype.setPointerCapture = () => undefined;

export const root: AuthMe = {
  username: "root",
  name: "Root",
  role: "root",
  must_change_password: false,
  via: "session",
  capabilities: { normal_read: true, normal_write: true, admin: true, user_management: true },
};
export const bob: AuthMe = { ...root, username: "bob", name: "Bob" };

export const net = {
  calls: [] as Array<{ body: string; url: string }>,
  gate: undefined as Promise<void> | undefined,
  authGate: undefined as Promise<void> | undefined,
  me: root as AuthMe | null,
  /** O catálogo que o servidor oferece a quem está na sessão. */
  operations: CATALOG.operations as CatalogEntry[],
  pages: ["notes/old.md"],
  status: { available: true, reason: "ok" } as AssistantStatus,
  /** A resposta já chegou quando a pessoa cancela: abortar não a impede. */
  lateUploads: false,
  /** Gravações enviadas; cada uma espera a resposta do teste. */
  uploads: [] as Array<{ answer: (body: unknown, status?: number) => void; body: Blob; headers: Record<string, string>; signal: AbortSignal }>,
  turns: [] as Array<{ body: { messages: unknown[]; scope: unknown }; push: (event: string, data?: unknown) => void }>,
  writeStatus: 200,
  pageStatus: 200,
  /** Rotas de um teste; `undefined` cai nas respostas comuns abaixo. */
  route: undefined as
    | ((url: string, init?: RequestInit) => Promise<Response> | Response | undefined)
    | undefined,
};

export function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" }, status });
}

const summary = (path: string) => ({ kind: "note", path, tier: "core", title: path, updated_at: null });

async function network(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  net.calls.push({ body: String(init?.body ?? ""), url });
  const routed = net.route?.(url, init);
  if (routed) return routed;
  if (url.endsWith("/auth/me")) {
    await net.authGate;
    return net.me ? json(net.me) : json({ error: "unauthorized" }, 401);
  }
  if (url.endsWith("/assistant/transcribe")) {
    return new Promise((resolve, reject) => {
      const signal = init!.signal!;
      signal.addEventListener("abort", () => {
        if (!net.lateUploads) reject(new DOMException("aborted", "AbortError"));
      });
      net.uploads.push({
        answer: (body, status) => resolve(json(body, status)),
        body: init!.body as Blob,
        headers: init!.headers as Record<string, string>,
        signal,
      });
    });
  }
  if (url.endsWith("/auth/logout")) return json({});
  if (url.endsWith("/assistant/status")) return json(net.status);
  if (url.endsWith("/assistant/operations")) return json({ operations: net.operations });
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
export async function settle(times = 14): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await tick();
    flush();
  }
}

type AppRouter = ReturnType<typeof createAppRouter>;
export let router: AppRouter;
export let host: HTMLElement;
let dispose: () => void;

export async function start(path: string, history: RouterHistory = createMemoryHistory({ initialEntries: [path] })): Promise<void> {
  queryClient.mount();
  router = createAppRouter({ history });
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

export const A = "/s/default/alpha";
export const B = "/s/default/beta";
export async function go(path: string): Promise<void> {
  await router.navigate({ to: path });
  await settle();
  await vi.waitFor(() => {
    flush();
    expect(toggle()).not.toBeNull();
  }, { timeout: 5000 });
}

export const toggle = () => host.querySelector<HTMLButtonElement>('button[aria-label^="Open the assistant"]');
export const panel = () => host.querySelector<HTMLElement>("#assistant-panel");
export const shown = () => panel() !== null && !panel()!.hidden;
export const composer = () => panel()!.querySelector("textarea")!;
export const handle = () => host.querySelector<HTMLElement>('[role="separator"][aria-controls="assistant-panel"]');
export const button = (label: string, scope: ParentNode = panel()!) =>
  [...scope.querySelectorAll("button")].find((item) => item.textContent?.trim() === label) ??
  scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ??
  undefined;
export const card = () => panel()!.querySelector<HTMLElement>("[data-proposal-id]")!;
export const writes = () => net.calls.filter((call) => call.url.includes("/management/v1/pages/"));

export async function open(): Promise<void> {
  toggle()!.focus();
  toggle()!.click();
  await settle();
  expect(shown()).toBe(true);
}

export function draft(text: string): void {
  composer().value = text;
  composer().dispatchEvent(new Event("input", { bubbles: true }));
  flush();
}

export async function ask(text: string): Promise<(typeof net.turns)[number]> {
  const before = net.turns.length;
  draft(text);
  key(composer(), "Enter");
  await settle();
  expect(net.turns).toHaveLength(before + 1);
  return net.turns.at(-1)!;
}

export function key(target: Element, name: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: name });
  target.dispatchEvent(event);
  return event;
}

export const writeInAlpha = {
  action: "write_page",
  body: { content: "# New", create_only: true, path: "notes/new.md", project: "alpha", workspace: "default" },
  id: "write-alpha",
  path: "notes/new.md",
  project: "alpha",
  summary: "create it",
  workspace: "default",
};

export const commit = {
  action: "operation",
  body: { message: "save" },
  id: "op",
  operation: "commit",
  preview: false,
  summary: "commit",
  target: {},
};

export function setUpApp(): void {
  Object.assign(net, {
    calls: [],
    authGate: undefined,
    gate: undefined,
    lateUploads: false,
    uploads: [],
    me: root,
    operations: CATALOG.operations,
    pages: ["notes/old.md"],
    status: { available: true, reason: "ok" },
    turns: [],
    writeStatus: 200,
    pageStatus: 200,
    route: undefined,
  });
  vi.stubGlobal("fetch", vi.fn(network));
  localStorage.clear();
  installViewport(1440);
  resizeAssistant(384, { save: false });
  applyServerIdentity(root);
  flush();
}

export async function tearDownApp(): Promise<void> {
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
}
