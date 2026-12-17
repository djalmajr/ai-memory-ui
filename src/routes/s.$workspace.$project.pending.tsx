import { createFileRoute } from "@tanstack/solid-router";

import { ScopePendingScreen } from "~/screens/scope-pending";

function Screen() {
  const params = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ScopePendingScreen
      onQueryChange={(q) =>
        void navigate({
          params: params(),
          replace: true,
          search: (prev) => ({ ...prev, q: q.length > 0 ? q : undefined }),
        })
      }
      project={params().project}
      query={search().q}
      workspace={params().workspace}
    />
  );
}

export const Route = createFileRoute("/s/$workspace/$project/pending")({
  component: Screen,
  validateSearch: (search: Record<string, unknown>): { q?: string } => {
    const q = search.q;
    return typeof q === "string" && q.length > 0 ? { q } : {};
  },
});