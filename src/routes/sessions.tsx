import { createFileRoute } from "@tanstack/solid-router";

import { searchText } from "~/lib/search-params";
import { SessionsByAgentScreen } from "~/screens/sessions-by-agent";

const PERIODS = new Set(["0", "30", "7"]);

function Screen() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <SessionsByAgentScreen
      onPeriodChange={(period) =>
        void navigate({
          replace: true,
          search: (prev) => ({ ...prev, period: period === "7" ? undefined : period }),
        })
      }
      onQueryChange={(q) =>
        void navigate({
          replace: true,
          search: (prev) => ({ ...prev, q: q.length > 0 ? q : undefined }),
        })
      }
      period={search().period}
      query={search().q}
    />
  );
}

export const Route = createFileRoute("/sessions")({
  component: Screen,
  validateSearch: (search: Record<string, unknown>): { period?: string; q?: string } => {
    // A-F1: o parser do roteador faz JSON.parse por valor — `?period=30` e
    // `?q=123` chegam como number; `searchText` normaliza com String.
    const q = searchText(search.q);
    const period = searchText(search.period);
    return {
      ...(q !== undefined ? { q } : {}),
      ...(period !== undefined && PERIODS.has(period) ? { period } : {}),
    };
  },
});