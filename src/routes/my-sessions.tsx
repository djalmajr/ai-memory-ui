import { createFileRoute } from "@tanstack/solid-router";

import { searchText } from "~/lib/search-params";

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
    // F1 (rodada 2): o parseSearch próprio do roteador mantém texto como
    // string; `searchText` é a normalização defensiva compartilhada.
    const q = searchText(search.q);
    return q !== undefined ? { q } : {};
  },
});