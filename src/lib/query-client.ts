import { QueryClient } from "@tanstack/solid-query";

import { onIdentityChange } from "~/lib/auth";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: 5 * 60 * 1000,
      retry: 1,
      staleTime: 15 * 1000,
    },
  },
});

const unregisterIdentityHook = onIdentityChange(() => {
  queryClient.clear();
});

// A HMR reload evaluates this module again. Dispose the old listener so the
// new client does not inherit a second clear operation from the old one.
import.meta.hot?.dispose(unregisterIdentityHook);
