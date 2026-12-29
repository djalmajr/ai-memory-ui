import { useQuery } from "~/lib/query";
import { Show, createEffect, createSignal } from "solid-js";

import { Button } from "~/components/ui/button";
import { DataGrid } from "~/components/data-grid";
import { HelpPopover } from "~/components/help-popover";
import { Shell } from "~/components/shell";
import { Skeleton } from "~/components/ui/skeleton";
import { adminActivityByClient } from "~/lib/admin-api";
import type { ClientActivityCount } from "~/lib/admin-types";
import { engineErrorText } from "~/lib/engine-errors";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

// Atividade por cliente (nível servidor, endpoint único).
//
// `GET /admin/activity/by-client?since_days=` devolve `{by_client:[{client,
// reads, writes}]}`. Não existe campo `observations`, nem timestamp de
// última atividade — o protótipo desenhava "61k obs · há 2 min" e um bloco
// "Sessões abertas": ambos omitidos. A coluna total é só reads+writes.
//
// A janela NÃO volta no corpo; o rótulo vem do seletor. `since_days=0` é o
// default do engine (= todo o histórico), não 7.

type SinceDays = 0 | 7 | 30;

/** `?period=` válido; fora disso (ou ausente) vale o padrão da tela (7). */
function periodToDays(period: string | undefined): SinceDays {
  return period === "0" || period === "30" ? (Number(period) as SinceDays) : 7;
}

function ActivityHelp() {
  return (
    <HelpPopover label={t(() => m.activity_help())}>
      <p>{t(() => m.activity_note())}</p>
    </HelpPopover>
  );
}

export function ActivityScreen(props: {
  onPeriodChange?: (period: string) => void;
  onQueryChange?: (q: string) => void;
  period?: string;
  query?: string;
}) {
  // O Período vive na URL (`?period=`): a URL é a fonte quando chega de fora,
  // o seletor espelha para ela (J7-F6/J7-F7 valem para as duas telas).
  const [sinceDays, setSinceDays] = createSignal<SinceDays>(periodToDays(props.period));
  createEffect(
    () => props.period,
    (period) => {
      setSinceDays(periodToDays(period));
    },
  );
  const changePeriod = (value: string) => {
    setSinceDays(Number(value) as SinceDays);
    props.onPeriodChange?.(value);
  };
  const q = useQuery(() => ({
    queryKey: ["admin", "activity-by-client", sinceDays()],
    queryFn: () => adminActivityByClient(sinceDays()),
    reconcile: "client",
  }));

  // Trocar o Período muda a chave da consulta. Em solid-query v6-rc o
  // `placeholderData` na forma de função (`keepPreviousData`) computa do
  // nada — o equivalente é segurar aqui o último dado confirmado: a grade
  // permanece montada com as linhas anteriores enquanto a chave nova
  // carrega (a busca/ordenação não zeram na troca — decisão 1 do brief A1).
  // F7 (rodada 2): a retenção vale só para o MESMO período (a chave da
  // consulta) — o dado fica guardado com a chave do período e só é usado
  // quando a chave guardada é igual à atual. Trocar o período não mostra mais
  // as linhas do período anterior sob o seletor novo enquanto a nova carga não
  // chega.
  const [heldRows, setHeldRows] = createSignal<
    { key: string; rows: readonly ClientActivityCount[] } | undefined
  >(undefined);
  createEffect(
    () => ({ key: String(sinceDays()), rows: q.data }),
    (held) => {
      if (held.rows !== undefined) setHeldRows(held);
    },
  );
  const heldForPeriod = (): readonly ClientActivityCount[] | undefined => {
    const held = heldRows();
    return held !== undefined && held.key === String(sinceDays()) ? held.rows : undefined;
  };

  const rows = () => q.data ?? heldForPeriod() ?? [];

  return (
    <Shell
      description={<span>{t(() => m.activity_subtitle())}</span>}
      heading={<span>{t(() => m.nav_activity())}</span>}
      screen={t(() => m.nav_activity())}
      help={<ActivityHelp />}
      level="server"
    >
      <Show
        when={!(q.isPending && q.data === undefined && heldForPeriod() === undefined)}
        fallback={<LoadingBlock />}
      >
        <Show
          when={!(q.isError && q.data === undefined)}
          fallback={
            <ErrorBlock
              message={engineErrorText(q.error)}
              onRetry={() => void q.refetch()}
            />
          }
        >
          <DataGrid
            busy={q.isPending}
            defaultQuery={props.query}
            empty={t(() => (sinceDays() === 0 ? m.activity_empty_no_period() : m.activity_empty_body()))}
            emptyFiltered={t(() => m.table_no_results())}
            filters={[
              {
                label: t(() => m.activity_period_label()),
                value: String(sinceDays()),
                options: [
                  { label: t(() => m.activity_period_7()), value: "7" },
                  { label: t(() => m.activity_period_30()), value: "30" },
                  { label: t(() => m.activity_period_all()), value: "0" },
                ],
                onChange: changePeriod,
              },
            ]}
            items={rows()}
            onQueryChange={props.onQueryChange}
            persistKey="activity"
            searchPlaceholder={t(() => m.activity_col_client())}
            columns={[
              {
                id: "client",
                label: t(() => m.activity_col_client()),
                class: "w-[220px]",
                search: (row) => row.client,
                sortValue: (row) => row.client,
                cell: (row) => row.client,
              },
              {
                id: "reads",
                label: t(() => m.activity_col_reads()),
                class: "w-[120px] tabular-nums",
                sortValue: (row) => row.reads,
                cell: (row) => row.reads,
              },
              {
                id: "writes",
                label: t(() => m.activity_col_writes()),
                class: "w-[120px] tabular-nums",
                sortValue: (row) => row.writes,
                cell: (row) => row.writes,
              },
              {
                id: "total",
                label: t(() => m.activity_col_total()),
                class: "w-[120px] tabular-nums",
                sortValue: (row) => row.reads + row.writes,
                cell: (row) => row.reads + row.writes,
              },
            ]}
          />
        </Show>
      </Show>
    </Shell>
  );
}

function LoadingBlock() {
  return (
    <div class="flex flex-col gap-3">
      <Skeleton class="h-4 w-3/4 rounded-md" />
      <Skeleton class="h-4 w-1/2 rounded-md" />
      <Skeleton class="h-20 w-full rounded-md" />
    </div>
  );
}

function ErrorBlock(props: { message: string; onRetry: () => void }) {
  return (
    <div
      class="flex flex-col items-center justify-center gap-2 rounded-lg border border-hairline p-4 text-center"
      role="alert"
    >
      <strong class="text-sm">{t(() => m.state_error_title())}</strong>
      <span class="max-w-md text-sm text-muted-foreground">{props.message}</span>
      <Button type="button" onClick={props.onRetry}>
        {t(() => m.state_retry())}
      </Button>
    </div>
  );
}
