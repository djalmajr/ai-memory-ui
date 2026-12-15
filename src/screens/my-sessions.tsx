import { useQuery } from "~/lib/query";
import { For, Show, createEffect, createSignal } from "solid-js";

import { Button } from "~/components/button";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { DataGrid } from "~/components/data-grid";
import { ChevronLeft, ChevronRight, Eye, Trash2, X } from "~/components/icons";
import { ScrollArea } from "~/components/scroll-area";
import { Select } from "~/components/select";
import { Shell } from "~/components/shell";
import { Skeleton } from "~/components/skeleton";
import { EmptyState } from "~/components/ui-bits";
import { ApiError } from "~/lib/api";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import {
  isManagementRouteMissing,
  myProjects,
  mySessionObservations,
  mySessions,
  purgeMySession,
  type MyProject,
  type MySessionSummary,
  type PurgeMySessionReport,
} from "~/lib/management-api";
import * as m from "~/paraglide/messages";

// "Minhas sessões" (`/management/v1/*`): seletor de projeto, sessões do
// projeto (página de 50 por offset), observações em drawer e purge em dois
// passos — `dry_run` mostra as contagens, `confirm` apaga.

const PAGE_SIZE = 50;

function projectKey(p: MyProject): string {
  return JSON.stringify([p.workspace_id, p.project_id]);
}

/**
 * A chave do seletor são os ids; o escopo que vai para o engine são os
 * NOMES (`workspace_name`/`project_name`) — `scope()` no engine resolve por
 * nome, e com ids responde 404 `project not found`.
 */
export function projectScope(
  projects: readonly MyProject[],
  key: string | null,
): { workspace: string; project: string } | null {
  if (!key) return null;
  const found = projects.find((p) => projectKey(p) === key);
  return found ? { workspace: found.workspace_name, project: found.project_name } : null;
}

export function MySessionsScreen() {
  const [selectedKey, setSelectedKey] = createSignal<string | null>(null);
  const [offset, setOffset] = createSignal(0);
  const [viewing, setViewing] = createSignal<MySessionSummary | null>(null);
  const [purgeTarget, setPurgeTarget] = createSignal<{
    session: MySessionSummary;
    report: PurgeMySessionReport;
  } | null>(null);
  const [purgePending, setPurgePending] = createSignal(false);
  const [purgeError, setPurgeError] = createSignal<string | null>(null);
  const [rowError, setRowError] = createSignal<string | null>(null);

  const projectsQ = useQuery(() => ({
    queryKey: ["management", "projects"],
    queryFn: myProjects,
  }));

  const scope = () => projectScope(projectsQ.data ?? [], selectedKey());

  createEffect(
    () => [projectsQ.data, selectedKey()] as const,
    ([projects, key]) => {
      if (projects && projects.length > 0 && !key) {
        setSelectedKey(projectKey(projects[0]));
      }
    },
  );

  const sessionsQ = useQuery(() => ({
    enabled: scope() !== null,
    queryFn: () => {
      const s = scope()!;
      return mySessions(s.workspace, s.project, offset());
    },
    queryKey: ["management", "sessions", selectedKey(), offset()],
  }));

  const rows = () => sessionsQ.data?.sessions ?? [];
  const page = () => Math.floor(offset() / PAGE_SIZE) + 1;

  const startPurge = async (session: MySessionSummary) => {
    const s = scope();
    if (!s) return;
    setRowError(null);
    setPurgeError(null);
    try {
      const report = await purgeMySession(session.session_id, {
        workspace: s.workspace,
        project: s.project,
        dry_run: true,
      });
      setPurgeTarget({ session, report });
    } catch (caught) {
      setRowError(caught instanceof ApiError ? caught.message : String(caught));
    }
  };

  const confirmPurge = async () => {
    const target = purgeTarget();
    const s = scope();
    if (!target || !s) return;
    setPurgePending(true);
    setPurgeError(null);
    try {
      await purgeMySession(target.session.session_id, {
        workspace: s.workspace,
        project: s.project,
        confirm: true,
      });
      setPurgeTarget(null);
      void sessionsQ.refetch();
      void projectsQ.refetch();
    } catch (caught) {
      setPurgeError(caught instanceof ApiError ? caught.message : String(caught));
    } finally {
      setPurgePending(false);
    }
  };

  return (
    <Shell
      description={<span>{t(() => m.my_sessions_subtitle())}</span>}
      heading={<span>{t(() => m.my_sessions_title())}</span>}
      screen={t(() => m.nav_my_sessions())}
      level="server"
    >
      <div class="flex flex-col gap-4">
        <Show when={rowError()}>
          {(message) => (
            <p class="text-xs text-destructive" role="alert">
              {message()}
            </p>
          )}
        </Show>

        <Show when={projectsQ.isPending}>
          <div class="flex flex-col gap-2">
            <Skeleton class="h-8 w-64 rounded-md" />
            <Skeleton class="h-24 w-full rounded-md" />
          </div>
        </Show>

        <Show when={projectsQ.isError && isManagementRouteMissing(projectsQ.error)}>
          <EmptyState
            title={t(() => m.my_sessions_disabled_title())}
            body={t(() => m.my_sessions_disabled_body())}
          />
        </Show>

        <Show when={projectsQ.isError && !isManagementRouteMissing(projectsQ.error)}>
          <div class="flex flex-col items-start gap-2">
            <EmptyState
              title={t(() => m.state_error_title())}
              body={
                projectsQ.error instanceof ApiError
                  ? projectsQ.error.message
                  : t(() => m.state_error_title())
              }
            />
            <Button variant="outline" onClick={() => void projectsQ.refetch()}>
              {t(() => m.state_retry())}
            </Button>
          </div>
        </Show>

        <Show when={!projectsQ.isPending && !projectsQ.isError}>
          <Show
            when={(projectsQ.data ?? []).length > 0}
            fallback={
              <EmptyState
                title={t(() => m.state_empty_title())}
                body={t(() => m.my_sessions_no_projects())}
              />
            }
          >
            <div class="flex max-w-sm flex-col gap-1.5">
              <label class="text-sm font-medium" for="my-sessions-project">
                {t(() => m.my_sessions_project())}
              </label>
              <Select
                options={(projectsQ.data ?? []).map((p) => ({
                  label: `${p.workspace_name} / ${p.project_name}`,
                  value: projectKey(p),
                }))}
                placeholder={t(() => m.my_sessions_project_placeholder())}
                value={selectedKey() ?? ""}
                onChange={(value) => {
                  setSelectedKey(value || null);
                  setOffset(0);
                }}
              />
            </div>
          </Show>

          <Show when={!scope()}>
            <p class="text-xs text-muted-foreground">{t(() => m.my_sessions_empty_project())}</p>
          </Show>

          <Show when={scope() && sessionsQ.isPending}>
            <div class="flex flex-col gap-2">
              <Skeleton class="h-8 w-full rounded-md" />
              <Skeleton class="h-8 w-full rounded-md" />
            </div>
          </Show>

          {/* O 404 de GET /projects já decidiu se a rota existe: qualquer
              erro de sessões daqui para baixo (404 de escopo incluso) é erro
              comum com a mensagem do engine, nunca "desligado". */}
          <Show when={scope() && sessionsQ.isError}>
            <div class="flex flex-col items-start gap-2" role="alert">
              <p class="text-sm text-destructive">
                {sessionsQ.error instanceof ApiError
                  ? sessionsQ.error.message
                  : t(() => m.state_error_title())}
              </p>
              <Button variant="outline" onClick={() => void sessionsQ.refetch()}>
                {t(() => m.state_retry())}
              </Button>
            </div>
          </Show>

          <Show when={scope() && !sessionsQ.isPending && !sessionsQ.isError}>
            <div class="flex flex-col gap-2">
              <DataGrid
                empty={t(() => m.sessions_empty())}
                items={rows()}
                columns={[
                  {
                    id: "agent",
                    label: t(() => m.sessions_col_agent()),
                    class: "w-32 truncate",
                    filter: {
                      label: t(() => m.sessions_col_agent()),
                      value: (row) => row.agent_kind,
                    },
                    search: (row) => row.agent_kind,
                    sortValue: (row) => row.agent_kind,
                    cell: (row) => row.agent_kind,
                  },
                  {
                    id: "started",
                    label: t(() => m.sessions_col_started()),
                    class: "w-40 tabular-nums",
                    sortValue: (row) => row.started_at,
                    cell: (row) => formatDateTime(fromRfc3339(row.started_at)),
                  },
                  {
                    id: "ended",
                    label: t(() => m.sessions_col_ended()),
                    class: "w-40 tabular-nums",
                    sortValue: (row) => row.ended_at ?? "",
                    cell: (row) =>
                      row.ended_at
                        ? formatDateTime(fromRfc3339(row.ended_at))
                        : t(() => m.sessions_open()),
                  },
                  {
                    id: "observations",
                    label: t(() => m.sessions_col_observations()),
                    class: "w-28 tabular-nums",
                    sortValue: (row) => row.observation_count,
                    cell: (row) => row.observation_count,
                  },
                  {
                    id: "cwd",
                    label: t(() => m.my_sessions_col_cwd()),
                    class: "min-w-40 truncate text-xs",
                    search: (row) => row.cwd ?? "",
                    cell: (row) => row.cwd ?? "—",
                  },
                  {
                    id: "actions",
                    label: "",
                    class: "w-24",
                    hideable: false,
                    cell: (row) => (
                      <div class="flex gap-1">
                        <Button
                          aria-label={t(() => m.my_sessions_view())}
                          size="icon-xs"
                          title={t(() => m.my_sessions_view())}
                          type="button"
                          variant="ghost"
                          onClick={() => setViewing(row)}
                        >
                          <Eye size={14} />
                        </Button>
                        <Button
                          aria-label={t(() => m.my_sessions_delete())}
                          size="icon-xs"
                          title={t(() => m.my_sessions_delete())}
                          type="button"
                          variant="ghost"
                          onClick={() => void startPurge(row)}
                        >
                          <Trash2 size={14} />
                        </Button>
                      </div>
                    ),
                  },
                ]}
              />
              <div class="flex w-full flex-wrap items-center justify-end gap-3 p-1">
                <div class="mr-auto self-start text-sm text-muted-foreground">
                  {t(() => m.sessions_page({ n: page() }))}
                </div>
                <Button
                  aria-label={t(() => m.sessions_prev())}
                  disabled={offset() === 0}
                  size="icon"
                  type="button"
                  variant="outline"
                  onClick={() => setOffset((v) => Math.max(0, v - PAGE_SIZE))}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  aria-label={t(() => m.sessions_next())}
                  disabled={rows().length < PAGE_SIZE}
                  size="icon"
                  type="button"
                  variant="outline"
                  onClick={() => setOffset((v) => v + PAGE_SIZE)}
                >
                  <ChevronRight />
                </Button>
              </div>
              <p class="text-xs text-muted-foreground">{t(() => m.my_sessions_purge_note())}</p>
            </div>
          </Show>
        </Show>
      </div>

      <Show when={viewing()}>
        {(session) => (
          <Show when={scope()}>
            {(s) => (
              <ObservationsDrawer
                project={s().project}
                session={session()}
                workspace={s().workspace}
                onClose={() => setViewing(null)}
              />
            )}
          </Show>
        )}
      </Show>

      <Show when={purgeTarget()}>
        {(target) => (
          <ConfirmDialog
            body={t(() =>
              m.my_sessions_purge_body({
                observations: target().report.observations_deleted,
                handoffs: target().report.handoffs_deleted,
                pages: target().report.pages_deleted,
              }),
            )}
            confirmLabel={t(() => m.my_sessions_delete())}
            destructive
            error={purgeError()}
            pending={purgePending()}
            title={t(() => m.my_sessions_purge_title())}
            onClose={() => setPurgeTarget(null)}
            onConfirm={() => void confirmPurge()}
          />
        )}
      </Show>
    </Shell>
  );
}

function ObservationsDrawer(props: {
  workspace: string;
  project: string;
  session: MySessionSummary;
  onClose: () => void;
}) {
  const [offset, setOffset] = createSignal(0);

  const obsQ = useQuery(() => ({
    queryFn: () =>
      mySessionObservations(
        props.session.session_id,
        props.workspace,
        props.project,
        offset(),
      ),
    queryKey: [
      "management",
      "observations",
      props.workspace,
      props.project,
      props.session.session_id,
      offset(),
    ],
  }));

  return (
    <>
      <div class="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm" onClick={props.onClose} />
      <aside class="fixed inset-y-0 right-0 z-50 flex w-[480px] max-w-full min-h-0 flex-col gap-4 border-l border-hairline bg-content-bg p-4 shadow-card">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <h2 class="text-sm font-medium">{t(() => m.my_sessions_obs_title())}</h2>
            <p class="truncate text-xs text-muted-foreground">{props.session.session_id}</p>
          </div>
          <Button
            aria-label={t(() => m.sessions_close())}
            size="icon"
            type="button"
            variant="ghost"
            onClick={props.onClose}
          >
            <X size={16} />
          </Button>
        </div>

        <Show when={obsQ.isPending}>
          <Skeleton class="h-24 w-full rounded-md" />
        </Show>
        <Show when={obsQ.isError}>
          <div class="flex flex-col items-start gap-2" role="alert">
            <p class="text-sm text-destructive">
              {obsQ.error instanceof ApiError
                ? obsQ.error.message
                : t(() => m.state_error_title())}
            </p>
            <Button type="button" variant="outline" onClick={() => void obsQ.refetch()}>
              {t(() => m.state_retry())}
            </Button>
          </div>
        </Show>
        <Show when={obsQ.data}>
          {(data) => (
            <>
              <p class="text-xs text-muted-foreground">
                {t(() => m.sessions_total({ n: data().total }))}
              </p>
              <Show
                when={data().records.length > 0}
                fallback={
                  <EmptyState
                    title={t(() => m.state_empty_title())}
                    body={t(() => m.my_sessions_obs_empty())}
                  />
                }
              >
                <ScrollArea fill class="min-h-0 flex-1">
                  <ul class="flex flex-col gap-3">
                    <For each={data().records}>
                      {(item) => (
                        <li class="flex flex-col gap-1 rounded-md border border-hairline p-2">
                          <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>{item.kind}</span>
                            <span class="tabular-nums">
                              {formatDateTime(fromRfc3339(item.created_at))}
                            </span>
                          </div>
                          <strong class="text-sm">{item.title}</strong>
                          <pre class="whitespace-pre-wrap text-sm">{item.body}</pre>
                        </li>
                      )}
                    </For>
                  </ul>
                </ScrollArea>
              </Show>
              <div class="flex items-center gap-2">
                <Button
                  disabled={offset() === 0}
                  type="button"
                  variant="outline"
                  onClick={() => setOffset((v) => Math.max(0, v - PAGE_SIZE))}
                >
                  {t(() => m.sessions_prev())}
                </Button>
                <Button
                  disabled={offset() + data().records.length >= data().total}
                  type="button"
                  variant="outline"
                  onClick={() => setOffset((v) => v + PAGE_SIZE)}
                >
                  {t(() => m.sessions_next())}
                </Button>
              </div>
            </>
          )}
        </Show>
      </aside>
    </>
  );
}
