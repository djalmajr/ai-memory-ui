import { useQuery } from "~/lib/query";
import { Link } from "@tanstack/solid-router";
import { For, Match, Show, Switch } from "solid-js";
import type { JSX } from "@solidjs/web";

import { Button } from "~/components/ui/button";
import { Tooltip } from "~/components/tooltip";
import { Shell } from "~/components/shell";
import { Skeleton } from "~/components/ui/skeleton";
import { StatCell, StatStrip } from "~/components/stat-strip";
import { EmptyState } from "~/components/ui-bits";
import {
  adminActivityByClient,
  adminCheckpoints,
  adminPendingWrites,
  adminProjects,
  adminStatus,
} from "~/lib/admin-api";
import type {
  AdminProjectSummary,
  Checkpoint,
  ClientActivityCount,
  ProviderHealthSnapshot,
  StatusReport,
} from "~/lib/admin-types";
import { ApiError } from "~/lib/api";
import { isAdminTier, tier, type Tier } from "~/lib/auth";
import { formatRelative, fromUnixSeconds } from "~/lib/datetime";
import { engineErrorText } from "~/lib/engine-errors";
import { t, useLocale } from "~/lib/i18n";
import { UserOverviewScreen } from "~/screens/user-overview";
import { formatBytes } from "~/lib/utils";
import * as m from "~/paraglide/messages";

// Layout segue o protótipo Paper "Visão geral · Padrão" (J3B-0): stat strip,
// "Requer atenção" e "Atividade por cliente". Páginas e observações vêm de
// `counts`. Disco, tamanho do banco e bytes recuperáveis vêm de `storage`
// (`data_dir_free_bytes` pode ser null).

/** Linha do quadro "Requer atenção": pendência de um projeto, ou falha ao
 *  consultar um projeto (404 não gera linha; 401/403/rede derrubam a consulta). */
type AttentionRow =
  | { kind: "failed"; error: unknown; project: string; workspace: string }
  | { kind: "pending"; pending: number; project: string; workspace: string };

/** Fan-out limitado: o engine não agrega pending writes server-wide. */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  const n = Math.min(limit, items.length);
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (cursor < items.length) {
        const i = cursor;
        cursor += 1;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

async function loadAttention(): Promise<AttentionRow[]> {
  const projects = await adminProjects();
  const rows = await mapLimit(projects, 6, pendingForProject);
  return rows.filter((row): row is AttentionRow => row !== null);
}

async function pendingForProject(project: AdminProjectSummary): Promise<AttentionRow | null> {
  try {
    // `status=pending` é o filtro documentado; sem ele o clamp 200 mistura aprovadas.
    const writes = await adminPendingWrites(
      { project: project.project_name, workspace: project.workspace_name },
      { limit: 200, status: "pending" },
    );
    if (writes.length === 0) return null;
    return {
      kind: "pending",
      pending: writes.length,
      project: project.project_name,
      workspace: project.workspace_name,
    };
  } catch (error) {
    // Escopo que 404 é ignorado (projeto sumiu entre /projects e a fila).
    if (error instanceof ApiError && error.status === 404) return null;
    // 401/403 são estado global (sessão expirada, sem permissão) e erro que
    // não é `ApiError` é de rede: os dois rejeitam a consulta inteira.
    if (!(error instanceof ApiError) || error.status === 401 || error.status === 403) throw error;
    // Qualquer outra recusa de UM projeto (400 de escopo ambíguo, 5xx…) vira
    // linha própria no quadro, sem esconder as pendências dos outros projetos.
    return {
      kind: "failed",
      error,
      project: project.project_name,
      workspace: project.workspace_name,
    };
  }
}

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

/** Resumo da célula LLM + Embeddings a partir do snapshot de providers. */
function providersSummary(providers: ProviderHealthSnapshot): { sub: string; value: string } {
  const { llm, embedding } = providers;
  const value =
    llm.status === embedding.status
      ? llm.provider && llm.status === "ok"
        ? `${llm.provider} ok`
        : llm.status
      : `${llm.status} · ${embedding.status}`;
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

type FailedRow = Extract<AttentionRow, { kind: "failed" }>;
type PendingRow = Extract<AttentionRow, { kind: "pending" }>;

/** Linha de falha: sem "Revisar" (não há fila) e tom de erro
 *  (`bg-destructive`/`text-destructive`), não o de aviso. */
function FailedAttentionRow(props: { row: FailedRow }) {
  return (
    <div class="flex items-center gap-2.5 border-hairline px-3.5 py-2.5 not-last:border-b">
      <span aria-hidden="true" class="size-2 shrink-0 rounded-full bg-destructive" />
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="truncate text-sm">
          {t(() => m.overview_attention_row_failed({ project: props.row.project, workspace: props.row.workspace }))}
        </span>
        <span class="truncate text-xs text-destructive">{errorText(props.row.error)}</span>
      </span>
    </div>
  );
}

function PendingAttentionRow(props: { row: PendingRow }) {
  return (
    <div class="flex items-center gap-2.5 border-hairline px-3.5 py-2.5 not-last:border-b">
      <span aria-hidden="true" class="size-2 shrink-0 rounded-full bg-warning" />
      <span class="min-w-0 flex-1 truncate text-sm">
        {t(() => (props.row.pending === 1 ? m.overview_attention_row_one({ count: props.row.pending }) : m.overview_attention_row({ count: props.row.pending })))}
      </span>
      <span class="shrink-0 text-xs text-muted-foreground">
        {props.row.workspace}/{props.row.project}
      </span>
      <Link
        class="shrink-0 text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        to="/s/$workspace/$project/pending"
        params={{ project: props.row.project, workspace: props.row.workspace }}
      >
        {t(() => m.overview_attention_review())}
      </Link>
    </div>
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

export function ServerOverviewScreen() {
  if (!shouldLoadAdminOverview(tier())) return <UserOverviewScreen />;
  return <AdminOverviewScreen />;
}

function AdminOverviewScreen() {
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
    queryFn: loadAttention,
    queryKey: ["admin", "attention"],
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
      <section class="flex flex-col gap-1.5">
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
      </section>

      <section class="flex flex-col gap-1.5">
        <h2 class="text-sm font-semibold">{t(() => m.overview_attention())}</h2>
        <QueryBlock
          empty={(attentionQ.data?.length ?? 0) === 0}
          emptyBody={t(() => m.overview_attention_empty())}
          error={attentionQ.error}
          isError={attentionQ.isError}
          isPending={attentionQ.isPending}
          onRetry={() => void attentionQ.refetch()}
          pending={<AttentionSkeleton />}
        >
          <div class="flex flex-col rounded-lg border border-hairline">
            {/* F1: toda leitura de campo da linha vive em escopo reativo — o
                `when` do `<Match>` e o JSX dos componentes de linha; ler
                `row.kind`/`row.pending` no corpo do callback (untracked)
                congela a linha no refetch (`STRICT_READ_UNTRACKED`). */}
            <For each={attentionQ.data}>
              {(row) => (
                <Switch>
                  <Match when={row.kind === "failed"}>
                    <FailedAttentionRow row={row as FailedRow} />
                  </Match>
                  <Match when={row.kind === "pending"}>
                    <PendingAttentionRow row={row as PendingRow} />
                  </Match>
                </Switch>
              )}
            </For>
          </div>
        </QueryBlock>
      </section>

      <section class="flex flex-col gap-1.5">
        <h2 class="text-sm font-semibold">{t(() => m.overview_activity_title())}</h2>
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
      </section>
    </Shell>
  );
}
