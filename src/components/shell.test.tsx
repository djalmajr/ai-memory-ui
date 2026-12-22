import { render } from "@solidjs/web";
import { QueryClientProvider } from "@tanstack/solid-query";
import { RouterProvider, createMemoryHistory } from "@tanstack/solid-router";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { applyServerIdentity, type AuthMe } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";
import { createAppRouter } from "~/router";

// jsdom não tem ResizeObserver, que o popover pode usar.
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
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () { return null; };
(Document.prototype as unknown as { elementsFromPoint?: unknown }).elementsFromPoint ??= function () { return []; };

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  document.body.innerHTML = "";
});

describe("production shell UserMenu", () => {
  it("logout navigates to login and removes the protected user's data", async () => {
    const alice: AuthMe = {
      username: "alice",
      name: "Alice",
      role: "user",
      must_change_password: false,
      via: "session",
      capabilities: {
        normal_read: true,
        normal_write: true,
        admin: false,
        user_management: false,
      },
    };
    const workspace = {
      workspace_name: "alice-data",
      project_count: 1,
      page_count: 1,
      last_updated: null,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/workspaces")) {
          return new Response(JSON.stringify([workspace]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/assistant/status")) {
          return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }),
    );
    applyServerIdentity(alice);
    queryClient.mount();
    const history = createMemoryHistory({ initialEntries: ["/workspaces"] });
    const router = createAppRouter({ history });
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
    const settle = async () => {
      for (let index = 0; index < 10; index += 1) {
        await tick();
        flush();
      }
    };
    try {
      // Prazos folgados: sob carga (suíte inteira em paralelo) o primeiro
      // carregamento passou de 1 s, o padrão do vi.waitFor.
      const slow = { timeout: 5000 };
      await vi.waitFor(() => expect(host.textContent).toContain("alice-data"), slow);
      const avatar = host.querySelector<HTMLButtonElement>('button[aria-label="Alice"][data-slot="menu-trigger"]');
      expect(avatar).toBeDefined();
      avatar!.click();
      const signOutButton = await vi.waitFor(() => {
        const button = Array.from(
          host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
        ).find((candidate) => candidate.textContent?.trim() === "Sign out");
        expect(button).toBeDefined();
        return button!;
      }, slow);
      signOutButton.click();
      await vi.waitFor(() => expect(router.latestLocation.pathname).toBe("/login"), slow);
      await settle();
      expect(host.textContent).not.toContain("alice-data");
      expect(queryClient.getQueryData(["api", "workspaces"])).toBeUndefined();
    } finally {
      dispose();
      router.dispose();
      queryClient.unmount();
      applyServerIdentity(null);
      await settle();
      vi.unstubAllGlobals();
    }
  });
});
