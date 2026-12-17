import { createFileRoute } from "@tanstack/solid-router";

import { BackupsScreen } from "~/screens/backups";

function Screen() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <BackupsScreen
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

export const Route = createFileRoute("/backups")({
  component: Screen,
  validateSearch: (search: Record<string, unknown>): { q?: string } => {
    const q = search.q;
    return typeof q === "string" && q.length > 0 ? { q } : {};
  },
});