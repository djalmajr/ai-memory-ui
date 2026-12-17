import { createFileRoute } from "@tanstack/solid-router";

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
    const q = search.q;
    const period = search.period;
    return {
      ...(typeof q === "string" && q.length > 0 ? { q } : {}),
      ...(typeof period === "string" && PERIODS.has(period) ? { period } : {}),
    };
  },
});