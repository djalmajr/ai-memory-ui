import { Link, useNavigate } from "@tanstack/solid-router";
import { For, Match, Show, Switch } from "solid-js";

import { DataGrid, type GridColumn } from "~/components/data-grid";
import { Shell } from "~/components/shell";
import { OffsetPager } from "~/components/table-pager";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { EmptyState } from "~/components/ui-bits";
import { durationText, projectText, reasonLabel, statusText } from "~/lib/assistant-case-text";
import { afterOf, casesProblem, cursorsOf, useCasePage, type CasePage, type CaseSummary, type CasesProblem } from "~/lib/assistant-cases";
import { isAdminTier, tier } from "~/lib/auth";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import { createHeldRows } from "~/lib/query-state";
import * as m from "~/paraglide/messages";

const PROBLEMS: Record<CasesProblem, { body: () => string; title: () => string }> = {
  failed: { body: m.cases_failed_body, title: m.state_error_title },
  forbidden: { body: m.cases_forbidden_body, title: m.cases_forbidden_title },
  missing: { body: m.cases_missing_body, title: m.cases_missing_title },
  off: { body: m.cases_off_body, title: m.cases_off_title },
  offline: { body: m.cases_offline_body, title: m.cases_offline_title },
  page: { body: m.cases_page_body, title: m.cases_page_title },
  unavailable: { body: m.cases_unavailable_body, title: m.cases_unavailable_title },
};

/** Por que não há o que mostrar. Só oferece tentar de novo quando isso pode adiantar. */
export function CasesProblemState(props: { onFirstPage?: () => void; onRetry: () => void; problem: CasesProblem }) {
  const canRetry = () => ["failed", "offline", "unavailable"].includes(props.problem);
  return (
    <div class="flex flex-col items-center gap-2" role={canRetry() ? "alert" : undefined}>
      <EmptyState body={t(() => PROBLEMS[props.problem].body())} title={t(() => PROBLEMS[props.problem].title())} />
      <Show when={canRetry()}>
        <Button type="button" variant="outline" onClick={() => props.onRetry()}>
          {t(() => m.state_retry())}
        </Button>
      </Show>
      <Show when={props.problem === "page" && props.onFirstPage}>
        <Button type="button" variant="outline" onClick={() => props.onFirstPage?.()}>
          {t(() => m.cases_page_first())}
        </Button>
      </Show>
    </div>
  );
}

/** Quantos casos o dia teve. Só um administrador recebe a conta. */
function Today(props: { discarded: number; recorded: number }) {
  const kept = () =>
    t(() => (props.recorded === 1 ? m.cases_today_one() : m.cases_today_n({ count: props.recorded })));
  const lost = () =>
    t(() =>
      props.discarded === 1 ? m.cases_today_discarded_one() : m.cases_today_discarded_n({ count: props.discarded }),
    );
  return (
    <p class="text-xs leading-8 text-muted-foreground" data-testid="cases-today">
      {props.discarded > 0 ? `${kept()} · ${lost()}` : kept()}
    </p>
  );
}

/** O que as pessoas disseram das respostas do servidor inteiro, também só para um
 * administrador. */
function Ratings(props: { feedback: NonNullable<CasePage["feedback"]> }) {
  return (
    <p class="text-xs text-muted-foreground" data-testid="cases-ratings">
      {t(() => m.cases_ratings_today(props.feedback.today))}
      {" · "}
      {t(() => m.cases_ratings_month(props.feedback.last30Days))}
    </p>
  );
}

export function AssistantCasesScreen(props: {
  /** Os cursores das páginas já passadas, no formato de `cursorsOf`. */
  after?: string;
}) {
  const navigate = useNavigate();
  const cursors = () => cursorsOf(props.after);
  const pageQ = useCasePage(() => cursors().at(-1));
  const admin = () => isAdminTier(tier());

  // A tabela fica com a página anterior enquanto a nova não chega.
  const held = createHeldRows(
    () => "cases",
    pageQ,
    () => pageQ.data,
  );
  const shown = () => held() ?? pageQ.data;
  const next = () => (pageQ.isPending ? null : (pageQ.data?.next_cursor ?? null));
  const go = (to: readonly string[]) => void navigate({ search: { after: afterOf(to) }, to: "/assistant-cases" });

  const problem = () => {
    const known = casesProblem(pageQ.error);
    // Sem cursor no endereço, a pessoa já está na primeira página.
    return known === "page" && cursors().length === 0 ? "failed" : known;
  };

  const columns = (): GridColumn<CaseSummary>[] => [
    {
      cell: (row) => (
        <Link
          class="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          params={{ id: row.id }}
          search={{ after: props.after }}
          to="/assistant-cases/$id"
        >
          {formatDateTime(fromRfc3339(row.at))}
        </Link>
      ),
      class: "w-52 truncate tabular-nums",
      hideable: false,
      id: "when",
      label: t(() => m.cases_col_when()),
    },
    {
      cell: (row) => (
        <div class="flex flex-wrap gap-1">
          <For each={row.reasons}>
            {(reason) => (
              <Badge class="max-w-full" variant="secondary">
                <span class="truncate">{reasonLabel(reason)}</span>
              </Badge>
            )}
          </For>
        </div>
      ),
      class: "w-56 whitespace-normal",
      id: "reasons",
      label: t(() => m.cases_col_reasons()),
    },
    {
      cell: (row) => projectText(row) ?? "—",
      class: "w-52 truncate",
      id: "project",
      label: t(() => m.cases_col_project()),
    },
    ...(admin()
      ? [
          {
            cell: (row: CaseSummary) => row.asker ?? "—",
            class: "w-36 truncate",
            id: "person",
            label: t(() => m.cases_col_person()),
          },
        ]
      : []),
    {
      cell: (row) => durationText(row.duration_ms) ?? "—",
      class: "w-28 truncate tabular-nums",
      id: "duration",
      label: t(() => m.cases_col_duration()),
    },
    {
      cell: (row) => (
        <Badge variant={row.analyzed_at === null ? "warning" : "secondary"}>{statusText(row)}</Badge>
      ),
      class: "w-32",
      id: "status",
      label: t(() => m.cases_col_status()),
    },
  ];

  return (
    <Shell
      description={<span>{t(() => m.cases_subtitle())}</span>}
      heading={<span>{t(() => m.cases_title())}</span>}
      level="server"
      screen={t(() => m.nav_assistant_cases())}
    >
      <Switch>
        <Match when={pageQ.isError}>
          <CasesProblemState
            problem={problem()}
            onFirstPage={() => void navigate({ replace: true, search: {}, to: "/assistant-cases" })}
            onRetry={() => void pageQ.refetch()}
          />
        </Match>
        {/* A retenção responde primeiro: ver `scope-pending.tsx`. */}
        <Match when={held() === undefined && pageQ.isPending}>
          <div class="flex flex-col gap-2" data-testid="cases-loading">
            <Skeleton class="h-8 w-full rounded-md" />
            <Skeleton class="h-24 w-full rounded-md" />
          </div>
        </Match>
        <Match when={shown() !== undefined}>
          <DataGrid
            busy={pageQ.isPending}
            columns={columns()}
            empty={t(() => m.cases_empty())}
            footer={
              <OffsetPager
                canNext={next() !== null}
                canPrev={cursors().length > 0}
                nextLabel={t(() => m.cases_next())}
                page={cursors().length + 1}
                prevLabel={t(() => m.cases_prev())}
                onNext={() => {
                  const cursor = next();
                  if (cursor !== null) go([...cursors(), cursor]);
                }}
                onPrev={() => go(cursors().slice(0, -1))}
              />
            }
            items={shown()?.cases ?? []}
            leading={
              <Show when={admin()}>
                <div class="flex min-w-0 flex-col">
                  <Show when={shown()?.today}>
                    {(today) => <Today discarded={today().discarded} recorded={today().recorded} />}
                  </Show>
                  <Show when={shown()?.feedback}>{(feedback) => <Ratings feedback={feedback()} />}</Show>
                </div>
              </Show>
            }
            pager={false}
            persistKey="assistant-cases"
            scrollKey={props.after ?? ""}
            sort={false}
            tableClass="table-fixed min-w-[860px]"
          />
        </Match>
      </Switch>
    </Shell>
  );
}
