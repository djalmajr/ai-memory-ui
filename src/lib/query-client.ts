import {
  QueryClient,
  QueryCache,
  type QueryCacheNotifyEvent,
} from "@tanstack/solid-query";
import { flush } from "solid-js";

import { beforeIdentityChange, onIdentityChange } from "~/lib/auth";
import { dropHeldRows } from "~/lib/query-state";

class IdentityQueryCache extends QueryCache {
  private silent = false;

  override notify(event: QueryCacheNotifyEvent): void {
    if (!this.silent) super.notify(event);
  }

  // Solid's useQuery rebuilds a removed query and can refetch before the
  // logout navigation. Suppress only this transition's removal events.
  clearSilently(): void {
    this.silent = true;
    try {
      super.clear();
    } finally {
      this.silent = false;
    }
  }
}

const queryCache = new IdentityQueryCache();

export const queryClient = new QueryClient({
  queryCache,
  defaultOptions: {
    queries: {
      gcTime: 5 * 60 * 1000,
      retry: 1,
      staleTime: 15 * 1000,
    },
  },
});

// A screen waiting for a refetch must not be taken down with the wait open: the
// cache drops the query, its promise rejects, and the error stops the whole page
// (`REACTIVITY_HALTED`). So, before the person changes, every refetch goes back to
// the value on the screen, and `flush` makes the screens see it. Nothing here waits
// for the server. A first load has no value to go back to: it would ask again.
const unregisterLeavingHook = beforeIdentityChange(() => {
  void queryClient.cancelQueries({ predicate: (query) => query.state.data !== undefined });
  flush();
});

const unregisterIdentityHook = onIdentityChange((next) => {
  dropHeldRows();
  if (next === null) {
    queryCache.clearSilently();
  } else {
    void queryClient.resetQueries();
  }
  queryClient.getMutationCache().clear();
});

// A HMR reload evaluates this module again. Dispose the old listeners so the
// new client does not inherit a second clear operation from the old one.
import.meta.hot?.dispose(() => {
  unregisterLeavingHook();
  unregisterIdentityHook();
});
