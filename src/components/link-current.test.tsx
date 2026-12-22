import { render } from "@solidjs/web";
import { QueryClientProvider } from "@tanstack/solid-query";
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/solid-router";
import type { JSX } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PagePathBreadcrumb } from "~/components/page-reader";
import { ScopeBreadcrumb, Shell } from "~/components/shell";
import { applyServerIdentity } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";

// Com o roteador de verdade: ele escreve `aria-current` por conta própria, o
// que um `Link` falso não mostra.

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.getAnimations ??= function () { return []; };

const disposers: Array<() => void> = [];
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function mountAt(path: string, component: () => JSX.Element): Promise<HTMLElement> {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
  applyServerIdentity({
    username: "root",
    name: "Root",
    role: "root",
    must_change_password: false,
    via: "session",
    capabilities: { normal_read: true, normal_write: true, admin: true, user_management: true },
  });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [path] }),
    routeTree: createRootRoute({ component, notFoundComponent: () => null }),
  });
  await router.load();
  const host = document.createElement("div");
  document.body.appendChild(host);
  disposers.push(
    render(
      () => (
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router as never} />
        </QueryClientProvider>
      ),
      host,
    ),
  );
  for (let index = 0; index < 5; index += 1) {
    await tick();
    flush();
  }
  return host;
}

function currentTexts(host: HTMLElement): string[] {
  return Array.from(host.querySelectorAll("[aria-current]")).map((element) => (element.textContent ?? "").trim());
}

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("only the open page is announced as current", () => {
  it("the reader breadcrumb marks the page, not the project it belongs to", async () => {
    const host = await mountAt("/s/e2e-ws/e2e-proj/pages/notes/a.md", () => (
      <PagePathBreadcrumb path="notes/a.md" project="e2e-proj" workspace="e2e-ws" />
    ));
    expect(Array.from(host.querySelectorAll("a")).map((link) => link.textContent?.trim())).toContain("e2e-proj");
    expect(currentTexts(host)).toEqual(["a.md"]);
  });

  it("the sidebar marks the open screen, not the wiki or the back link", async () => {
    const host = await mountAt("/s/e2e-ws/e2e-proj/sessions", () => (
      <Shell heading="Sessions" level="scope" scope={{ workspace: "e2e-ws", project: "e2e-proj" }}>
        <div />
      </Shell>
    ));
    const nav = host.querySelector<HTMLElement>('[data-slot="sidebar"]') ?? host;
    expect(Array.from(nav.querySelectorAll("a")).map((link) => link.textContent?.trim())).toContain("Wiki");
    expect(currentTexts(nav)).toEqual(["Sessions by agent"]);
  });

  it("on the wiki itself, neither the back link nor the breadcrumb project is announced", async () => {
    const scope = { workspace: "e2e-ws", project: "e2e-proj" };
    const host = await mountAt("/s/e2e-ws/e2e-proj", () => (
      <Shell heading={<ScopeBreadcrumb scope={scope} screen="Wiki" />} level="scope" scope={scope} screen="Wiki">
        <div />
      </Shell>
    ));
    const selfLinks = Array.from(host.querySelectorAll<HTMLAnchorElement>('a[href="/s/e2e-ws/e2e-proj"]'));
    expect(selfLinks.map((link) => link.textContent?.trim())).toEqual(
      expect.arrayContaining(["e2e-ws/e2e-proj", "Wiki", "e2e-proj"]),
    );
    const current = Array.from(host.querySelectorAll("[aria-current]"));
    const nav = host.querySelector('[data-slot="sidebar"]') ?? host;
    expect(current.filter((element) => nav.contains(element)).map((element) => element.textContent?.trim())).toEqual(["Wiki"]);
    expect(currentTexts(host.querySelector<HTMLElement>('[data-slot="breadcrumb"]')!)).toEqual(["Wiki"]);
  });
});
