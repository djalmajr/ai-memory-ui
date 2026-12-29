import { useQuery } from "~/lib/query";
import { Link } from "@tanstack/solid-router";
import { For, Show } from "solid-js";
import type { JSX } from "@solidjs/web";

import { Button } from "~/components/ui/button";
import { DataGrid } from "~/components/data-grid";
import { Tooltip } from "~/components/tooltip";
import { Shell } from "~/components/shell";
import { Skeleton } from "~/components/ui/skeleton";
import { StatCell, StatStrip } from "~/components/stat-strip";
import { Badge } from "~/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { EmptyState } from "~/components/ui-bits";
import {
  adminActivityByClient,
  adminCheckpoints,
  adminStatus,
} from "~/lib/admin-api";
import type {
  Checkpoint,
  ClientActivityCount,
  ProviderHealthSnapshot,
  StatusReport,
} from "~/lib/admin-types";
import { ATTENTION_KEY, loadAttention, PENDING_LIMIT, type AttentionRow } from "~/lib/attention";
import { isAdminTier, tier, type Tier } from "~/lib/auth";
import { formatRelative, fromUnixSeconds } from "~/lib/datetime";
import { engineErrorText } from "~/lib/engine-errors";
import { t, useLocale } from "~/lib/i18n";
import { UserOverviewScreen } from "~/screens/user-overview";
import { formatBytes } from "~/lib/utils";
import * as m from "~/paraglide/messages";

// Uma aba por bloco: números (stat strip), "Requer atenção" e "Atividade por
// cliente". Páginas e observações vêm de
// `counts`. Disco, tamanho do banco e bytes recuperáveis vêm de `storage`
// (`data_dir_free_bytes` pode ser null).

function errorText(error: unknown): string {
  // B-F6: a recusa do engine sai localizada (engineErrorText); o texto cru só
  // quando não é recusa do servidor (erro de rede etc.).
  return engineErrorText(error);
}

function formatCompact(value: number): string {
  return new Intl.NumberFormat(useLocale(), {
    maximumFractionDigits: 1,
    notation: "compact",
  }).format(value);
}

function formatFull(value: number): string {
  return new Intl.NumberFormat(useLocale()).format(value);
}

/** Estado de um provedor em palavras; um que a tela não conhece fica como veio. */
function providerStatus(status: string): string {
  switch (status) {
    case "ok":
      return t(() => m.overview_provider_ok());
    case "error":
      return t(() => m.overview_provider_error());
    case "disabled":
      return t(() => m.overview_provider_disabled());
    // Configurado, mas nenhuma chamada desde que o servidor subiu.
    case "unknown":
      return t(() => m.overview_provider_unused());
    default:
      return status;
  }
}

/** Resumo da célula LLM + Embeddings a partir do snapshot de providers. */
function providersSummary(providers: ProviderHealthSnapshot): { sub: string; value: string } {
  const { llm, embedding } = providers;
  const value =
    llm.status === embedding.status
      ? providerStatus(llm.status)
      : `${providerStatus(llm.status)} · ${providerStatus(embedding.status)}`;
  const models = [llm.model, embedding.model].filter((model): model is string => model !== null);
  return { sub: models.length > 0 ? models.join(" · ") : "—", value };
}

function StatStripSkeleton(props: { cells: number }) {
  return (
    <div class="flex w-full rounded-lg border border-hairline @max-[48rem]/app:flex-col">
      <For each={Array.from({ length: props.cells }, (_, index) => index)}>
        {() => (
          <div class="flex min-w-0 flex-1 flex-col gap-0.5 border-hairline p-4 not-last:border-r @max-[48rem]/app:not-last:border-r-0 @max-[48rem]/app:not-last:border-b">
            <Skeleton class="h-3 w-16" />
            <Skeleton class="h-[22px] w-20" />
            <Skeleton class="h-3 w-28" />
          </div>
        )}
      </For>
    </div>
  );
}

function AttentionSkeleton() {
  return (
    <div class="flex flex-col rounded-lg border border-hairline">
      <For each={[0, 1]}>
        {() => (
          <div class="flex items-center gap-2.5 border-hairline px-3.5 py-2.5 not-last:border-b">
            <Skeleton class="size-2 shrink-0 rounded-full" />
            <Skeleton class="h-3.5 min-w-0 flex-1" />
            <Skeleton class="h-3 w-24" />
            <Skeleton class="h-3.5 w-14" />
          </div>
        )}
      </For>
    </div>
  );
}

function ActivitySkeleton() {
  return (
    <div class="flex flex-col rounded-lg border border-hairline">
      <For each={[0, 1, 2]}>
        {() => (
          <div class="flex items-center gap-3 border-hairline px-3.5 py-2.5 not-last:border-b">
            <Skeleton class="h-3 w-28 shrink-0" />
            <Skeleton class="h-1.5 min-w-0 flex-1 rounded-full" />
            <Skeleton class="h-3 w-8 shrink-0" />
            <Skeleton class="h-3 w-36 shrink-0" />
          </div>
        )}
      </For>
    </div>
  );
}

function QueryBlock(props: {
  children: JSX.Element;
  empty: boolean;
  emptyBody: string;
  error: Error | null;
  isError: boolean;
  isPending: boolean;
  onRetry: () => void;
  pending: JSX.Element;
}) {
  return (
    <Show fallback={props.pending} when={!props.isPending}>
      <Show
        fallback={
          <div class="flex flex-col items-start gap-2" role="alert">
            <strong class="text-sm">{t(() => m.state_error_title())}</strong>
            <p class="text-sm text-destructive">{errorText(props.error)}</p>
            <Button onClick={() => props.onRetry()} type="button" variant="outline">
              {t(() => m.state_retry())}
            </Button>
          </div>
        }
        when={!props.isError}
      >
        <Show
          fallback={
            <div class="rounded-lg border border-hairline">
              <EmptyState body={props.emptyBody} title={t(() => m.state_empty_title())} />
            </div>
          }
          when={!props.empty}
        >
          {props.children}
        </Show>
      </Show>
    </Show>
  );
}

/** Falhas primeiro, depois as filas maiores. */
function byUrgency(rows: readonly AttentionRow[]): AttentionRow[] {
  return [...rows].sort((a, b) => pendingOf(b) - pendingOf(a));
}

function pendingOf(row: AttentionRow): number {
  return row.kind === "failed" ? Number.MAX_SAFE_INTEGER : row.pending;
}

function pendingText(row: AttentionRow): string {
  if (row.kind === "failed") return "—";
  return row.pending >= PENDING_LIMIT ? `${PENDING_LIMIT}+` : String(row.pending);
}

function AttentionTable(props: { rows: readonly AttentionRow[] }) {
  return (
    <DataGrid
      columns={[
        {
          id: "project",
          label: t(() => m.workspaces_col_project()),
          class: "w-[60%]",
          search: (row) => `${row.workspace}/${row.project}`,
          sortValue: (row) => `${row.workspace}/${row.project}`,
          cell: (row) => (
            <Show
              fallback={
                <span class="block truncate">
                  {row.workspace}/{row.project}
                </span>
              }
              when={row.kind === "failed" ? row : null}
            >
              {(failed) => (
                <span class="flex min-w-0 flex-col gap-0.5">
                  <span class="truncate">
                    {t(() => m.overview_attention_row_failed({ project: failed().project, workspace: failed().workspace }))}
                  </span>
                  <span class="truncate text-xs text-destructive">{errorText(failed().error)}</span>
                </span>
              )}
            </Show>
          ),
        },
        {
          id: "pending",
          label: t(() => m.overview_attention_col_pending()),
          class: "w-48 text-center tabular-nums",
          sortValue: pendingOf,
          cell: pendingText,
        },
        {
          id: "review",
          label: t(() => m.table_actions()),
          class: "w-28 text-center",
          cell: (row) => (
            <Show when={row.kind === "pending"}>
              <Link
                class="underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                to="/s/$workspace/$project/pending"
                params={{ project: row.project, workspace: row.workspace }}
              >
                {t(() => m.overview_attention_review())}
              </Link>
            </Show>
          ),
        },
      ]}
      empty={t(() => m.overview_attention_empty())}
      emptyFiltered={t(() => m.table_no_results())}
      items={byUrgency(props.rows)}
      persistKey="overview-attention"
      tableClass="min-w-[640px] table-fixed"
    />
  );
}

/**
 * Só tiers Admin montam a tela administrativa (e suas queries `/admin/*`):
 * para `user` o engine responde 403 e a tela é a versão própria
 * (`UserOverviewScreen`), sem nenhuma chamada a `/admin`.
 */
export function shouldLoadAdminOverview(current: Tier): boolean {
  return isAdminTier(current);
}

export const OVERVIEW_TABS = ["summary", "attention", "activity"] as const;
export type OverviewTab = (typeof OVERVIEW_TABS)[number];

type OverviewProps = {
  onTabChange?: (tab: OverviewTab) => void;
  tab?: OverviewTab;
};

export function ServerOverviewScreen(props: OverviewProps) {
  if (!shouldLoadAdminOverview(tier())) return <UserOverviewScreen />;
  return <AdminOverviewScreen onTabChange={props.onTabChange} tab={props.tab} />;
}

function AdminOverviewScreen(props: OverviewProps) {
  const statusQ = useQuery<StatusReport>(() => ({
    queryFn: adminStatus,
    queryKey: ["admin", "status"],
  }));
  const checkpointsQ = useQuery<Checkpoint[]>(() => ({
    queryFn: () => adminCheckpoints(1),
    queryKey: ["admin", "checkpoints", 1],
  }));
  const activityQ = useQuery<ClientActivityCount[]>(() => ({
    queryFn: () => adminActivityByClient(7),
    queryKey: ["admin", "activity", 7],
  }));
  const attentionQ = useQuery<AttentionRow[]>(() => ({
    meta: { fanOut: "pending-writes" },
    queryFn: ({ signal }) => loadAttention(signal),
    queryKey: ATTENTION_KEY,
    // Chave composta: um separador fixo confundiria `a/b` + `c` com `a` + `b/c`.
    reconcile: (row: AttentionRow) => JSON.stringify([row.workspace, row.project]),
  }));

  const backup = () => checkpointsQ.data?.[0] ?? null;
  // Barra da atividade: largura = participação do cliente no total da janela;
  // dentro dela, leituras (primary) e escritas (tom claro) mostram o mix.
  const activityTotal = () => (activityQ.data ?? []).reduce((sum, row) => sum + row.reads + row.writes, 0);

  return (
    <Shell
      description={<span>{t(() => m.overview_subtitle())}</span>}
      heading={<span>{t(() => m.nav_overview())}</span>}
      level="server"
    >
      {/* A aba vive na URL (`?tab=`), como em /config: voltar de "Revisar" cai
          na mesma aba. "summary" não aparece no endereço. */}
      <Tabs
        class="flex-auto"
        defaultValue="summary"
        onValueChange={(value) => value && props.onTabChange?.(value as OverviewTab)}
        value={props.tab ?? (props.onTabChange ? "summary" : undefined)}
      >
        <TabsList>
          <TabsTrigger value="summary">{t(() => m.overview_tab_summary())}</TabsTrigger>
          <TabsTrigger value="attention">
            {t(() => m.overview_attention())}
            <Show when={attentionQ.data?.filter((row) => row.kind === "pending").length}>
              {(count) => (
                <Badge class="rounded-sm px-1 font-normal tabular-nums" variant="secondary">
                  {count()}
                </Badge>
              )}
            </Show>
          </TabsTrigger>
          <TabsTrigger value="activity">{t(() => m.overview_activity_title())}</TabsTrigger>
        </TabsList>
        <TabsContent keepMounted class="flex flex-col gap-1.5" value="summary">
          <QueryBlock
            empty={statusQ.data === undefined}
            emptyBody={t(() => m.overview_status_empty())}
            error={statusQ.error}
            isError={statusQ.isError}
            isPending={statusQ.isPending}
            onRetry={() => void statusQ.refetch()}
            pending={
              <div class="flex flex-col gap-1.5">
                <StatStripSkeleton cells={4} />
                <StatStripSkeleton cells={3} />
              </div>
            }
          >
            <Show when={statusQ.data}>
              {(status) => (
                <StatStrip>
                  <StatCell
                    label={t(() => m.overview_backup())}
                    mono
                    sub={backup()?.short_oid ?? "—"}
                    value={backup() ? formatRelative(fromUnixSeconds(backup()!.time)) : "—"}
                  />
                  <StatCell
                    label={t(() => m.overview_pages())}
                    sub={t(() => (status().counts.pages_all === 1 ? m.overview_sub_version({ count: formatFull(status().counts.pages_all) }) : m.overview_sub_versions({ count: formatFull(status().counts.pages_all) })))}
                    value={formatCompact(status().counts.pages_latest)}
                  />
                  <StatCell
                    label={t(() => m.overview_observations())}
                    sub={t(() => (status().counts.sessions === 1 ? m.overview_sub_session({ count: formatFull(status().counts.sessions) }) : m.overview_sub_sessions({ count: formatFull(status().counts.sessions) })))}
                    value={formatCompact(status().counts.observations)}
                  />
                  <StatCell
                    label={t(() => m.overview_llm_embeddings())}
                    sub={providersSummary(status().providers).sub}
                    value={providersSummary(status().providers).value}
                  />
                </StatStrip>
              )}
            </Show>
            <Show when={statusQ.data?.storage}>
              {(storage) => (
                <StatStrip>
                  <StatCell
                    label={t(() => m.overview_disk_free())}
                    sub={
                      storage().data_dir_free_bytes === null
                        ? t(() => m.overview_disk_unknown())
                        : t(() => m.overview_disk_sub())
                    }
                    value={formatBytes(storage().data_dir_free_bytes)}
                  />
                  <StatCell
                    label={t(() => m.overview_database())}
                    sub={t(() => m.overview_database_sub())}
                    value={formatBytes(storage().database_bytes)}
                  />
                  <StatCell
                    label={t(() => m.overview_reclaimable())}
                    sub={t(() => m.overview_reclaimable_sub())}
                    value={formatBytes(storage().reclaimable_bytes)}
                  />
                </StatStrip>
              )}
            </Show>
          </QueryBlock>
        </TabsContent>
        <TabsContent keepMounted class="flex flex-col" value="attention">
          <QueryBlock
            empty={(attentionQ.data?.length ?? 0) === 0}
            emptyBody={t(() => m.overview_attention_empty())}
            error={attentionQ.error}
            isError={attentionQ.isError}
            isPending={attentionQ.isPending}
            onRetry={() => void attentionQ.refetch()}
            pending={<AttentionSkeleton />}
          >
            <AttentionTable rows={attentionQ.data ?? []} />
          </QueryBlock>
        </TabsContent>
        <TabsContent keepMounted class="flex flex-col" value="activity">
          <QueryBlock
            empty={(activityQ.data?.length ?? 0) === 0}
            emptyBody={t(() => m.overview_activity_empty())}
            error={activityQ.error}
            isError={activityQ.isError}
            isPending={activityQ.isPending}
            onRetry={() => void activityQ.refetch()}
            pending={<ActivitySkeleton />}
          >
            <div class="flex flex-col rounded-lg border border-hairline">
              <For each={activityQ.data}>
                {(row) => (
                  <div class="flex items-center gap-3 border-hairline px-3.5 py-2.5 not-last:border-b">
                    <Show
                      fallback={
                        <Tooltip class="block w-28 shrink-0" content={t(() => m.overview_client_unknown_hint())}>
                          <span class="block truncate text-xs text-muted-foreground">
                            {t(() => m.overview_client_unknown())}
                          </span>
                        </Tooltip>
                      }
                      when={row.client !== "unknown"}
                    >
                      <span class="w-28 shrink-0 truncate text-xs">{row.client}</span>
                    </Show>
                    <div class="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                      <div
                        class="flex h-1.5 overflow-hidden rounded-full"
                        style={{
                          width: `${activityTotal() <= 0 ? 0 : ((row.reads + row.writes) / activityTotal()) * 100}%`,
                        }}
                      >
                        <div class="h-1.5 bg-primary" style={{ width: `${(row.reads / Math.max(1, row.reads + row.writes)) * 100}%` }} />
                        <div class="h-1.5 min-w-0 flex-1 bg-primary/30" />
                      </div>
                    </div>
                    <span class="w-10 shrink-0 text-right text-xs text-muted-foreground">
                      {activityTotal() <= 0
                        ? "—"
                        : new Intl.NumberFormat(useLocale(), { maximumFractionDigits: 0, style: "percent" }).format(
                            (row.reads + row.writes) / activityTotal(),
                          )}
                    </span>
                    <span class="flex shrink-0 items-center gap-1.5 text-right text-xs text-muted-foreground">
                      <span aria-hidden="true" class="size-1.5 rounded-full bg-primary" />
                      {t(() => (row.reads === 1 ? m.overview_activity_read_one({ count: formatFull(row.reads) }) : m.overview_activity_reads({ count: formatFull(row.reads) })))}
                      <span aria-hidden="true" class="ml-1 size-1.5 rounded-full bg-primary/30" />
                      {t(() => (row.writes === 1 ? m.overview_activity_write_one({ count: formatFull(row.writes) }) : m.overview_activity_writes({ count: formatFull(row.writes) })))}
                    </span>
                  </div>
                )}
              </For>
            </div>
          </QueryBlock>
        </TabsContent>
      </Tabs>
    </Shell>
  );
}
