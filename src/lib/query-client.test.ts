import { QueryObserver } from "@tanstack/query-core";
import { useQuery } from "@tanstack/solid-query";
import { createRoot, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAuthMe, signOut, type AuthMe } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";

const userA: AuthMe = {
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
const userB: AuthMe = { ...userA, username: "bob", name: "Bob" };
const identityQueryKey = ["identity-cache-test"] as const;
const observerQueryKey = ["identity-cache-observer"] as const;
const inFlightQueryKey = ["identity-cache-in-flight"] as const;
const realObserverQueryKey = ["identity-cache-real-observer"] as const;

describe("queryClient identity cache cleanup", () => {
  beforeEach(() => {
    setAuthMe(null);
    queryClient.clear();
  });

  afterEach(() => {
    setAuthMe(null);
    queryClient.clear();
    flush();
    vi.unstubAllGlobals();
  });

  it("removes the previous user's query data when the identity changes", () => {
    setAuthMe(userA);
    queryClient.setQueryData(identityQueryKey, "alice");
    expect(queryClient.getQueryData(identityQueryKey)).toBe("alice");

    setAuthMe(userB);

    // The listener runs synchronously from setAuthMe, before the signal flush.
    expect(queryClient.getQueryData(identityQueryKey)).toBeUndefined();
    flush();
  });

  it("does not clear the cache again when the same identity is set twice", () => {
    setAuthMe(userA);
    queryClient.setQueryData(identityQueryKey, "alice");

    setAuthMe(userA);
    setAuthMe(userA);

    expect(queryClient.getQueryData(identityQueryKey)).toBe("alice");
    flush();
  });

  it("refetches a mounted observer with the next user's data", async () => {
    queryClient.mount();
    setAuthMe(userA);
    let calls = 0;
    const observer = new QueryObserver(queryClient, {
      queryKey: observerQueryKey,
      staleTime: 0,
      queryFn: async () => {
        calls += 1;
        return calls === 1 ? "alice-data" : "bob-data";
      },
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      await vi.waitFor(() => {
        expect(observer.getCurrentResult().data).toBe("alice-data");
      });
      expect(calls).toBe(1);

      setAuthMe(userB);

      await vi.waitFor(() => {
        expect(observer.getCurrentResult().data).toBe("bob-data");
      });
      expect(calls).toBe(2);
    } finally {
      unsubscribe();
      queryClient.unmount();
    }
  });

  it("clears the cache without refetching when the identity is removed", async () => {
    queryClient.mount();
    setAuthMe(userA);
    let calls = 0;
    const observer = new QueryObserver(queryClient, {
      queryKey: observerQueryKey,
      staleTime: 0,
      queryFn: async () => {
        calls += 1;
        return "alice-data";
      },
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      await vi.waitFor(() => {
        expect(observer.getCurrentResult().data).toBe("alice-data");
      });
      expect(calls).toBe(1);

      setAuthMe(null);

      expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(calls).toBe(1);
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    } finally {
      unsubscribe();
      queryClient.unmount();
    }
  });

  it("real useQuery does not refetch after signOut clears the cache", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
    queryClient.mount();
    setAuthMe(userA);
    let calls = 0;
    let dispose: (() => void) | undefined;
    let readData!: () => unknown;
    createRoot((rootDispose) => {
      dispose = rootDispose;
      const result = useQuery(
        () => ({
          queryKey: realObserverQueryKey,
          staleTime: 0,
          queryFn: async () => {
            calls += 1;
            return "alice-data";
          },
        }),
        () => queryClient,
      );
      readData = () => result.data;
    });
    try {
      await vi.waitFor(() => expect(readData()).toBe("alice-data"));
      expect(calls).toBe(1);

      await signOut();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(calls).toBe(1);
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    } finally {
      dispose?.();
      queryClient.unmount();
    }
  });

  it("clears mutations when the identity changes or is removed", async () => {
    setAuthMe(userA);
    const first = queryClient.getMutationCache().build(queryClient, {
      mutationFn: async () => "first",
    });
    await first.execute(undefined as never);
    expect(queryClient.getMutationCache().getAll()).toHaveLength(1);

    setAuthMe(userB);
    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);

    const second = queryClient.getMutationCache().build(queryClient, {
      mutationFn: async () => "second",
    });
    await second.execute(undefined as never);
    expect(queryClient.getMutationCache().getAll()).toHaveLength(1);

    setAuthMe(null);
    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
  });

  it("does not restore an in-flight query after the identity reset", async () => {
    setAuthMe(userA);
    let resolveA!: (value: string) => void;
    const pending = queryClient.fetchQuery({
      queryKey: inFlightQueryKey,
      queryFn: () =>
        new Promise<string>((resolve) => {
          resolveA = resolve;
        }),
    });
    const settled = pending.then(
      (value) => ({ value }),
      (error) => ({ error: String(error) }),
    );
    await vi.waitFor(() => expect(resolveA).toBeDefined());

    setAuthMe(userB);
    resolveA("alice-secret");
    await settled;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(queryClient.getQueryData(inFlightQueryKey)).toBeUndefined();
  });
});
