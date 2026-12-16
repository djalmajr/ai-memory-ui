import { useQuery } from "~/lib/query";
import { For, Show, createEffect, createSignal, onSettled } from "solid-js";

import { Badge } from "~/components/badge";
import { Button } from "~/components/button";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { DataGrid } from "~/components/data-grid";
import { Check, ChevronLeft, ChevronRight, CircleHelp, Eye, PlusCircle, Search, Trash2, X } from "~/components/icons";
import { Content as PopoverContent, Portal as PopoverPortal, Root as PopoverRoot, Trigger as PopoverTrigger } from "~/components/popover";
import { ScrollArea } from "~/components/scroll-area";
import { Shell } from "~/components/shell";
import { Skeleton } from "~/components/skeleton";
import { EmptyState } from "~/components/ui-bits";
import { ApiError } from "~/lib/api";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { sessionsTotalText, t } from "~/lib/i18n";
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
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

// "Minhas sessões" (`/management/v1/*`): filtro de projeto na barra da grade, sessões do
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

/**
 * Filtro puro do seletor buscável: casa o texto `workspace / projeto`
 * (ou workspace, ou projeto) sem diferenciar maiúsculas; consulta vazia
 * devolve a lista toda.
 */
export function filterProjects(projects: readonly MyProject[], query: string): MyProject[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...projects];
  return projects.filter((p) => {
    const label = `${p.workspace_name} / ${p.project_name}`.toLowerCase();
    return (
      label.includes(q) ||
      p.workspace_name.toLowerCase().includes(q) ||
      p.project_name.toLowerCase().includes(q)
    );
  });
}

function projectLabel(p: MyProject): string {
  return `${p.workspace_name} / ${p.project_name}`;
}

// Filtro de projeto como chip na barra da grade, com o mesmo visual dos
// chips de faceta do `DataGrid` (borda tracejada, rótulo e valor escolhido
// em badge): seleção única, sem "limpar" — a API de sessões exige
// workspace+projeto (`mySessions`), então o chip marca "obrigatório"
// em vez de parecer removível.
// O popover tem busca no topo (padrão do cascader): digitar filtra por
// workspace/projeto e ↑/↓ + Enter escolhem pelo teclado, Esc fecha.
export function ProjectFilter(props: {
  onChange: (key: string) => void;
  projects: readonly MyProject[];
  value: string | null;
  /** Depois de uma escolha, a troca de estado da tela remonta o chip (carregando → grade): a instância nova pega o foco de volta. */
  refocus?: () => boolean;
  onRefocusDone?: () => void;
}) {
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [highlight, setHighlight] = createSignal(0);

  const filtered = () => filterProjects(props.projects, query());
  const selected = () => props.projects.find((p) => projectKey(p) === props.value) ?? null;

  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) return;
      setQuery("");
      const idx = props.projects.findIndex((p) => projectKey(p) === props.value);
      setHighlight(idx >= 0 ? idx : 0);
    },
  );

  // Destaque mudou (↑/↓ ou hover) → rola o item para dentro da lista, como
  // a paleta de comandos; sem isso o Enter escolheria um projeto invisível.
  createEffect(
    () => (open() ? highlight() : -1),
    (idx) => {
      if (idx < 0 || typeof document === "undefined") return;
      document.getElementById(`my-sessions-project-option-${idx}`)?.scrollIntoView?.({ block: "nearest" });
    },
  );

  const focusTrigger = () => document.getElementById("my-sessions-project")?.focus({ preventScroll: true });

  // Instância nova montada logo depois de uma escolha (a tela trocou de
  // estado): o gatilho antigo saiu do DOM com o foco, então este o retoma.
  onSettled(() => {
    if (props.refocus?.()) focusTrigger();
  });

  const pick = (project: MyProject) => {
    props.onChange(projectKey(project));
    setOpen(false);
    // O fechamento por Enter não devolve o foco sozinho (o Esc do painel
    // devolve): devolve aqui, depois que o painel desmonta.
    setTimeout(focusTrigger, 0);
  };

  const onSearchKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((v) => Math.min(v + 1, Math.max(0, filtered().length - 1)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((v) => Math.max(0, v - 1));
    } else if (event.key === "Enter") {
      const hit = filtered()[highlight()];
      if (hit) {
        event.preventDefault();
        pick(hit);
      }
    }
  };

  return (
      <PopoverRoot gutter={4} open={open()} placement="bottom-start" onOpenChange={setOpen}>
        <PopoverTrigger
          aria-haspopup="listbox"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-dashed border-border px-2.5 text-sm font-normal outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-background"
          id="my-sessions-project"
          onBlur={(event) => {
            // O usuário levou o foco para outro lugar (outro controle, ou o
            // `body` ao clicar em algo não focável): não há mais o que
            // retomar. Só a saída do próprio gatilho do DOM (remontagem)
            // mantém o pedido de retomar.
            const trigger = event.currentTarget;
            if (event.relatedTarget) props.onRefocusDone?.();
            else setTimeout(() => {
              if (trigger.isConnected) props.onRefocusDone?.();
            }, 0);
          }}
        >
          <PlusCircle class="text-muted-foreground" size={16} />
          {t(() => m.my_sessions_project())}
          <Show when={selected()}>
            {(project) => (
              <>
                <span class="mx-0.5 h-4 w-px bg-border" />
                <Badge class="max-w-56 truncate rounded-sm px-1 font-normal" variant="secondary">
                  {projectLabel(project())}
                </Badge>
                <span class="text-xs text-muted-foreground">
                  {t(() => m.my_sessions_project_required())}
                </span>
              </>
            )}
          </Show>
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent class="z-[70] w-72 max-w-[calc(100vw-2rem)] gap-0 p-0" role="listbox">
            <div class="relative border-b border-input">
              <Search class="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted-foreground" size={14} />
              <input
                aria-label={t(() => m.cascader_search_placeholder())}
                autofocus
                class="h-8 w-full bg-transparent pr-2 pl-7 text-sm outline-none placeholder:text-muted-foreground"
                placeholder={t(() => m.cascader_search_placeholder())}
                type="text"
                value={query()}
                onInput={(event) => {
                  setQuery(event.currentTarget.value);
                  setHighlight(0);
                }}
                onKeyDown={onSearchKeyDown}
                onPointerDown={(event) => event.stopPropagation()}
              />
            </div>
            <Show
              when={filtered().length > 0}
              fallback={
                <p class="px-3 py-6 text-center text-xs text-muted-foreground">
                  {t(() => m.cascader_no_results())}
                </p>
              }
            >
              <ScrollArea class="max-h-72 p-1">
                <For each={filtered()}>
                  {(project, index) => {
                    const isSelected = () => projectKey(project) === props.value;
                    return (
                      <button
                        aria-selected={isSelected() ? "true" : "false"}
                        class={cn(
                          "relative flex w-full cursor-default items-center rounded-md py-1 pr-8 pl-1.5 text-left text-sm outline-hidden select-none hover:bg-accent hover:text-accent-foreground",
                          index() === highlight() && "bg-accent/60",
                          isSelected() && "font-medium",
                        )}
                        id={`my-sessions-project-option-${index()}`}
                        role="option"
                        type="button"
                        onClick={() => pick(project)}
                        onMouseEnter={() => setHighlight(index())}
                      >
                        <span class="truncate">{projectLabel(project)}</span>
                        <Show when={isSelected()}>
                          <Check class="pointer-events-none absolute right-2" size={16} />
                        </Show>
                      </button>
                    );
                  }}
                </For>
              </ScrollArea>
            </Show>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
  );
}

function MySessionsHelp() {
  const [open, setOpen] = createSignal(false);
  const id = "my-sessions-help";
  return (
    <div class="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <Button
        aria-describedby={id}
        aria-label={t(() => m.my_sessions_help())}
        size="icon-xs"
        type="button"
        variant="ghost"
        onBlur={() => setOpen(false)}
        onFocus={() => setOpen(true)}
      >
        <CircleHelp />
      </Button>
      <div
        class={
          open()
            ? "absolute top-full left-0 z-50 mt-1.5 flex w-80 flex-col gap-2 rounded-md bg-foreground px-3 py-2 text-xs text-background shadow-md"
            : "sr-only"
        }
        id={id}
        role="tooltip"
      >
        <p>{t(() => m.my_sessions_purge_note())}</p>
      </div>
    </div>
  );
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

  // O chip vive na barra da grade (slot `leading`, ao lado do chip
  // "Agente"); nos estados sem grade — antes da primeira escolha e
  // enquanto as sessões carregam ou falham — a mesma linha o mostra,
  // para trocar de projeto não depender de a consulta responder.
  // Escolha feita pelo chip: a próxima instância montada (a tela troca de
  // estado e remonta o chip) retoma o foco, até o usuário levá-lo embora.
  const [chipRefocus, setChipRefocus] = createSignal(false);
  const ProjectChip = () => (
    <ProjectFilter
      projects={projectsQ.data ?? []}
      refocus={chipRefocus}
      value={selectedKey()}
      onChange={(value) => {
        setChipRefocus(true);
        setSelectedKey(value || null);
        setOffset(0);
      }}
      onRefocusDone={() => setChipRefocus(false)}
    />
  );

  return (
    <Shell
      description={<span>{t(() => m.my_sessions_subtitle())}</span>}
      heading={<span>{t(() => m.my_sessions_title())}</span>}
      help={<MySessionsHelp />}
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
          <Show when={(projectsQ.data ?? []).length === 0}>
            <EmptyState
              title={t(() => m.state_empty_title())}
              body={t(() => m.my_sessions_no_projects())}
            />
          </Show>

          <Show when={!scope()}>
            <div class="flex flex-col gap-2">
              <Show when={(projectsQ.data ?? []).length > 0}>
                <div class="flex flex-wrap items-center gap-2 p-1">
                  <ProjectChip />
                </div>
              </Show>
              <p class="text-xs text-muted-foreground">{t(() => m.my_sessions_empty_project())}</p>
            </div>
          </Show>

          <Show when={scope() && sessionsQ.isPending}>
            <div class="flex flex-col gap-2">
              <div class="flex flex-wrap items-center gap-2 p-1">
                <ProjectChip />
              </div>
              <Skeleton class="h-8 w-full rounded-md" />
              <Skeleton class="h-8 w-full rounded-md" />
            </div>
          </Show>

          {/* O 404 de GET /projects já decidiu se a rota existe: qualquer
              erro de sessões daqui para baixo (404 de escopo incluso) é erro
              comum com a mensagem do engine, nunca "desligado". */}
          <Show when={scope() && sessionsQ.isError}>
            <div class="flex flex-col gap-2">
              <div class="flex flex-wrap items-center gap-2 p-1">
                <ProjectChip />
              </div>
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
            </div>
          </Show>

          <Show when={scope() && !sessionsQ.isPending && !sessionsQ.isError}>
            <div class="flex flex-col gap-2">
              <DataGrid
                empty={t(() => m.sessions_empty())}
                leading={<ProjectChip />}
                pager={false}
                tableClass="table-fixed min-w-[820px]"
                items={rows()}
                columns={[
                  {
                    id: "agent",
                    label: t(() => m.sessions_col_agent()),
                    class: "w-28 truncate",
                    filter: {
                      emptyLabel: t(() => m.my_sessions_no_agents()),
                      label: t(() => m.sessions_col_agent()),
                      value: (row) => row.agent_kind,
                    },
                    search: (row) => row.agent_kind,
                    sortValue: (row) => row.agent_kind,
                    cell: (row) => row.agent_kind,
                  },
                  {
                    id: "cwd",
                    label: t(() => m.my_sessions_col_cwd()),
                    class: "w-52 truncate text-xs",
                    search: (row) => row.cwd ?? "",
                    cell: (row) => row.cwd ?? "—",
                  },
                  {
                    id: "observations",
                    label: t(() => m.sessions_col_observations()),
                    class: "w-24 text-center tabular-nums",
                    sortValue: (row) => row.observation_count,
                    cell: (row) => row.observation_count,
                  },
                  {
                    id: "started",
                    label: t(() => m.sessions_col_started()),
                    class: "w-40 truncate tabular-nums",
                    sortValue: (row) => row.started_at,
                    cell: (row) => formatDateTime(fromRfc3339(row.started_at)),
                  },
                  {
                    id: "ended",
                    label: t(() => m.sessions_col_ended()),
                    class: "w-40 truncate tabular-nums",
                    sortValue: (row) => row.ended_at ?? "",
                    cell: (row) =>
                      row.ended_at
                        ? formatDateTime(fromRfc3339(row.ended_at))
                        : t(() => m.sessions_open()),
                  },
                  {
                    id: "actions",
                    label: t(() => m.table_actions()),
                    class: "w-[72px] text-right",
                    hideable: false,
                    cell: (row) => (
                      <div class="flex justify-end gap-1">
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
              {/* Único paginador desta tela: o do servidor (offset de 50).
                  O da grade fatiaria uma página já paginada e mostraria
                  "Página 1 de 1" — por isso `pager={false}` acima. */}
              <div class="flex w-full flex-wrap items-center justify-end gap-3 p-1">
                <div class="mr-auto self-start text-sm text-muted-foreground">
                  {t(() => m.sessions_page({ n: page() }))}
                </div>
                <Button
                  aria-label={t(() => m.sessions_prev())}
                  class="disabled:text-muted-foreground"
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
                  class="disabled:text-muted-foreground"
                  disabled={rows().length < PAGE_SIZE}
                  size="icon"
                  type="button"
                  variant="outline"
                  onClick={() => setOffset((v) => v + PAGE_SIZE)}
                >
                  <ChevronRight />
                </Button>
              </div>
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
                {sessionsTotalText(data().total)}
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
                  class="disabled:text-muted-foreground"
                  disabled={offset() === 0}
                  type="button"
                  variant="outline"
                  onClick={() => setOffset((v) => Math.max(0, v - PAGE_SIZE))}
                >
                  {t(() => m.sessions_prev())}
                </Button>
                <Button
                  class="disabled:text-muted-foreground"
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
