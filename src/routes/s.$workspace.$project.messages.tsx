import { createFileRoute } from "@tanstack/solid-router";

import { searchText } from "~/lib/search-params";

import { ScopeMessagesScreen } from "~/screens/scope-messages";

type Search = { q?: string; tab?: "inbox" | "outbox" };

function Screen() {
  const params = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ScopeMessagesScreen
      onQueryChange={(q) =>
        void navigate({
          params: params(),
          replace: true,
          search: (prev) => ({ ...prev, q: q.length > 0 ? q : undefined }),
        })
      }
      onTabChange={(tab) =>
        void navigate({
          params: params(),
          replace: true,
          search: (prev) => ({ ...prev, tab: tab === "inbox" ? undefined : tab }),
        })
      }
      project={params().project}
      query={search().q}
      tab={search().tab}
      workspace={params().workspace}
    />
  );
}

export const Route = createFileRoute("/s/$workspace/$project/messages")({
  component: Screen,
  validateSearch: (search: Record<string, unknown>): Search => {
    // F1 (rodada 2): o parseSearch próprio do roteador mantém texto como
    // string; `searchText` é a normalização defensiva compartilhada.
    const q = searchText(search.q);
    const tab = searchText(search.tab);
    return {
      ...(q !== undefined ? { q } : {}),
      ...(tab === "outbox" ? { tab } : {}),
    };
  },
});