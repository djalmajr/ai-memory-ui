import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { QueryClientProvider } from "@tanstack/solid-query";
import { RouterContextProvider, RouterProvider, createMemoryHistory } from "@tanstack/solid-router";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { switchLocale } from "~/lib/i18n";
import { applyServerIdentity, type AuthMe } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";
import { createAppRouter } from "~/router";
import { Avatar, LanguageSwitcher, ThemeToggle } from "~/components/user-menu";

// jsdom não tem ResizeObserver, que o popover pode usar.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
  switchLocale("en");
});

function mount(node: () => JSX.Element) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(node, host);
  return { dispose, host };
}

describe("nomes acessíveis do cabeçalho seguem o idioma", () => {
  it("botão de tema: Toggle color theme (en) e Alternar tema de cores (pt-BR)", async () => {
    const { dispose, host } = mount(() => <ThemeToggle />);
    await tick();
    const button = host.querySelector<HTMLButtonElement>('[data-testid="theme-toggle"]')!;
    expect(button.getAttribute("aria-label")).toBe("Toggle color theme");

    switchLocale("pt-BR");
    await tick();
    expect(button.getAttribute("aria-label")).toBe("Alternar tema de cores");
    dispose();
  });

  it("seletor de idioma: nome acessível traduzido e troca funciona (não é morto)", async () => {
    const { dispose, host } = mount(() => <LanguageSwitcher />);
    await tick();
    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="language-switcher"]')!;
    expect(trigger.getAttribute("aria-label")).toBe("Language");

    trigger.click();
    await tick();
    await tick();
    const portuguese = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Português",
    )!;
    expect(portuguese).toBeDefined();
    portuguese.click();
    await tick();
    expect(trigger.getAttribute("aria-label")).toBe("Idioma");
    expect(trigger.textContent?.trim()).toBe("PT");
    dispose();
  });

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
          <RouterContextProvider
            router={router}
            children={() => (
              <>
                <Avatar />
                <RouterProvider router={router} />
              </>
            )}
          />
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
      await vi.waitFor(() => expect(host.textContent).toContain("alice-data"));
      const avatar = Array.from(host.querySelectorAll("button")).find(
        (button) => button.getAttribute("aria-label") === "alice",
      );
      expect(avatar).toBeDefined();
      avatar!.click();
      await tick();
      await tick();
      const signOutButton = Array.from(host.querySelectorAll("button")).find(
        (button) => button.textContent?.trim() === "Sign out",
      );
      expect(signOutButton).toBeDefined();
      signOutButton!.click();
      await vi.waitFor(() => expect(router.latestLocation.pathname).toBe("/login"));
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
