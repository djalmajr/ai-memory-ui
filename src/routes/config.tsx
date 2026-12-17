import { createFileRoute } from "@tanstack/solid-router";

import { searchText } from "~/lib/search-params";

import { ConfigScreen } from "~/screens/config";

function Screen() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ConfigScreen
      onTabChange={(tab) =>
        void navigate({
          replace: true,
          search: (prev) => ({ ...prev, tab: tab === "general" ? undefined : tab }),
        })
      }
      tab={search().tab}
    />
  );
}

export const Route = createFileRoute("/config")({
  component: Screen,
  validateSearch: (search: Record<string, unknown>): { tab?: string } => {
    // A-F1: normaliza com String — `?tab=` numérico/booleano não descarta.
    const tab = searchText(search.tab);
    return tab === "derived" ? { tab } : {};
  },
});