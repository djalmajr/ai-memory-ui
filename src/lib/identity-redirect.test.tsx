import { QueryClientProvider } from "@tanstack/solid-query";
import { RouterProvider, createMemoryHistory } from "@tanstack/solid-router";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { applyServerIdentity, refreshTier, signOut, type AuthMe } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";
import { createAppRouter } from "~/router";

const providerIdentity = vi.hoisted(() => ({
  active: false,
  router: undefined as unknown,
}));

vi.mock("@tanstack/solid-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,
    RouterProvider: (props: Parameters<typeof actual.RouterProvider>[0]) => {
      if (providerIdentity.active) providerIdentity.router = props.router;
      return actual.RouterProvider(props);
    },
  };
});

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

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
const bob: AuthMe = { ...alice, username: "bob", name: "Bob" };

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle(count = 20) {
  for (let index = 0; index < count; index += 1) {
    await tick();
    flush();
  }
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("identity redirect integration", () => {
  afterEach(() => {
    queryClient.clear();
    flush();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("keeps identity transitions from leaving a protected observer with another user's data", async () => {
    const workspace = {
      workspace_name: "alice-data",
      project_count: 1,
      page_count: 1,
      last_updated: null,
    };
    let currentWorkspace = workspace;
    let workspaceCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/workspaces")) {
          workspaceCalls += 1;
          return json([currentWorkspace]);
        }
        if (url.includes("/assistant/status")) return json({ error: "not found" }, 404);
        return json([]);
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

    let stage = "initial";
    const expectWorkspace = async (name: string) => {
      await vi.waitFor(() => expect(host.textContent, stage).toContain(name));
      const otherName = name === "alice-data" ? "bob-data" : "alice-data";
      expect(host.textContent).not.toContain(otherName);
    };

    try {
      await expectWorkspace("alice-data");
      expect(router.latestLocation.pathname).toBe("/workspaces");

      // A -> B directly: the mounted real useQuery is reset and refetched.
      stage = "direct A->B";
      const callsBeforeDirectSwitch = workspaceCalls;
      expect(callsBeforeDirectSwitch).toBe(1);
      currentWorkspace = { ...workspace, workspace_name: "bob-data" };
      applyServerIdentity(bob);
      await expectWorkspace("bob-data");
      expect(workspaceCalls).toBe(2);
      expect(router.latestLocation.pathname).toBe("/workspaces");

      // Return to A so the session-loss case starts with A's data.
      stage = "B->A reset";
      currentWorkspace = { ...workspace, workspace_name: "alice-data" };
      applyServerIdentity(alice);
      await expectWorkspace("alice-data");
      await settle();
      const callsBeforeNull = workspaceCalls;

      // A -> null: the guard re-evaluates, the protected screen unmounts, and
      // clearing the cache does not cause a refetch without a session.
      stage = "A->null";
      applyServerIdentity(null);
      await settle();
      expect(router.latestLocation.pathname).toBe("/login");
      expect(history.canGoBack()).toBe(false);
      expect(host.textContent).not.toContain("alice-data");
      expect(workspaceCalls).toBe(callsBeforeNull);

      // null -> B: navigating back mounts a fresh screen with B's data.
      stage = "null->B";
      currentWorkspace = { ...workspace, workspace_name: "bob-data" };
      applyServerIdentity(bob);
      await router.navigate({ to: "/workspaces" });
      await settle();
      await expectWorkspace("bob-data");

      // A -> null -> A: re-entering the same person also gets fresh data,
      // never the previous person's screen or cached rows.
      stage = "A->null->A";
      currentWorkspace = { ...workspace, workspace_name: "alice-data" };
      applyServerIdentity(alice);
      await expectWorkspace("alice-data");
      applyServerIdentity(null);
      await settle();
      expect(router.latestLocation.pathname).toBe("/login");
      expect(host.textContent).not.toContain("alice-data");
      currentWorkspace = { ...workspace, workspace_name: "alice-data" };
      applyServerIdentity(alice);
      await router.navigate({ to: "/workspaces" });
      await settle();
      await expectWorkspace("alice-data");

      // A null -> B in the same tick: an invalidate already in flight must
      // not commit the old match or strand B on the login route.
      stage = "null->B same tick";
      currentWorkspace = { ...workspace, workspace_name: "bob-data" };
      applyServerIdentity(null);
      applyServerIdentity(bob);
      await settle();
      expect(router.latestLocation.pathname).not.toBe("/login");
      await router.navigate({ to: "/workspaces" });
      await settle();
      await expectWorkspace("bob-data");

      const invalidate = vi.spyOn(router, "invalidate");
      try {
        const callsBeforeSignOut = workspaceCalls;
        await signOut();
        await router.navigate({ to: "/login" });
        await settle();
        expect(router.latestLocation.pathname).toBe("/login");
        expect(workspaceCalls).toBe(callsBeforeSignOut);
        expect(invalidate).not.toHaveBeenCalled();
      } finally {
        invalidate.mockRestore();
      }
    } finally {
      dispose();
      router.dispose();
      queryClient.unmount();
      applyServerIdentity(null);
      await settle(2);
    }
  });

  it("does not re-run the guard for the same anonymous identity or loop on /login", async () => {
    const anonymous: AuthMe = {
      username: null,
      name: null,
      role: null,
      must_change_password: false,
      via: "anonymous",
      capabilities: {
        normal_read: true,
        normal_write: false,
        admin: false,
        user_management: false,
      },
    };
    const router = createAppRouter({
      history: createMemoryHistory({ initialEntries: ["/login"] }),
    });
    await router.load();
    const invalidate = vi.spyOn(router, "invalidate");

    try {
      applyServerIdentity(anonymous);
      await settle();
      expect(router.latestLocation.pathname).toBe("/login");
      invalidate.mockClear();

      applyServerIdentity(anonymous);
      await settle();
      expect(invalidate).not.toHaveBeenCalled();

      applyServerIdentity(null);
      await settle();
      expect(router.latestLocation.pathname).toBe("/login");
      expect(invalidate).toHaveBeenCalledTimes(1);
    } finally {
      invalidate.mockRestore();
      router.dispose();
      applyServerIdentity(null);
      await settle(2);
    }
  });

  it("does not retain A's observer after a refreshTier network failure", async () => {
    const workspace = {
      workspace_name: "alice-data",
      project_count: 1,
      page_count: 1,
      last_updated: null,
    };
    let currentWorkspace = workspace;
    let failAuth = false;
    let workspaceCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/auth/me") && failAuth) throw new TypeError("Failed to fetch");
        if (url.endsWith("/api/v1/workspaces")) {
          workspaceCalls += 1;
          return json([currentWorkspace]);
        }
        if (url.includes("/assistant/status")) return json({ error: "not found" }, 404);
        return json([]);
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

    try {
      await vi.waitFor(() => expect(host.textContent).toContain("alice-data"));
      const callsBeforeRefresh = workspaceCalls;
      failAuth = true;
      await refreshTier();
      await settle();
      expect(router.latestLocation.pathname).toBe("/login");
      expect(history.canGoBack()).toBe(false);
      expect(host.textContent).not.toContain("alice-data");
      expect(workspaceCalls).toBe(callsBeforeRefresh);

      currentWorkspace = { ...workspace, workspace_name: "bob-data" };
      applyServerIdentity(bob);
      await router.navigate({ to: "/workspaces" });
      await settle();
      await vi.waitFor(() => expect(host.textContent).toContain("bob-data"));
      expect(host.textContent).not.toContain("alice-data");
    } finally {
      dispose();
      router.dispose();
      queryClient.unmount();
      applyServerIdentity(null);
      await settle(2);
    }
  });

  it("uses replace history for the synchronous fallback", async () => {
    const history = createMemoryHistory({ initialEntries: ["/workspaces"] });
    applyServerIdentity(alice);
    const router = createAppRouter({ history });
    await router.load();
    try {
      applyServerIdentity(null);
      applyServerIdentity(bob);
      await settle();
      expect(router.latestLocation.pathname).toBe("/login");
      expect(history.canGoBack()).toBe(false);
    } finally {
      router.dispose();
      applyServerIdentity(null);
      await settle(2);
    }
  });

  it("keeps the newest pending invalidation when an older one settles", async () => {
    const history = createMemoryHistory({ initialEntries: ["/workspaces"] });
    applyServerIdentity(alice);
    const router = createAppRouter({ history });
    const resolvers: Array<() => void> = [];
    const invalidate = vi.spyOn(router, "invalidate").mockImplementation(() => {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => {
        resolve = done;
      });
      resolvers.push(resolve);
      return promise;
    });
    const navigate = vi.spyOn(router, "navigate").mockImplementation(async () => {});
    try {
      applyServerIdentity(null);
      applyServerIdentity(bob);
      applyServerIdentity(null);
      expect(resolvers).toHaveLength(2);
      expect(navigate).toHaveBeenCalledTimes(1);

      resolvers[0]!();
      await settle(2);
      applyServerIdentity({ ...alice, username: "carol", name: "Carol" });
      expect(navigate).toHaveBeenCalledTimes(2);
    } finally {
      for (const resolve of resolvers) resolve();
      invalidate.mockRestore();
      navigate.mockRestore();
      router.dispose();
      applyServerIdentity(null);
      await settle(2);
    }
  });

  it("disposes the identity listener with the router", async () => {
    applyServerIdentity(alice);
    const first = createAppRouter({
      history: createMemoryHistory({ initialEntries: ["/workspaces"] }),
    });
    const firstInvalidate = vi.spyOn(first, "invalidate");
    first.dispose();
    const second = createAppRouter({
      history: createMemoryHistory({ initialEntries: ["/workspaces"] }),
    });
    const secondInvalidate = vi.spyOn(second, "invalidate");
    try {
      applyServerIdentity(null);
      await settle();
      expect(firstInvalidate).not.toHaveBeenCalled();
      expect(secondInvalidate).toHaveBeenCalledTimes(1);
    } finally {
      firstInvalidate.mockRestore();
      secondInvalidate.mockRestore();
      first.dispose();
      second.dispose();
      applyServerIdentity(null);
      await settle(2);
    }
  });

  it("index uses the exported identity-aware queryClient", async () => {
    const workspace = {
      workspace_name: "alice-data",
      project_count: 1,
      page_count: 1,
      last_updated: null,
    };
    const previousUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    document.body.innerHTML = '<div id="root"></div>';
    window.history.replaceState({}, "", "/workspaces");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/workspaces")) return json([workspace]);
        if (url.includes("/assistant/status")) return json({ error: "not found" }, 404);
        return json([]);
      }),
    );
    applyServerIdentity(alice);
    queryClient.mount();
    let indexRouter: ReturnType<typeof createAppRouter> | undefined;
    let renderedRouter: ReturnType<typeof createAppRouter> | undefined;
    providerIdentity.router = undefined;
    providerIdentity.active = true;
    try {
      const indexModule = await import("~/index");
      indexRouter = indexModule.router;
      renderedRouter = providerIdentity.router as ReturnType<typeof createAppRouter> | undefined;
      expect(renderedRouter).toBe(indexRouter);
      await vi.waitFor(() =>
        expect(document.getElementById("root")?.textContent).toContain("alice-data"),
      );
      expect(queryClient.getQueryData(["api", "workspaces"])).toEqual([workspace]);

      applyServerIdentity(null);
      await settle();
      expect(queryClient.getQueryData(["api", "workspaces"])).toBeUndefined();
      expect(document.getElementById("root")?.textContent).not.toContain("alice-data");
    } finally {
      providerIdentity.active = false;
      renderedRouter?.dispose();
      if (indexRouter && indexRouter !== renderedRouter) indexRouter.dispose();
      queryClient.unmount();
      applyServerIdentity(null);
      await settle(2);
      window.history.replaceState({}, "", previousUrl);
    }
  });
});
