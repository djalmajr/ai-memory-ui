import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: JSX.Element; params?: Record<string, string>; to: string }) => (
    <a data-params={JSON.stringify(props.params ?? {})} data-to={props.to}>
      {props.children}
    </a>
  ),
}));

import { AssistantProposal } from "~/components/assistant-proposal";
import { clearAssistant } from "~/lib/assistant-thread";
import { applyServerIdentity, type AuthMe } from "~/lib/auth";
import { switchLocale } from "~/lib/i18n";
import type { ProposalAction } from "~/lib/assistant-api";
import type { ThreadProposal } from "~/lib/assistant-thread";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function settle(times = 10): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await tick();
    flush();
  }
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Só as chamadas do cartão; a conferência da sessão responde à parte. */
const fetchMock = vi.fn();
const ROOT: AuthMe = {
  username: "root",
  name: "Root",
  role: "root",
  must_change_password: false,
  via: "session",
  capabilities: { normal_read: true, normal_write: true, admin: true, user_management: true },
};
const disposers: Array<() => void> = [];

beforeEach(() => {
  clearAssistant();
  switchLocale("en");
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(response({ page_id: "page-1" }));
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith("/auth/me") ? Promise.resolve(response(ROOT)) : fetchMock(input, init),
  );
  applyServerIdentity(ROOT);
  flush();
  document.cookie = "ai_memory_csrf=; path=/; max-age=0";
});

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  document.cookie = "ai_memory_csrf=; path=/; max-age=0";
});

function proposal(action: ProposalAction = "write_page", id = `proposal-${action}`): ThreadProposal {
  const base = {
    id,
    workspace: "default",
    project: "scratch",
    path: "notes/x.md",
    summary: "model summary",
    status: "pending" as const,
    error: null,
  };
  if (action === "write_page") {
    return {
      ...base,
      action,
      body: { workspace: "default", project: "scratch", path: "notes/x.md", content: "# Hello", create_only: true },
    };
  }
  if (action === "patch_page") {
    return {
      ...base,
      action,
      body: {
        workspace: "default",
        project: "scratch",
        path: "notes/x.md",
        expected_page_id: "version-1",
        edits: [
          { op: "append", target: "end_of_page", content: "appended text" },
          { op: "add_section", anchor: "## New section", content: "section body" },
          { op: "append", target: "section", anchor: "Scope", content: "\n\nscope text\n" },
          { op: "add_section", anchor: "### Deep ##", content: "\n  - nested item\n" },
          { op: "append", target: "end_of_page", anchor: "  ", content: "last" },
          { op: "append", target: "section", anchor: "#tag", content: "tagged" },
          { op: "future_op", content: "kept raw" },
        ],
      },
    };
  }
  return {
    ...base,
    action,
    body: { workspace: "default", project: "scratch", path: "notes/x.md", expected_page_id: "version-1" },
  };
}

function mount(value: ThreadProposal, onAskAgain: () => void = () => undefined) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        <AssistantProposal proposal={value} onAskAgain={onAskAgain} />
      </QueryClientProvider>
    ),
    host,
  );
  disposers.push(dispose);
  return { host, client, dispose };
}

function buttonByText(root: ParentNode, label: string): HTMLButtonElement | undefined {
  return (
    Array.from(root.querySelectorAll("button")).find(
    (element) => element.textContent?.trim() === label,
  ) ??
    root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ??
    undefined
  );
}

async function openPreview(host: HTMLElement): Promise<HTMLElement> {
  buttonByText(host, "Preview")!.click();
  await settle();
  const panel = host.querySelector<HTMLElement>('[data-slot="trace-collapsible-content"]');
  if (!panel) throw new Error("collapsible panel not found");
  return panel;
}

function typeInto(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function press(input: HTMLInputElement, init: KeyboardEventInit = {}): boolean {
  return input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }));
}

describe("assistant proposal cards", () => {
  it("write preview uses Collapsible and shows the raw content", async () => {
    const mounted = mount(proposal("write_page"));
    await settle();
    expect(mounted.host.querySelector("details")).toBeNull();
    const preview = await openPreview(mounted.host);
    expect(preview.textContent).toContain("# Hello");
    expect(mounted.host.textContent).toContain("Create page");
  });

  it("patch preview says where each text goes, in words, and links the page", async () => {
    const mounted = mount(proposal("patch_page"));
    await settle();
    const preview = await openPreview(mounted.host);
    const texts = Array.from(preview.querySelectorAll("pre")).map((pre) => [
      pre.previousElementSibling!.textContent,
      pre.textContent,
    ]);
    expect(texts).toEqual([
      ["At the end of the page", "appended text"],
      ["New section “New section”", "section body"],
      ["In the section “Scope”", "scope text"],
      ["New subsection “Deep”", "  - nested item"],
      ["At the end of the page", "last"],
      ["In the section “#tag”", "tagged"],
      ["Append to page", '{"op":"future_op","content":"kept raw"}'],
    ]);
    const link = mounted.host.querySelector('a[data-to="/s/$workspace/$project/pages/$"]');
    expect(JSON.parse(link?.getAttribute("data-params") ?? "{}")).toEqual({
      _splat: "notes/x.md",
      project: "scratch",
      workspace: "default",
    });
  });

  it("delete preview shows the path and the card has a labelled path field", async () => {
    const mounted = mount(proposal("delete_page"));
    await settle();
    const preview = await openPreview(mounted.host);
    expect(mounted.host.textContent).toContain("Delete page");
    expect(preview.textContent).toContain("notes/x.md");
    expect(mounted.host.querySelector("input")?.getAttribute("aria-label")).not.toBeNull();
    expect(mounted.host.textContent).toContain("Type notes/x.md to confirm");
  });

  it("[M6] confirm executes directly, sends the exact body once with CSRF and refreshes the screens beside it", async () => {
    document.cookie = "ai_memory_csrf=card-csrf; path=/";
    const value = proposal("write_page");
    const mounted = mount(value);
    const keys = [
      ["pages", "default", "scratch"],
      ["page", "default", "scratch", "notes/x.md"],
      ["recent", "default", "scratch"],
      ["project-overview", "default", "scratch"],
      ["api", "workspaces"],
      ["graph"],
      // Outra página pode estar aberta no editor: o corpo dela não é refeito.
      ["page", "default", "scratch", "notes/other.md"],
      ["assistant", "status"],
    ];
    for (const key of keys) mounted.client.setQueryData(key, { seeded: true });
    await settle();
    buttonByText(mounted.host, "Confirm")!.click();
    await settle();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/management/v1/pages/write");
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("include");
    expect((init?.headers as Record<string, string>)["X-CSRF-Token"]).toBe("card-csrf");
    expect(JSON.parse(init?.body as string)).toEqual(value.body);
    expect(keys.filter((key) => mounted.client.getQueryState(key)?.isInvalidated)).toEqual(
      keys.slice(0, 6),
    );
    expect(mounted.host.querySelector("[data-status]")?.getAttribute("data-status")).toBe("done");
    expect(mounted.host.querySelector('a[data-to="/s/$workspace/$project/pages/$"]')).not.toBeNull();
  });

  it("running disables the card actions, shows progress and never opens a dialog", async () => {
    let resolveFetch!: (value: Response) => void;
    fetchMock.mockReset();
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );
    const mounted = mount(proposal("write_page"));
    await settle();
    buttonByText(mounted.host, "Confirm")!.click();
    await settle();
    expect(mounted.host.querySelector("[data-status]")?.getAttribute("data-status")).toBe("running");
    expect(buttonByText(mounted.host, "Confirm")?.getAttribute("aria-disabled")).toBe("true");
    expect(buttonByText(mounted.host, "Cancel")?.disabled).toBe(true);
    expect(mounted.host.querySelector('[role="status"]')?.textContent).toContain("Running");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    resolveFetch(response({ page_id: "page-1" }));
    await settle();
  });

  it("[M1] delete disables the destructive action until the path is exact and never trims", async () => {
    const value = proposal("delete_page");
    const mounted = mount(value);
    await settle();
    const input = mounted.host.querySelector<HTMLInputElement>("input")!;
    const confirm = () => buttonByText(mounted.host, "Delete")!;
    expect(confirm().disabled).toBe(true);
    expect(confirm().getAttribute("data-variant")).toBe("destructive");
    typeInto(input, "notes/wrong.md");
    await settle();
    expect(confirm().disabled).toBe(true);
    typeInto(input, ` ${value.path} `);
    await settle();
    expect(confirm().disabled).toBe(true);
    typeInto(input, value.path);
    await settle();
    expect(confirm().disabled).toBe(false);
    confirm().click();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/management/v1/pages/delete");
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual(value.body);
  });

  it("[M2] Enter with the wrong path or during IME composition does not confirm", async () => {
    const value = proposal("delete_page");
    const mounted = mount(value);
    await settle();
    const input = mounted.host.querySelector<HTMLInputElement>("input")!;
    typeInto(input, "notes/wrong.md");
    await settle();
    expect(press(input)).toBe(false);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();

    typeInto(input, value.path);
    await settle();
    const composing = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true });
    expect(input.dispatchEvent(composing)).toBe(true);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    const legacy = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(legacy, "keyCode", { value: 229 });
    expect(input.dispatchEvent(legacy)).toBe(true);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();

    expect(press(input)).toBe(false);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("delete hides the path field once the page is gone or the proposal is discarded", async () => {
    const value = proposal("delete_page", "gone");
    const mounted = mount(value);
    await settle();
    typeInto(mounted.host.querySelector<HTMLInputElement>("input")!, value.path);
    await settle();
    buttonByText(mounted.host, "Delete")!.click();
    await settle();
    expect(mounted.host.querySelector("[data-status]")?.getAttribute("data-status")).toBe("done");
    expect(mounted.host.querySelector("input")).toBeNull();

    const other = mount(proposal("delete_page", "discarded"));
    await settle();
    buttonByText(other.host, "Cancel")!.click();
    await settle();
    expect(other.host.querySelector("input")).toBeNull();
  });

  it("delete retry keeps the typed path and stays disabled while it does not match", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("network down"));
    const value = proposal("delete_page", "retry-delete");
    const mounted = mount(value);
    await settle();
    const input = () => mounted.host.querySelector<HTMLInputElement>("input")!;
    typeInto(input(), value.path);
    await settle();
    buttonByText(mounted.host, "Delete")!.click();
    await settle();
    expect(input().value).toBe(value.path);
    const retry = () => buttonByText(mounted.host, "Try again")!;
    expect(retry().disabled).toBe(false);
    typeInto(input(), "notes/wrong.md");
    await settle();
    expect(retry().disabled).toBe(true);
    typeInto(input(), value.path);
    await settle();
    retry().click();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("confirm keeps the focus on the button, and a late result does not take it from elsewhere", async () => {
    let resolveFetch: (value: Response) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { resolveFetch = resolve; }));
    const mounted = mount(proposal("write_page", "focus"));
    const elsewhere = document.createElement("textarea");
    document.body.appendChild(elsewhere);
    await settle();
    const confirm = buttonByText(mounted.host, "Confirm")!;
    confirm.focus();
    confirm.click();
    await settle();
    expect(document.activeElement).toBe(confirm);
    elsewhere.focus();
    resolveFetch(response({ page_id: "page-1" }));
    await settle();
    expect(mounted.host.querySelector("[data-status]")?.getAttribute("data-status")).toBe("done");
    expect(document.activeElement).toBe(elsewhere);
  });

  it("a late result does not take the focus after a click on plain page text", async () => {
    let resolveFetch: (value: Response) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { resolveFetch = resolve; }));
    const mounted = mount(proposal("write_page", "focus-body"));
    await settle();
    buttonByText(mounted.host, "Confirm")!.click();
    await settle();
    const card = mounted.host.querySelector<HTMLElement>("[data-proposal-id]")!;
    const confirm = buttonByText(mounted.host, "Confirm")!;
    expect(document.activeElement).toBe(confirm);
    confirm.blur();
    expect(document.activeElement).toBe(document.body);
    resolveFetch(response({ page_id: "page-1" }));
    await settle();
    expect(card.getAttribute("data-status")).toBe("done");
    expect(document.activeElement).toBe(document.body);
  });

  it("[3] a pending card is an Item with cancel, then confirm, in the footer; deletion confirms in destructive", async () => {
    const icons = new Set<string>();
    for (const [action, confirm] of [
      ["write_page", ["Confirm", "default"]],
      ["patch_page", ["Confirm", "default"]],
      ["delete_page", ["Delete", "destructive"]],
    ] as const) {
      const { host } = mount(proposal(action, `item-${action}`));
      await settle();
      const item = host.querySelector('[data-proposal-id] > [data-slot="item"]')!;
      icons.add(item.querySelector('[data-slot="item-media"] svg')!.innerHTML);
      const header = item.querySelector(':scope > [data-slot="action-header"]')!;
      expect(header.querySelector('[data-slot="item-title"]')).not.toBeNull();
      expect([...header.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"))).toEqual([]);
      expect(item.querySelector('[data-slot="item-content"] [data-slot="item-description"]')).not.toBeNull();
      const actions = [...item.querySelectorAll<HTMLElement>(':scope > [data-slot="item-actions"] button')];
      expect(actions.map((button) => [button.textContent, button.dataset.variant])).toEqual([["Cancel", "outline"], [...confirm]]);
      for (const button of actions) expect(button.dataset.size).toBe("sm");
    }
    expect(icons.size).toBe(3);
  });

  it("[3] the answered card shrinks to a line with the action, the page and its link", async () => {
    fetchMock.mockImplementation(async () => response({ page_id: "page-1" }));
    const done = mount(proposal("write_page", "shrink-done"));
    const dismissed = mount(proposal("patch_page", "shrink-dismissed"));
    await settle();
    buttonByText(done.host, "Confirm")!.click();
    buttonByText(dismissed.host, "Cancel")!.click();
    await settle();
    for (const [host, action, outcome, icon] of [
      [done.host, "Create page", "done", "M20 6 9 17l-5-5"],
      [dismissed.host, "Append to page", "cancelled", "M18 6 6 18"],
    ] as const) {
      expect(host.querySelector("[data-status]")!.getAttribute("data-status")).toBe(
        outcome === "done" ? "done" : "dismissed",
      );
      expect(host.querySelector('[data-slot="item"]')).toBeNull();
      const line = host.querySelector('[data-slot="trace-line"]')!;
      expect(line.textContent).toContain(action);
      expect(line.textContent).toContain("default/scratch/notes/x.md");
      expect(line.querySelector("svg path")!.getAttribute("d")).toBe(icon);
      expect(line.querySelector("a")!.textContent).toBe("notes/x.md");
      expect(line.querySelector("a")!.classList.contains("text-primary"), "contraste no escuro").toBe(false);
      expect(line.querySelector('[role="status"]')!.textContent).toBe(outcome);
    }
  });

  it("[3] a failure stays an open card", async () => {
    fetchMock.mockImplementation(async () => response({ error: "boom" }, 500));
    const { host } = mount(proposal("write_page", "stays-open"));
    await settle();
    buttonByText(host, "Confirm")!.click();
    await settle();
    expect(host.querySelector("[data-status]")!.getAttribute("data-status")).toBe("failed");
    expect(host.querySelector('[data-slot="item"] [role="alert"]')).not.toBeNull();
    expect(host.querySelector('[data-slot="trace-description"]'), "sem a linha do desfecho").toBeNull();
  });

  it("[3] a focus inside the card moves to the card when its contents leave", async () => {
    let resolveFetch: (value: Response) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { resolveFetch = resolve; }));
    const { host } = mount(proposal("write_page", "focus-inside"));
    await settle();
    const card = host.querySelector<HTMLElement>("[data-proposal-id]")!;
    buttonByText(host, "Confirm")!.click();
    await settle();
    const preview = buttonByText(host, "Preview")!;
    preview.focus();
    resolveFetch(response({ page_id: "page-1" }));
    await settle();
    expect(card.getAttribute("data-status")).toBe("done");
    expect(preview.isConnected).toBe(false);
    expect(document.activeElement).toBe(card);
  });

  it("[M7] discard does not POST and leaves focus on the card", async () => {
    const mounted = mount(proposal("write_page"));
    await settle();
    const discard = buttonByText(mounted.host, "Cancel")!;
    discard.focus();
    discard.click();
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mounted.host.querySelector("[data-status]")?.getAttribute("data-status")).toBe("dismissed");
    expect(document.activeElement).toBe(mounted.host.querySelector("[data-proposal-id]"));
  });

  it("[M3] a same-tick double click sends one page request", async () => {
    const resolvers: Array<(value: Response) => void> = [];
    fetchMock.mockImplementation(
      () => new Promise<Response>((resolve) => resolvers.push(resolve)),
    );
    const mounted = mount(proposal("write_page", "double-page"));
    await settle();
    const confirm = buttonByText(mounted.host, "Confirm")!;
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const resolve of resolvers) resolve(response({ page_id: "page-1" }));
    await settle();
  });

  it("shows localized errors and only offers retry where it makes sense", async () => {
    const cases = [
      { status: 403, error: "no_write_access", text: "you do not have write access here", retry: false },
      { status: 403, error: "csrf", text: "generic error", retry: false },
      { status: 409, error: "conflict", text: "the page changed since the proposal", retry: false },
      { status: 422, error: "rejected", text: "refused by the admission policy", retry: false },
      { status: 404, error: "not_found", text: "project or page not found", retry: false },
      { status: 500, error: "internal_error", text: "generic error", retry: true },
      { status: 413, error: "content_too_large", text: "content is too large", retry: false },
    ] as const;
    for (const item of cases) {
      fetchMock.mockReset();
      fetchMock.mockResolvedValueOnce(response({ error: item.error }, item.status));
      const mounted = mount(proposal("write_page", `error-${item.status}-${item.error}`));
      await settle();
      buttonByText(mounted.host, "Confirm")!.click();
      await settle();
      expect(mounted.host.querySelector('[role="alert"]')?.textContent).toContain(item.text);
      expect(buttonByText(mounted.host, "Try again") !== undefined).toBe(item.retry);
      if (item.status === 409) expect(buttonByText(mounted.host, "Ask the assistant again")).toBeDefined();
    }
  });

  it("network failure offers direct retry and route-missing hides confirmation", async () => {
    fetchMock.mockReset();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const network = mount(proposal("write_page", "network"));
    await settle();
    buttonByText(network.host, "Confirm")!.click();
    await settle();
    expect(network.host.querySelector('[role="alert"]')?.textContent).toContain("generic error");
    buttonByText(network.host, "Try again")!.click();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(response({ error: "not found" }, 404));
    const missing = mount(proposal("write_page", "missing"));
    await settle();
    buttonByText(missing.host, "Confirm")!.click();
    await settle();
    expect(missing.host.querySelector('[role="alert"]')?.textContent).toContain(
      "The server does not accept page actions.",
    );
    expect(buttonByText(missing.host, "Confirm")).toBeUndefined();
  });

  it("conflict asks the assistant again instead of retrying the POST", async () => {
    const askAgain = vi.fn();
    fetchMock.mockResolvedValueOnce(response({ error: "conflict" }, 409));
    const mounted = mount(proposal("write_page", "conflict"), askAgain);
    await settle();
    buttonByText(mounted.host, "Confirm")!.click();
    await settle();
    buttonByText(mounted.host, "Ask the assistant again")!.click();
    await settle();
    expect(askAgain).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(buttonByText(mounted.host, "Try again")).toBeUndefined();
  });

  it("keeps the typed delete path through running and failed states", async () => {
    let resolveFetch!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((resolve) => { resolveFetch = resolve; }),
    );
    const value = proposal("delete_page", "stable-path");
    const mounted = mount(value);
    await settle();
    const input = mounted.host.querySelector<HTMLInputElement>("input")!;
    typeInto(input, value.path);
    await settle();
    buttonByText(mounted.host, "Delete")!.click();
    await settle();
    expect(input.value).toBe(value.path);
    resolveFetch(response({ error: "boom" }, 500));
    await settle();
    expect(mounted.host.querySelector("input")?.value).toBe(value.path);
    expect(mounted.host.querySelector("[data-status]")?.getAttribute("data-status")).toBe("failed");
  });

  it("shows the whole summary before confirming", async () => {
    const value = proposal("write_page");
    value.summary = "line 1\nline 2\nline 3";
    const mounted = mount(value);
    await settle();
    const summary = mounted.host.querySelector<HTMLElement>('[data-slot="item-description"]')!;
    expect(summary.textContent).toBe(value.summary);
    expect(summary.className).not.toContain("line-clamp-2");
    expect(summary.className).toContain("whitespace-pre-wrap");
  });

  it("has no empty line when the engine sends no summary", async () => {
    const value = proposal("write_page");
    value.summary = " ";
    const mounted = mount(value);
    await settle();
    expect(mounted.host.querySelector('[data-slot="item-description"]')).toBeNull();
  });

  it("summary and path are text, never HTML", async () => {
    const value = proposal("write_page");
    value.summary = '<img src=summary onerror="globalThis.summaryPwned=true">';
    value.path = 'notes/<img src=path onerror="globalThis.pathPwned=true">.md';
    const mounted = mount(value);
    await settle();
    expect(mounted.host.querySelector("img")).toBeNull();
    expect(mounted.host.textContent).toContain(value.summary);
    expect(mounted.host.textContent).toContain(value.path);
  });

  it("controlled path input preserves the caret when editing in the middle", async () => {
    const mounted = mount(proposal("delete_page", "caret"));
    await settle();
    const input = mounted.host.querySelector<HTMLInputElement>("input")!;
    input.focus();
    typeInto(input, "ab");
    await settle();
    input.value = "aXb";
    input.setSelectionRange(2, 2);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    await settle();
    expect(input.value).toBe("aXb");
    expect(input.selectionStart).toBe(2);
  });
});
