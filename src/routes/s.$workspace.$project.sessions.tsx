import { createFileRoute } from "@tanstack/solid-router";

import { searchText } from "~/lib/search-params";

import { ScopeSessionsScreen } from "~/screens/scope-sessions";

function Screen() {
  const params = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ScopeSessionsScreen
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

export const Route = createFileRoute("/s/$workspace/$project/sessions")({
  component: Screen,
  validateSearch: (search: Record<string, unknown>): { q?: string } => {
    // A-F1: o parser do roteador faz JSON.parse por valor — `?q=123` chega
    // como number; `searchText` normaliza com String.
    const q = searchText(search.q);
    return q !== undefined ? { q } : {};
  },
});