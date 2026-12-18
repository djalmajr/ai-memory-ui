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
    // F1 (rodada 2): o parseSearch próprio do roteador mantém texto como
    // string; `searchText` é a normalização defensiva compartilhada.
    const q = searchText(search.q);
    return q !== undefined ? { q } : {};
  },
});