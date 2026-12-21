import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setAuthMe, type AuthMe } from "~/lib/auth";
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

describe("queryClient identity cache cleanup", () => {
  beforeEach(() => {
    setAuthMe(null);
    queryClient.clear();
  });

  afterEach(() => {
    setAuthMe(null);
    queryClient.clear();
    flush();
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
});
