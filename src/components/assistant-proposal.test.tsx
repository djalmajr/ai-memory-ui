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

const fetchMock = vi.fn();
const disposers: Array<() => void> = [];

beforeEach(() => {
  clearAssistant();
  switchLocale("en");
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(response({ page_id: "page-1" }));
  vi.stubGlobal("fetch", fetchMock);
  document.cookie = "ai_memory_csrf=; path=/; max-age=0";
});

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  document.cookie = "ai_memory_csrf=; path=/; max-age=0";
});

function proposal(action: ProposalAction = "write_page"): ThreadProposal {
  const base = {
    id: `proposal-${action}`,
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
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        <AssistantProposal proposal={value} onAskAgain={onAskAgain} />
      </QueryClientProvider>
    ),
    host,
  );
  disposers.push(dispose);
  return { host, client, invalidate };
}

function buttonByText(root: ParentNode, label: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll("button")).find(
    (element) => element.textContent?.trim() === label,
  );
}

function dialog(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!element) throw new Error("dialog not found");
  return element;
}

async function openConfirm(host: HTMLElement): Promise<HTMLElement> {
  buttonByText(host, "Confirm")!.click();
  await settle();
  return dialog();
}

async function confirmWrite(host: HTMLElement): Promise<void> {
  const dlg = await openConfirm(host);
  buttonByText(dlg, "Confirm")!.click();
  await settle();
}

describe("assistant proposal cards", () => {
  it("write preview shows the raw content in the collapsible block", async () => {
    const mounted = mount(proposal("write_page"));
    await settle();
    const preview = mounted.host.querySelector("details");
    expect(preview?.textContent).toContain("# Hello");
    expect(mounted.host.textContent).toContain("Create page");
  });

  it("patch preview shows append and add_section edits", async () => {
    const mounted = mount(proposal("patch_page"));
    await settle();
    const preview = mounted.host.querySelector("details");
    expect(preview?.textContent).toContain("append");
    expect(preview?.textContent).toContain("appended text");
    expect(preview?.textContent).toContain("add_section");
    expect(preview?.textContent).toContain("section body");
    const link = mounted.host.querySelector('a[data-to="/s/$workspace/$project/pages/$"]');
    expect(JSON.parse(link?.getAttribute("data-params") ?? "{}")).toEqual({
      _splat: "notes/x.md",
      project: "scratch",
      workspace: "default",
    });
  });

  it("delete preview shows the path", async () => {
    const mounted = mount(proposal("delete_page"));
    await settle();
    const preview = mounted.host.querySelector("details");
    expect(mounted.host.textContent).toContain("Delete page");
    expect(preview?.textContent).toContain("notes/x.md");
  });

  it("confirm opens a dialog, sends the exact body with CSRF once, and invalidates both queries", async () => {
    document.cookie = "ai_memory_csrf=card-csrf; path=/";
    const value = proposal("write_page");
    const mounted = mount(value);
    await settle();
    const dlg = await openConfirm(mounted.host);
    const confirm = buttonByText(dlg, "Confirm")!;
    confirm.click();
    confirm.click();
    await settle();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/management/v1/pages/write");
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("include");
    expect((init?.headers as Record<string, string>)["X-CSRF-Token"]).toBe("card-csrf");
    expect(JSON.parse(init?.body as string)).toEqual(value.body);
    expect(mounted.invalidate).toHaveBeenCalledWith({
      queryKey: ["pages", "default", "scratch"],
    });
    expect(mounted.invalidate).toHaveBeenCalledWith({
      queryKey: ["page", "default", "scratch", "notes/x.md"],
    });
    expect(mounted.host.textContent).toContain("done");
    expect(mounted.host.querySelector('a[data-to="/s/$workspace/$project/pages/$"]')).not.toBeNull();
  });

  it("running disables the card and dialog confirmation buttons", async () => {
    let resolveFetch!: (value: Response) => void;
    fetchMock.mockReset();
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );
    const mounted = mount(proposal("write_page"));
    await settle();
    const dlg = await openConfirm(mounted.host);
    buttonByText(dlg, "Confirm")!.click();
    await settle();
    expect(mounted.host.querySelector("[data-status]")?.getAttribute("data-status")).toBe("running");
    expect(buttonByText(mounted.host, "Confirm")?.disabled).toBe(true);
    expect(buttonByText(dlg, "Confirm")?.disabled).toBe(true);
    resolveFetch(response({ page_id: "page-1" }));
    await settle();
  });

  it("delete requires the exact page name and sends one POST", async () => {
    const value = proposal("delete_page");
    const mounted = mount(value);
    await settle();
    const dlg = await openConfirm(mounted.host);
    const input = dlg.querySelector<HTMLInputElement>("input")!;
    const confirm = () => buttonByText(dlg, "Confirm")!;
    expect(confirm().disabled).toBe(true);
    input.value = "notes/wrong.md";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(confirm().disabled).toBe(true);
    input.value = "notes/x.md";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(confirm().disabled).toBe(false);
    confirm().click();
    confirm().click();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/management/v1/pages/delete");
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual(value.body);
  });

  it("discard does not POST and cancel returns to pending", async () => {
    const mounted = mount(proposal("write_page"));
    await settle();
    buttonByText(mounted.host, "Discard")!.click();
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mounted.host.querySelector("[data-status]")?.getAttribute("data-status")).toBe("dismissed");

    const other = mount(proposal("write_page"));
    await settle();
    const trigger = buttonByText(other.host, "Confirm")!;
    trigger.focus();
    const dlg = await openConfirm(other.host);
    buttonByText(dlg, "Cancel")!.click();
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(other.host.querySelector("[data-status]")?.getAttribute("data-status")).toBe("pending");
    expect(document.activeElement).toBe(trigger);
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
      const mounted = mount(proposal("write_page"));
      await settle();
      await confirmWrite(mounted.host);
      expect(mounted.host.querySelector('[role="alert"]')?.textContent).toContain(item.text);
      expect(buttonByText(mounted.host, "Try again") !== undefined).toBe(item.retry);
      if (item.status === 409) expect(buttonByText(mounted.host, "Ask the assistant again")).toBeDefined();
    }
  });

  it("network failure offers retry and route-missing hides confirmation", async () => {
    fetchMock.mockReset();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const network = mount(proposal("write_page"));
    await settle();
    await confirmWrite(network.host);
    expect(network.host.querySelector('[role="alert"]')?.textContent).toContain("generic error");
    expect(buttonByText(network.host, "Try again")).toBeDefined();

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(response({ error: "not found" }, 404));
    const missing = mount(proposal("write_page"));
    await settle();
    await confirmWrite(missing.host);
    expect(missing.host.querySelector('[role="alert"]')?.textContent).toContain(
      "The server does not accept page actions.",
    );
    expect(buttonByText(missing.host, "Confirm")).toBeUndefined();
  });

  it("conflict asks the assistant again instead of retrying the POST", async () => {
    const askAgain = vi.fn();
    fetchMock.mockResolvedValueOnce(response({ error: "conflict" }, 409));
    const mounted = mount(proposal("write_page"), askAgain);
    await settle();
    await confirmWrite(mounted.host);
    buttonByText(mounted.host, "Ask the assistant again")!.click();
    await settle();
    expect(askAgain).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(buttonByText(mounted.host, "Try again")).toBeUndefined();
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
});
