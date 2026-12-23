import { createFileRoute } from "@tanstack/solid-router";

import { searchText } from "~/lib/search-params";
import { OVERVIEW_TABS, ServerOverviewScreen, type OverviewTab } from "~/screens/server-overview";

function Screen() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ServerOverviewScreen
      onTabChange={(tab) =>
        void navigate({
          replace: true,
          search: (prev) => ({ ...prev, tab: tab === "summary" ? undefined : tab }),
        })
      }
      tab={search().tab}
    />
  );
}

export const Route = createFileRoute("/")({
  component: Screen,
  validateSearch: (search: Record<string, unknown>): { tab?: OverviewTab } => {
    const tab = OVERVIEW_TABS.find((name) => name === searchText(search.tab));
    return tab && tab !== "summary" ? { tab } : {};
  },
});
