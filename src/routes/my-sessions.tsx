import { createFileRoute } from "@tanstack/solid-router";

import { MySessionsScreen } from "~/screens/my-sessions";

function Screen() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <MySessionsScreen
      onQueryChange={(q) =>
        void navigate({
          replace: true,
          search: (prev) => ({ ...prev, q: q.length > 0 ? q : undefined }),
        })
      }
      query={search().q}
    />
  );
}

export const Route = createFileRoute("/my-sessions")({
  component: Screen,
  validateSearch: (search: Record<string, unknown>): { q?: string } => {
    const q = search.q;
    return typeof q === "string" && q.length > 0 ? { q } : {};
  },
});