import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  bob,
  host,
  json,
  net,
  setUpApp,
  settle,
  start,
  tearDownApp,
} from "~/components/assistant-app.testkit";
import { applyServerIdentity } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";

// Acesso perdido: quem perde o acesso à página deixa de ver o texto dela,
// mesmo com `?mode=edit` no endereço. Falhas que não são recusa (rede, 5xx,
// 404) continuam segurando o texto digitado.

const PAGE = "notes/secret.md";
const EDIT = `/s/default/beta/pages/${PAGE}?mode=edit`;
const READER = `/s/default/beta/pages/${PAGE}`;
const TITLE = "Secret Title";
const BODY = "# SecretBody";
/** O próximo pedido de página termina assim. */
let pageFail: "network" | "403" | "404" | "401" | "500" | undefined;

beforeEach(() => {
  setUpApp();
  pageFail = undefined;
  net.route = async (url) => {
    const { pathname } = new URL(url, "http://localhost");
    const [, workspace, project, rest = ""] = /\/workspaces\/([^/]+)\/projects\/([^/]+)\/?(.*)$/.exec(pathname) ?? [];
    if (!project) return fallback(pathname);
    if (rest.startsWith("pages/") && pageFail) {
      if (pageFail === "network") throw new TypeError("Failed to fetch");
      return json({ error: "no" }, Number(pageFail));
    }
    if (rest.startsWith("pages/")) {
      return json({
        backlinks: [],
        body_markdown: BODY,
        frontmatter: {},
        id: "v1",
        kind: "note",
        links: [],
        path: PAGE,
        pinned: false,
        project,
        tier: "core",
        title: TITLE,
        workspace,
      });
    }
    return json(rest === "pages" || rest === "recent" ? [{ kind: "note", path: PAGE, tier: "core", title: PAGE, updated_at: null }] : rest === "handoffs" ? { handoffs: [] } : []);
  };
});
afterEach(async () => {
  vi.restoreAllMocks();
  await tearDownApp();
});

function fallback(pathname: string): Response {
  if (pathname.endsWith("/auth/me")) return json(net.me);
  if (pathname.endsWith("/assistant/status")) return json(net.status);
  if (pathname.endsWith("/assistant/operations")) return json({ operations: net.operations });
  return json([]);
}

const editor = () => host.querySelector<HTMLElement>('[data-testid="page-editor"]');
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
function type(text: string): void {
  const area = editor()!.querySelector<HTMLElement>('[contenteditable="true"]')!;
  (area.querySelector("p, h1, .cm-line") ?? area).append(text);
}
async function openEditor(): Promise<void> {
  await start(EDIT);
  await vi.waitFor(() => {
    flush();
    expect(editor()).not.toBeNull();
  }, { timeout: 5000 });
}
async function refetchPage(): Promise<void> {
  await queryClient.refetchQueries({ queryKey: ["page", "default", "beta", PAGE] });
  await settle();
}

describe("a reader with `?mode=edit` in the address", () => {
  it("sees the error and not the text when the answer is 403", async () => {
    net.me = { ...bob, capabilities: { ...bob.capabilities, admin: false, user_management: false }, role: "user" };
    applyServerIdentity(net.me);
    await start(EDIT);
    await settle();
    expect(editor()).toBeNull();
    expect(host.textContent).toContain("SecretBody");
    expect(host.textContent).toContain(TITLE);

    pageFail = "403";
    await refetchPage();
    expect(host.textContent).not.toContain("SecretBody");
    expect(host.textContent).not.toContain(TITLE);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(editor()).toBeNull();
  });
});

describe("a reader with `?mode=edit` and an answer that takes the page away", () => {
  it.each(["401", "404"] as const)("%s does not keep the last text", async (failure) => {
    net.me = { ...bob, capabilities: { ...bob.capabilities, admin: false, user_management: false }, role: "user" };
    applyServerIdentity(net.me);
    await start(EDIT);
    await settle();
    expect(host.textContent).toContain("SecretBody");
    pageFail = failure;
    await refetchPage();
    expect(host.textContent).not.toContain("SecretBody");
    expect(editor()).toBeNull();
  });
});

describe("who is editing", () => {
  it("403 drops the editor and its text, without asking to leave", async () => {
    await openEditor();
    type(" MINE");
    await settle();
    const before = editor();
    expect(before).not.toBeNull();

    pageFail = "403";
    await refetchPage();
    expect(editor()).toBeNull();
    expect(host.textContent).not.toContain("MINE");
    expect(host.textContent).not.toContain("SecretBody");
    expect(host.textContent).not.toContain(TITLE);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(dialogs()).toHaveLength(0);
  });

  it.each(["network", "500", "404"] as const)("%s keeps the typed text in the editor", async (failure) => {
    await openEditor();
    type(" MINE");
    await settle();
    const before = editor();
    expect(before).not.toBeNull();

    pageFail = failure;
    await refetchPage();
    expect(editor()).toBe(before);
    expect(editor()!.textContent).toContain("MINE");
    expect(dialogs()).toHaveLength(0);
  });

  it("401 does not change: the editor keeps the typed text", async () => {
    await openEditor();
    type(" MINE");
    await settle();
    const before = editor();
    pageFail = "401";
    await refetchPage();
    expect(editor()).toBe(before);
    expect(editor()!.textContent).toContain("MINE");
  });

  it("a reader without `?mode=edit` also sees the error and not the text on 403", async () => {
    await start(READER);
    await settle();
    expect(host.textContent).toContain("SecretBody");
    pageFail = "403";
    await refetchPage();
    expect(host.textContent).not.toContain("SecretBody");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
  });
});
