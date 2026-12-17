import { createFileRoute } from "@tanstack/solid-router";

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
    const q = search.q;
    const tab = search.tab;
    return {
      ...(typeof q === "string" && q.length > 0 ? { q } : {}),
      ...(tab === "outbox" ? { tab } : {}),
    };
  },
});