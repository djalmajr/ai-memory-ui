import {
  QueryClient,
  QueryCache,
  type QueryCacheNotifyEvent,
} from "@tanstack/solid-query";

import { onIdentityChange } from "~/lib/auth";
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

const unregisterIdentityHook = onIdentityChange((next) => {
  dropHeldRows();
  if (next === null) {
    queryCache.clearSilently();
  } else {
    void queryClient.resetQueries();
  }
  queryClient.getMutationCache().clear();
});

// A HMR reload evaluates this module again. Dispose the old listener so the
// new client does not inherit a second clear operation from the old one.
import.meta.hot?.dispose(unregisterIdentityHook);
