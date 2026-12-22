import { useQuery } from "~/lib/query";
import { Link } from "@tanstack/solid-router";
import { Show, createEffect, createSignal, onSettled, untrack } from "solid-js";
import { Portal } from "@solidjs/web";
import type { JSX } from "@solidjs/web";

import { Button } from "~/components/ui/button";
import { ArrowRightLeft, Pencil, Trash2 } from "~/components/icons";
import { Tooltip } from "~/components/tooltip";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { DataGrid } from "~/components/data-grid";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Select } from "~/components/select";
import { HandoffCard } from "~/components/overview";
import { Shell } from "~/components/shell";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { Skeleton } from "~/components/ui/skeleton";
import { StatCell, StatStrip } from "~/components/stat-strip";
import {
  adminDeleteWorkspace,
  adminMergeWorkspace,
  adminMoveProject,
  adminPurgeProject,
  adminRenameProject,
  adminRenameWorkspace,
} from "~/lib/admin-api";
import { listProjectsForWorkspace, listWorkspaces, workspaceOverview } from "~/lib/api";
import { canAdminWrite, isAdminTier, tier } from "~/lib/auth";
import { engineErrorText } from "~/lib/engine-errors";
import { formatDateShort } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import type { ProjectSummary, WorkspaceOverview, WorkspaceSummary } from "~/lib/types";
import { ConfirmNameDialog } from "~/components/confirm-name-dialog";
import * as m from "~/paraglide/messages";

type ConflictMode = "block" | "duplicate" | "overwrite";

type TabValue = "projects" | "overview" | "danger";

type ProjectAction =
  | { kind: "move"; project: string }
  | { kind: "purge"; project: string }
  | { kind: "rename"; project: string };

function TypedConfirm(props: {
  children?: JSX.Element;
  disabled?: boolean;
  /** Motivo visível do desabillitar (ex.: merge sem destino) — exibido sob o botão. */
  disabledReason?: string;
  error: string | null;
  label: string;
  pending: boolean;
  variant?: "default" | "destructive";
  onConfirm: () => void;
}) {
  const [ask, setAsk] = createSignal(false);
  return (
    <div class="flex flex-col gap-2">
      {props.children}
      <Button
        disabled={props.pending || props.disabled}
        onClick={() => setAsk(true)}
        type="button"
        variant={props.variant ?? "default"}
      >
        {props.pending ? t(() => m.state_loading()) : props.label}
      </Button>
      {/* O erro vive só no diálogo da ação (r10-F6: o mesmo erro não se
          repete sob o botão nem nos cartões das outras ações). */}
      <Show when={props.disabled && props.disabledReason}>
        {(reason) => <p class="text-xs text-muted-foreground">{reason()}</p>}
      </Show>
      <Show when={ask()}>
        <ConfirmDialog
          body={t(() => m.confirm_irreversible())}
          confirmLabel={props.label}
          destructive={props.variant === "destructive"}
          error={props.error}
          pending={props.pending}
          title={props.label}
          onClose={() => setAsk(false)}
          onConfirm={() => props.onConfirm()}
        />
      </Show>
    </div>
  );
}

function ConflictSelect(props: { disabled?: boolean; value: ConflictMode; onChange: (value: ConflictMode) => void }) {
  return (
    <label class="flex flex-col gap-1.5 text-sm font-medium">
      {t(() => m.workspaces_on_conflict())}
      <Select
        disabled={props.disabled}
        options={[
          { label: t(() => m.workspaces_conflict_block()), value: "block" },
          { label: t(() => m.workspaces_conflict_overwrite()), value: "overwrite" },
          { label: t(() => m.workspaces_conflict_duplicate()), value: "duplicate" },
        ]}
        value={props.value}
        onChange={props.onChange}
      />
    </label>
  );
}

function ForceCheck(props: { checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <label class="flex items-center gap-2 text-sm">
      <Checkbox checked={props.checked} disabled={props.disabled} onCheckedChange={(checked) => props.onChange(checked === true)} />
      <span>{t(() => m.workspaces_force())}</span>
    </label>
  );
}

/**
 * Purga de projeto em modal: mesmo padrão de foco do ConfirmDialog
 * (foco ao abrir, Esc e clique fora fecham quando não está pendente).
 * Em erro, o diálogo fica aberto com a mensagem — quem chama não fecha.
 */
export function PurgeProjectDialog(props: {
  error: string | null;
  force: boolean;
  pending: boolean;
  project: string;
  onClose: () => void;
  onConfirm: () => void;
  onForceChange: (value: boolean) => void;
}) {
  let dialog: HTMLDivElement | undefined;
  onSettled(() => {
    dialog?.focus();
  });
  const title = () => `${t(() => m.workspaces_project_purge())} ${props.project}`;
  return (
    <Portal>
      <div
        class="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
        role="presentation"
        onClick={() => {
          if (!props.pending) props.onClose();
        }}
      >
        <div
          ref={dialog}
          aria-label={title()}
          aria-modal="true"
          class="flex w-[420px] max-w-full flex-col gap-4 rounded-lg border border-hairline bg-content-bg p-4 shadow-card outline-none focus-visible:ring-2 focus-visible:ring-ring"
          role="dialog"
          tabindex="-1"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !props.pending) {
              // O diálogo é dono do Esc: `preventDefault` marca isso para
              // quem ouve o Esc no documento (ver `AboutDialog` em shell.tsx).
              event.preventDefault();
              props.onClose();
            }
          }}
        >
          <h2 class="text-sm font-medium">{title()}</h2>
          <p class="text-sm text-muted-foreground">{t(() => m.confirm_irreversible())}</p>
          <ForceCheck checked={props.force} disabled={props.pending} onChange={props.onForceChange} />
          <Show when={props.error}>
            {(message) => (
              <p class="text-sm text-destructive" role="alert">
                {message()}
              </p>
            )}
          </Show>
          <div class="flex justify-end gap-2">
            <Button
              class="font-normal"
              disabled={props.pending}
              type="button"
              variant="outline"
              onClick={props.onClose}
            >
              {t(() => m.confirm_cancel())}
            </Button>
            <Button
              disabled={props.pending}
              type="button"
              variant="destructive"
              onClick={() => {
                if (!props.pending) props.onConfirm();
              }}
            >
              {props.pending ? t(() => m.state_loading()) : t(() => m.workspaces_confirm())}
            </Button>
          </div>
        </div>
      </div>
    </Portal>
  );
}

export function WorkspaceDetailScreen(props: {
  onTabChange?: (tab: "projects" | "overview" | "danger") => void;
  tab?: "projects" | "overview" | "danger";
  workspace: string;
}) {
  const projectsQ = useQuery<ProjectSummary[]>(() => ({
    queryFn: () => listProjectsForWorkspace(props.workspace),
    queryKey: ["api", "projects", props.workspace],
  }));
  const overviewQ = useQuery<WorkspaceOverview | null>(() => ({
    queryFn: () => workspaceOverview(props.workspace),
    queryKey: ["api", "overview", props.workspace],
  }));
  const workspacesQ = useQuery<WorkspaceSummary[]>(() => ({
    enabled: isAdminTier(tier()),
    queryFn: listWorkspaces,
    queryKey: ["api", "workspaces"],
  }));

  const [busy, setBusy] = createSignal(false);
  const [actionError, setActionError] = createSignal<string | null>(null);
  // Ação whose falha produziu `actionError`: o erro só é exibido no cartão
  // dela (r10-F6 — antes o mesmo erro aparecia nos três cartões da zona).
  const [failedAction, setFailedAction] = createSignal<string | null>(null);
  const [deleteAsk, setDeleteAsk] = createSignal(false);
  const [renameTo, setRenameTo] = createSignal("");
  const [mergeTo, setMergeTo] = createSignal("");
  const [mergeConflict, setMergeConflict] = createSignal<ConflictMode>("block");
  const [mergeForce, setMergeForce] = createSignal(false);
  const [deleteForce, setDeleteForce] = createSignal(false);
  const [projectAction, setProjectAction] = createSignal<ProjectAction | null>(null);
  const [projectTo, setProjectTo] = createSignal("");
  const [moveTo, setMoveTo] = createSignal("");
  const [moveConflict, setMoveConflict] = createSignal<ConflictMode>("block");
  const [moveForce, setMoveForce] = createSignal(false);
  const [purgeForce, setPurgeForce] = createSignal(false);

  const otherWorkspaces = () =>
    (workspacesQ.data ?? []).map((row) => row.workspace_name).filter((name) => name !== props.workspace);

  const go = (path: string) => {
    window.location.assign(path);
  };

  const run = async (
    actionId: string,
    op: () => Promise<unknown>,
    after?: { done?: () => void; href?: string },
  ) => {
    setBusy(true);
    setActionError(null);
    setFailedAction(null);
    try {
      await op();
      if (after?.href) {
        go(after.href);
        return;
      }
      after?.done?.();
      await Promise.all([projectsQ.refetch(), overviewQ.refetch()]);
    } catch (error) {
      // r10-F5: a recusa do servidor ("admin operation is root-only…") não
      // pode vazar em inglês cru no diálogo da ação.
      setActionError(engineErrorText(error));
      setFailedAction(actionId);
    } finally {
      setBusy(false);
    }
  };

  // Aba ativa: a URL é a fonte quando chega de fora (`?tab=`, padrão de
  // /config — A2); o clique na aba espelha para ela. O subtítulo do cabeçalho
  // acompanha a aba (J8-F4/J8-F5).
  const [tab, setTab] = createSignal<TabValue>(untrack(() => props.tab) ?? "projects");
  createEffect(
    () => props.tab,
    (next) => {
      // F6 (rodada 2): `?tab=` ausente (navegação sem busca — paleta de
      // comandos, link) volta para a aba padrão; o mesmo tratamento do
      // `undefined` em scope-messages.tsx (volta a inbox).
      setTab(next ?? "projects");
    },
  );
  // `?tab=danger` com perfil `user`: a aba não existe (gate `canAdminWrite`)
  // — a tela cai em Projects em vez de renderizar conteúdo vazio.
  const effectiveTab = (): TabValue =>
    tab() === "danger" && !canAdminWrite(tier()) ? "projects" : tab();
  const changeTab = (value: string) => {
    const next: TabValue = value === "overview" || value === "danger" ? value : "projects";
    setTab(next);
    props.onTabChange?.(next);
  };
  const tabSubtitle = () =>
    effectiveTab() === "overview"
      ? t(() => m.ws_metrics_subtitle())
      : effectiveTab() === "danger"
        ? t(() => m.ws_danger_subtitle())
        : t(() => m.workspace_subtitle());

  return (
    <Shell
      description={<span>{tabSubtitle()}</span>}
      crumb={[
        { label: t(() => m.nav_workspaces()), to: "/workspaces" },
        { label: props.workspace },
      ]}
      heading={<span>{props.workspace}</span>}
      level="server"
    >
      <Tabs onValueChange={(value) => value && changeTab(value)} value={effectiveTab()}>
      <TabsList>
        <TabsTrigger value="projects">{t(() => m.home_projects())}</TabsTrigger>
        <TabsTrigger value="overview">{t(() => m.ws_metrics())}</TabsTrigger>
        {/* Zona de risco: mutações `/admin/*` — só perfis admin no modo
            multiusuário (r9-F7); o perfil `user` nem vê a aba. */}
        <Show when={canAdminWrite(tier())}>
          <TabsTrigger value="danger">{t(() => m.workspaces_risk())}</TabsTrigger>
        </Show>
      </TabsList>
      <TabsContent keepMounted class="flex flex-col gap-4" value="projects">
        <Show
          fallback={
            <div class="flex flex-col gap-3">
              <Skeleton class="h-4 w-1/3 rounded-md" />
              <Skeleton class="h-24 w-full rounded-md" />
            </div>
          }
          when={!projectsQ.isPending}
        >
          <Show
            fallback={
              <div class="flex flex-col items-start gap-2" role="alert">
                <strong class="text-sm">{t(() => m.state_error_title())}</strong>
                <p class="text-sm text-destructive">{engineErrorText(projectsQ.error)}</p>
                <Button onClick={() => void projectsQ.refetch()} type="button" variant="outline">
                  {t(() => m.state_retry())}
                </Button>
              </div>
            }
            when={!projectsQ.isError}
          >
            <DataGrid
              empty={t(() => m.home_no_projects_body())}
              persistKey={`workspace-projects:${props.workspace}`}
              items={projectsQ.data ?? []}
              tableClass="table-fixed"
              columns={[
                {
                  id: "project",
                  label: t(() => m.workspaces_col_project()),
                  class: "w-[45%] truncate",
                  search: (row) => row.project_name,
                  sortValue: (row) => row.project_name,
                  cell: (row) => (
                    <Link
                      class="block truncate hover:underline"
                      to="/s/$workspace/$project"
                      params={{ project: row.project_name, workspace: props.workspace }}
                    >
                      {row.project_name}
                    </Link>
                  ),
                },
                {
                  id: "pages",
                  label: t(() => m.workspaces_col_pages()),
                  class: "w-32 text-center tabular-nums",
                  sortValue: (row) => row.page_count,
                  cell: (row) => row.page_count,
                },
                {
                  id: "updated",
                  label: t(() => m.workspaces_col_updated()),
                  class: "w-44 truncate tabular-nums",
                  sortValue: (row) => row.last_updated ?? "",
                  cell: (row) => formatDateShort(row.last_updated),
                },
                ...(canAdminWrite(tier())
                  ? [
                      {
                        id: "actions",
                        // Nome acessível só para leitores de tela (r1-F5, como
                        // a coluna de ações de messages); a coluna não entra no
                        // seletor (hideable: false).
                        label: t(() => m.table_actions()),
                        headerHidden: true,
                        class: "w-32",
                        hideable: false,
                        cell: (row: (typeof projectsQ.data) extends (infer R)[] | undefined ? R : never) => (
                          <div class="flex justify-end gap-1">
                            <Tooltip content={t(() => m.workspaces_project_rename())}>
                              <Button
                                aria-label={t(() => m.workspaces_project_rename())}
                                size="icon-sm"
                                type="button"
                                variant="ghost"
                                onClick={() => {
                                  setProjectAction({ kind: "rename", project: row.project_name });
                                  setProjectTo("");
                                  setActionError(null);
                                }}
                              >
                                <Pencil size={16} />
                              </Button>
                            </Tooltip>
                            <Tooltip content={t(() => m.workspaces_project_move())}>
                              <Button
                                aria-label={t(() => m.workspaces_project_move())}
                                size="icon-sm"
                                type="button"
                                variant="ghost"
                                onClick={() => {
                                  setProjectAction({ kind: "move", project: row.project_name });
                                  setMoveTo(otherWorkspaces()[0] ?? "");
                                  setMoveConflict("block");
                                  setMoveForce(false);
                                  setActionError(null);
                                }}
                              >
                                <ArrowRightLeft size={16} />
                              </Button>
                            </Tooltip>
                            <Tooltip content={t(() => m.workspaces_project_purge())}>
                              <Button
                                aria-label={t(() => m.workspaces_project_purge())}
                                size="icon-sm"
                                type="button"
                                variant="ghost"
                                onClick={() => {
                                  setProjectAction({ kind: "purge", project: row.project_name });
                                  setPurgeForce(false);
                                  setActionError(null);
                                }}
                              >
                                <Trash2 size={16} />
                              </Button>
                            </Tooltip>
                          </div>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </Show>
        </Show>
          <Show when={projectAction()?.kind === "purge" ? null : projectAction()}>
            {(action) => (
              <div class="flex flex-col gap-4 rounded-lg border border-hairline p-4">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-sm font-medium">
                    <Show when={action().kind === "rename"}>{t(() => m.workspaces_project_rename())}</Show>
                    <Show when={action().kind === "move"}>{t(() => m.workspaces_project_move())}</Show>
                    <span class="ml-2 text-xs text-muted-foreground">{action().project}</span>
                  </span>
                  <Button
                    onClick={() => {
                      setProjectAction(null);
                      setActionError(null);
                    }}
                   
                    type="button"
                    variant="ghost"
                  >
                    ×
                  </Button>
                </div>
                <Show when={action().kind === "rename" ? action().project : false}>
                  <TypedConfirm
                    disabled={!projectTo().trim() || projectTo().trim() === action().project}
                    error={failedAction() === "rename-project" ? actionError() : null}
                    label={t(() => m.workspaces_confirm())}
                    pending={busy()}
                    onConfirm={() => {
                      const to = projectTo().trim();
                      if (!to || to === action().project) return;
                      void run(
                        "rename-project",
                        () => adminRenameProject(props.workspace, action().project, to),
                        { done: () => setProjectAction(null) },
                      );
                    }}
                  >
                    <label class="flex flex-col gap-1.5 text-sm font-medium">
                      {t(() => m.workspaces_rename_to())}
                      <Input
                        disabled={busy()}
                        onValueChange={(value) => setProjectTo(value)}
                        value={projectTo()}
                      />
                    </label>
                  </TypedConfirm>
                </Show>
                <Show when={action().kind === "move" ? action().project : false}>
                  <TypedConfirm
                    disabled={!moveTo() || moveTo() === props.workspace}
                    error={failedAction() === "move-project" ? actionError() : null}
                    label={t(() => m.workspaces_confirm())}
                    pending={busy()}
                    variant="destructive"
                    onConfirm={() => {
                      const to = moveTo();
                      if (!to) return;
                      void run(
                        "move-project",
                        () =>
                          adminMoveProject({
                            force: moveForce(),
                            from_workspace: props.workspace,
                            on_conflict: moveConflict(),
                            project: action().project,
                            to_workspace: to,
                          }),
                        { done: () => setProjectAction(null) },
                      );
                    }}
                  >
                    <label class="flex flex-col gap-1.5 text-sm font-medium">
                      {t(() => m.workspaces_move_to())}
                      <Select
                        disabled={busy()}
                        options={[
                          { label: t(() => m.workspaces_move_to()), value: "" },
                          ...otherWorkspaces().map((name) => ({ label: name, value: name })),
                        ]}
                        value={moveTo()}
                        onChange={setMoveTo}
                      />
                    </label>
                    <ConflictSelect disabled={busy()} onChange={setMoveConflict} value={moveConflict()} />
                    <ForceCheck checked={moveForce()} disabled={busy()} onChange={setMoveForce} />
                  </TypedConfirm>
                </Show>
              </div>
            )}
          </Show>
          <Show when={projectAction()?.kind === "purge" ? projectAction() : null}>
            {(action) => {
              const a = action() as Extract<ProjectAction, { kind: "purge" }>;
              return (
                <PurgeProjectDialog
                  error={failedAction() === "purge-project" ? actionError() : null}
                  force={purgeForce()}
                  pending={busy()}
                  project={a.project}
                  onClose={() => {
                    setProjectAction(null);
                    setActionError(null);
                  }}
                  onConfirm={() => {
                    if (busy()) return;
                    void run(
                      "purge-project",
                      () =>
                        adminPurgeProject(
                          { project: a.project, workspace: props.workspace },
                          purgeForce(),
                        ),
                      { done: () => setProjectAction(null) },
                    );
                  }}
                  onForceChange={setPurgeForce}
                />
              );
            }}
          </Show>
      </TabsContent>

      <TabsContent keepMounted class="flex flex-col gap-4" value="overview">
        <Show
          fallback={
            <div class="flex flex-col gap-3">
              <Skeleton class="h-4 w-1/3 rounded-md" />
              <Skeleton class="h-16 w-full rounded-md" />
            </div>
          }
          when={!overviewQ.isPending}
        >
          <Show
            fallback={<p class="text-sm text-muted-foreground">{t(() => m.workspaces_no_overview())}</p>}
            when={overviewQ.data}
          >
            {(overview) => (
              <div class="flex flex-col gap-4">
                <Show when={overview().handoff}>{(handoff) => <HandoffCard handoff={handoff()} />}</Show>
                <StatStrip>
                  <StatCell label={t(() => m.overview_pages())} value={overview().briefing.counts.pages_latest} />
                  <StatCell label={t(() => m.overview_versions())} value={overview().briefing.counts.pages_all} />
                  <StatCell label={t(() => m.overview_sessions())} value={overview().briefing.counts.sessions} />
                  <StatCell label={t(() => m.overview_observations())} value={overview().briefing.counts.observations} />
                </StatStrip>
                <div class="flex flex-col gap-2">
                  <span class="text-xs text-muted-foreground">{t(() => m.workspaces_activity_7d())}</span>
                  <StatStrip>
                    <StatCell
                      label={t(() => m.workspaces_activity_sessions())}
                      value={overview().briefing.activity_7d.sessions}
                    />
                    <StatCell
                      label={t(() => m.workspaces_activity_observations())}
                      value={overview().briefing.activity_7d.observations}
                    />
                    <StatCell
                      label={t(() => m.workspaces_activity_pages())}
                      value={overview().briefing.activity_7d.pages_updated}
                    />
                  </StatStrip>
                </div>
                <div class="flex flex-col gap-2">
                  <span class="text-xs text-muted-foreground">{t(() => m.workspaces_activity_30d())}</span>
                  <StatStrip>
                    <StatCell
                      label={t(() => m.workspaces_activity_sessions())}
                      value={overview().briefing.activity_30d.sessions}
                    />
                    <StatCell
                      label={t(() => m.workspaces_activity_observations())}
                      value={overview().briefing.activity_30d.observations}
                    />
                    <StatCell
                      label={t(() => m.workspaces_activity_pages())}
                      value={overview().briefing.activity_30d.pages_updated}
                    />
                  </StatStrip>
                </div>
                <div class="flex flex-col gap-2">
                  <span class="text-xs text-muted-foreground">{t(() => m.ws_health_title())}</span>
                  <StatStrip>
                    <StatCell label={t(() => m.health_stale())} value={overview().health.stale} />
                    <StatCell label={t(() => m.health_duplicates())} value={overview().health.duplicates} />
                    <StatCell label={t(() => m.health_orphans())} value={overview().health.orphans} />
                  </StatStrip>
                </div>
              </div>
            )}
          </Show>
        </Show>
      </TabsContent>

      {/* Mutações `/admin/*` do workspace: só perfis admin no modo
          multiusuário (r9-F7 — o servidor recusava o perfil `user` com
          "admin operation is root-only in multi-user mode"). O gate é
          `canAdminWrite` (root e anonymous-admin), não `canMutate`. */}
      <Show when={canAdminWrite(tier())}>
        <TabsContent keepMounted class="flex flex-col gap-4" value="danger">
          <div class="flex flex-col gap-4">
            <div class="flex flex-col gap-4 rounded-lg border border-hairline p-4">
              <span class="text-sm font-medium">{t(() => m.workspaces_rename())}</span>
              <TypedConfirm
                disabled={!renameTo().trim() || renameTo().trim() === props.workspace}
                error={failedAction() === "rename-ws" ? actionError() : null}
                label={t(() => m.workspaces_confirm())}
                pending={busy()}
                onConfirm={() => {
                  const to = renameTo().trim();
                  if (!to || to === props.workspace) return;
                  void run(
                    "rename-ws",
                    () => adminRenameWorkspace(props.workspace, to),
                    { href: `/workspaces/${encodeURIComponent(to)}` },
                  );
                }}
              >
                <label class="flex flex-col gap-1.5 text-sm font-medium">
                  {t(() => m.workspaces_rename_to())}
                  <Input
                    disabled={busy()}
                    onValueChange={(value) => setRenameTo(value)}
                    value={renameTo()}
                  />
                </label>
              </TypedConfirm>
            </div>

            <div class="flex flex-col gap-4 rounded-lg border border-hairline p-4">
              <span class="text-sm font-medium">{t(() => m.workspaces_merge())}</span>
              <TypedConfirm
                disabled={!mergeTo() || mergeTo() === props.workspace}
                disabledReason={
                  !mergeTo() ? t(() => m.workspaces_merge_need_target()) : undefined
                }
                error={failedAction() === "merge-ws" ? actionError() : null}
                label={t(() => m.workspaces_confirm())}
                pending={busy()}
                onConfirm={() => {
                  const to = mergeTo();
                  if (!to) return;
                  void run(
                    "merge-ws",
                    () =>
                      adminMergeWorkspace(props.workspace, to, {
                        force: mergeForce(),
                        on_conflict: mergeConflict(),
                      }),
                    { href: `/workspaces/${encodeURIComponent(to)}` },
                  );
                }}
              >
                <label class="flex flex-col gap-1.5 text-sm font-medium">
                  {t(() => m.workspaces_merge_into())}
                  <Select
                    disabled={busy()}
                    options={[
                      { label: t(() => m.workspaces_merge_into()), value: "" },
                      ...otherWorkspaces().map((name) => ({ label: name, value: name })),
                    ]}
                    value={mergeTo()}
                    onChange={setMergeTo}
                  />
                </label>
                <ConflictSelect disabled={busy()} onChange={setMergeConflict} value={mergeConflict()} />
                <ForceCheck checked={mergeForce()} disabled={busy()} onChange={setMergeForce} />
              </TypedConfirm>
            </div>

            <div class="flex flex-col gap-4 rounded-lg border border-hairline p-4">
              <span class="text-sm font-medium">{t(() => m.workspaces_delete())}</span>
              {/* J8-F1/J8-F3: apagar exige digitar o nome do workspace e a
                  zona avisa que a ação é irreversível. */}
              <p class="text-sm text-destructive">{t(() => m.confirm_irreversible())}</p>
              <div class="flex flex-col gap-2">
                <ForceCheck checked={deleteForce()} disabled={busy()} onChange={setDeleteForce} />
                <Button
                  disabled={busy()}
                  onClick={() => {
                    setActionError(null);
                    setFailedAction(null);
                    setDeleteAsk(true);
                  }}
                  type="button"
                  variant="destructive"
                >
                  {busy() ? t(() => m.state_loading()) : t(() => m.workspaces_confirm())}
                </Button>
              </div>
              <Show when={deleteAsk()}>
                <ConfirmNameDialog
                  body={t(() => m.confirm_irreversible())}
                  confirmLabel={t(() => m.workspaces_delete())}
                  destructive
                  pending={busy()}
                  target={props.workspace}
                  title={t(() => m.workspaces_delete())}
                  onClose={() => setDeleteAsk(false)}
                  onConfirm={async () => {
                    // O erro propaga para o diálogo (mesmo padrão do apagar
                    // página): `ConfirmNameDialog` captura e mostra.
                    setBusy(true);
                    try {
                      await adminDeleteWorkspace(props.workspace, deleteForce());
                      go("/workspaces");
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              </Show>
            </div>
          </div>

        </TabsContent>
      </Show>
      </Tabs>
    </Shell>

  );
}
