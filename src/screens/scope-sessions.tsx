import { useQuery } from "~/lib/query";
import { exclusive } from "~/lib/exclusive";
import { For, Show, createEffect, createSignal, onSettled } from "solid-js";

import { Button } from "~/components/ui/button";
import { OffsetPager } from "~/components/table-pager";
import { Checkbox } from "~/components/ui/checkbox";
import { ConfirmDialog, trapTabFocus } from "~/components/confirm-dialog";
import { Tooltip } from "~/components/tooltip";
import { DataGrid } from "~/components/data-grid";
import { X } from "~/components/icons";
import { Input } from "~/components/ui/input";
import { Select } from "~/components/select";
import { ScrollArea } from "~/components/scroll-area";
import { ScopeBreadcrumb, Shell } from "~/components/shell";
import { Skeleton } from "~/components/ui/skeleton";
import { EmptyState } from "~/components/ui-bits";
import { adminMoveSession, adminPendingWrites, adminPurgeSession } from "~/lib/admin-api";
import { isAdminTier, tier } from "~/lib/auth";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { engineErrorText } from "~/lib/engine-errors";
import { sessionsTotalText, t } from "~/lib/i18n";
import {
  OBSERVATION_KINDS,
  labelIdentityKey,
  listSessionObservations,
  listSessions,
  type ObservationOrder,
  type SessionSummary,
} from "~/lib/scope-api";
import * as m from "~/paraglide/messages";

// Sessões do escopo (C3). `/api/v1/.../sessions` filtra por dono; timestamps
// RFC3339. `actor_user` é chave de armazenamento, nunca nome. include_open
// default do engine é false — o toggle é o único caminho para ver abertas.

export function ScopeSessionsScreen(props: {
  onQueryChange?: (q: string) => void;
  project: string;
  query?: string;
  workspace: string;
}) {
  const scope = () => ({ workspace: props.workspace, project: props.project });
  const [includeOpen, setIncludeOpen] = createSignal(false);
  const [offset, setOffset] = createSignal(0);
  const [limit, setLimit] = createSignal(20);
  const [selected, setSelected] = createSignal<SessionSummary | null>(null);
  // Controle da linha que abriu o painel de observações: ao fechar (X, Esc,
  // overlay), o foco volta para ela (mesmo padrão do /my-sessions).
  let viewingOrigin: HTMLElement | null = null;

  const closeObservations = () => {
    setSelected(null);
    const origin = viewingOrigin;
    viewingOrigin = null;
    if (origin?.isConnected) origin.focus({ preventScroll: true });
  };

  const pending$ = useQuery(() => ({
    enabled: isAdminTier(tier()),
    queryFn: () => adminPendingWrites(scope(), { status: "pending", limit: 200 }),
    queryKey: ["admin", "pending-writes", props.workspace, props.project, "pending", 200],
  }));

  const list$ = useQuery(() => ({
    queryFn: () =>
      listSessions(props.workspace, props.project, {
        include_open: includeOpen(),
        limit: limit(),
        offset: offset(),
      }),
    queryKey: ["api", "sessions", props.workspace, props.project, includeOpen(), limit(), offset()],
  }));

  // Trocar "incluir abertas"/limite/página muda a chave da consulta. Em
  // solid-query v6-rc o `placeholderData` na forma de função
  // (`keepPreviousData`) computa do nada — o equivalente é segurar aqui o
  // último dado confirmado: a grade permanece montada com as linhas
  // anteriores enquanto a chave nova carrega, em vez de trocar pelo
  // esqueleto (o reset de ordenação, colunas e busca era o desmonte —
  // decisão 1 do brief A1).
  //
  // A-F2: a retenção vale só para a MESMA chave de escopo — o dado fica
  // guardado com a chave e só é usado quando a chave guardada é igual à
  // atual. Trocar de projeto na mesma instância não mostra mais as sessões
  // do projeto anterior enquanto a nova carga não chega (o painel de
  // observações oferece Purgar/Mover nessas linhas).
  const scopeKey = () => `${props.workspace}/${props.project}`;
  const [heldSessions, setHeldSessions] = createSignal<
    { key: string; rows: readonly SessionSummary[] } | undefined
  >(undefined);
  // F4 (rodada 2): a chave é lida no `compute` (escopo reativo rastreado);
  // o `apply` só grava — ler `scopeKey()` no apply disparava
  // `[STRICT_READ_UNTRACKED]` do Solid 2 dev a cada chegada de dado.
  createEffect(
    () => ({ key: scopeKey(), rows: list$.data?.sessions }),
    (held) => {
      if (held.rows !== undefined) setHeldSessions(held);
    },
  );
  const heldForScope = () => {
    const held = heldSessions();
    return held !== undefined && held.key === scopeKey() ? held.rows : undefined;
  };

  const rows = () => list$.data?.sessions ?? heldForScope() ?? [];
  const page = () => Math.floor(offset() / limit()) + 1;

  const RecordedSessions = () => (
    <>
      <Show when={list$.isPending && list$.data === undefined && heldForScope() === undefined}>
        <div class="flex flex-col gap-2">
          <Skeleton class="h-4 w-1/2 rounded-md" />
          <Skeleton class="h-24 w-full rounded-md" />
        </div>
      </Show>
      <Show when={list$.isError}>
        <QueryError error={list$.error} onRetry={() => void list$.refetch()} />
      </Show>
      {/* A retenção responde primeiro — a mesma correção do cartão de
          propostas em scope-pending (F6 rodada 3): ler `list$.data` (o nó do
          projection) numa condição de `Show` montada na troca de chave prendia
          o commit do painel keyed numa transição que nunca soltava no Solid 2. */}
      <Show when={(heldForScope() !== undefined || list$.data !== undefined) && !list$.isError}>
        <div class="flex flex-col gap-2">
          <DataGrid
            busy={list$.isPending}
            defaultQuery={props.query}
            empty={t(() => m.sessions_empty())}
            emptyFiltered={t(() => m.table_no_results())}
            filters={[
              {
                label: t(() => m.sessions_limit()),
                onChange: (value) => {
                  setLimit(Number(value));
                  setOffset(0);
                },
                options: [
                  { label: "20", value: "20" },
                  { label: "50", value: "50" },
                  { label: "100", value: "100" },
                ],
                value: String(limit()),
              },
            ]}
            items={rows()}
            onQueryChange={props.onQueryChange}
            leading={
              <label class="flex h-8 items-center gap-2 text-sm">
                <Checkbox
                  checked={includeOpen()}
                  onCheckedChange={(checked) => {
                    setIncludeOpen(checked === true);
                    setOffset(0);
                  }}
                />
                {t(() => m.sessions_include_open())}
              </label>
            }
            pager={false}
            persistKey={`scope-sessions:${props.workspace}/${props.project}`}
            tableClass="table-fixed"
            onRow={(row, element) => {
              viewingOrigin = element;
              setSelected(row);
            }}
            columns={[
              {
                id: "id",
                label: t(() => m.sessions_col_id()),
                class: "w-28 truncate text-xs",
                search: (row) => row.session_id,
                sortValue: (row) => row.session_id,
                cell: (row) => row.session_id.slice(0, 8),
              },
              {
                id: "agent",
                label: t(() => m.sessions_col_agent()),
                class: "w-32 truncate",
                filter: { label: t(() => m.sessions_col_agent()), value: (row) => row.agent_kind },
                // r3-F9: a busca alcança a coluna Agente (antes só o id casava).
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
                cell: (row) => (row.ended_at ? formatDateTime(fromRfc3339(row.ended_at)) : t(() => m.sessions_open())),
              },
              {
                id: "observations",
                label: t(() => m.sessions_col_observations()),
                class: "w-24 tabular-nums",
                sortValue: (row) => row.observation_count,
                cell: (row) => row.observation_count,
              },
              {
                id: "owner",
                label: t(() => m.sessions_col_owner()),
                class: "w-32 truncate text-xs",
                sortValue: (row) => row.actor_user ?? "",
                cell: (row) => labelIdentityKey(row.actor_user),
              },
            ]}
          />
          <OffsetPager
            canNext={rows().length >= limit()}
            canPrev={offset() > 0}
            nextLabel={t(() => m.sessions_next())}
            page={page()}
            prevLabel={t(() => m.sessions_prev())}
            onNext={() => setOffset((value) => value + limit())}
            onPrev={() => setOffset((value) => Math.max(0, value - limit()))}
          />
        </div>
      </Show>
    </>
  );

  return (
    <Shell
      description={<span>{t(() => m.sessions_scope_subtitle())}</span>}
      level="scope"
      scope={scope()}
      pendingCount={pending$.data?.length}
      heading={<ScopeBreadcrumb scope={scope()} screen={t(() => m.nav_sessions())} />}
      screen={t(() => m.nav_sessions())}
    >
      <RecordedSessions />

      {/* Regression do e2e-cli (rodada 2): `keyed` remonta o painel quando a
          sessão selecionada muda sem passar por `null` — o painel não herda
          ordenação/busca/paginação da sessão anterior (mesmo mecanismo do
          cartão de propostas em scope-pending). */}
      <Show when={selected()} keyed>
        {(session) => (
          <ObservationsDrawer
            workspace={props.workspace}
            project={props.project}
            session={session}
            onClose={closeObservations}
            onListRefetch={() => void list$.refetch()}
          />
        )}
      </Show>
    </Shell>
  );
}

// Relatório de `/admin/move-session` (dry-run e confirmado): o resumo legível
// sai de `from`/`to`/`summary`; o JSON cru fica no <details> "Detalhes
// técnicos" (r3-F8). Campos opcionais: o relatório é `unknown` na borda da API.
type MoveReportView = {
  cwd?: string;
  cwd_warning?: string;
  dry_run?: boolean;
  from?: { project?: string; workspace?: string };
  summary?: {
    handoffs?: number;
    observations?: number;
    page_versions_moved?: number;
  };
  to?: { project?: string; workspace?: string };
};

function SessionOps(props: {
  onPurged: () => void;
  onListRefetch: () => void;
  project: string;
  sessionId: string;
  workspace: string;
}) {
  const [purgeOpen, setPurgeOpen] = createSignal(false);
  const [moveOpen, setMoveOpen] = createSignal(false);
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [destWorkspace, setDestWorkspace] = createSignal("");
  const [destProject, setDestProject] = createSignal("");
  const [moveReport, setMoveReport] = createSignal<MoveReportView | null>(null);

  createEffect(
    () => props.workspace,
    (workspace) => {
      setDestWorkspace(workspace);
    },
  );

  const fail = (caught: unknown) => {
    // B-F6 (r6b-F5): a recusa do Mover/purge chega localizada
    // (`engineErrorText`), não em inglês cru do engine.
    setError(engineErrorText(caught));
  };

  // Travas compartilhadas (`exclusive`): o sinal `pending` só desabilita os
  // botões depois do flush; um segundo clique no confirm no mesmo tick
  // purgava/movia a sessão duas vezes.
  const purge = exclusive(async () => {
    setPending(true);
    setError(null);
    try {
      await adminPurgeSession(
        { project: props.project, workspace: props.workspace },
        props.sessionId,
      );
      props.onPurged();
      // A lista recarrega sem recarregar a página: a linha da sessão purgada
      // sai na hora (como o delete de my-sessions).
      props.onListRefetch();
      return true;
    } catch (caught) {
      fail(caught);
      return false;
    } finally {
      setPending(false);
    }
  });

  const move = exclusive(async (confirm: boolean) => {
    const project = destProject().trim();
    if (!project) return;
    setPending(true);
    setError(null);
    try {
      setMoveReport((await adminMoveSession({
        confirm,
        project,
        session_id: props.sessionId,
        workspace: destWorkspace().trim() || undefined,
      })) as MoveReportView);
      // Move confirmado muda o dono da sessão: a lista deste projeto recarrega
      // e a linha sai na hora (o dry-run não muda estado e não recarrega).
      if (confirm) props.onListRefetch();
      return true;
    } catch (caught) {
      fail(caught);
      return false;
    } finally {
      setPending(false);
    }
  });

  return (
    <section class="flex flex-col gap-2 rounded-lg border border-hairline p-3">
      <div class="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => setPurgeOpen(true)}>
          {t(() => m.sessions_purge())}
        </Button>
      </div>
      <p class="text-xs font-medium">{t(() => m.sessions_move())}</p>
      <Input
        placeholder={t(() => m.sessions_move_dest_workspace())}
        value={destWorkspace()}
        onInput={(event) => setDestWorkspace(event.currentTarget.value)}
      />
      <Input
        placeholder={t(() => m.sessions_move_dest_project())}
        value={destProject()}
        onInput={(event) => setDestProject(event.currentTarget.value)}
      />
      <div class="flex flex-wrap gap-2">
        <Button disabled={pending() || destProject().trim().length === 0} type="button" variant="outline" onClick={() => void move(false)}>
          {t(() => m.sessions_move_preview())}
        </Button>
        <Button disabled={pending() || destProject().trim().length === 0} type="button" onClick={() => setMoveOpen(true)}>
          {t(() => m.sessions_move_confirm())}
        </Button>
      </div>
      <Show when={purgeOpen()}>
        <ConfirmDialog
          body={t(() => m.sessions_purge_confirm())}
          confirmLabel={t(() => m.sessions_purge())}
          destructive
          error={error()}
          pending={pending()}
          title={t(() => m.sessions_purge())}
          onClose={() => setPurgeOpen(false)}
          onConfirm={() => void Promise.resolve(purge()).then((ok) => { if (ok) setPurgeOpen(false); })}
        />
      </Show>
      <Show when={moveOpen()}>
        <ConfirmDialog
          body={t(() =>
            m.sessions_move_confirm_body({
              dest: `${destWorkspace().trim() || props.workspace}/${destProject().trim()}`,
            }),
          )}
          confirmLabel={t(() => m.sessions_move_confirm())}
          error={error()}
          pending={pending()}
          title={t(() => m.sessions_move())}
          onClose={() => setMoveOpen(false)}
          onConfirm={() => void Promise.resolve(move(true)).then((ok) => { if (ok) setMoveOpen(false); })}
        />
      </Show>
      <Show when={error()}>
        {(message) => (
          <p class="text-sm text-destructive" role="alert">
            {message()}
          </p>
        )}
      </Show>
      <Show when={moveReport()}>
        {(report) => (
          <div class="flex flex-col gap-1.5 rounded-md border border-hairline p-3 text-sm">
            <p>
              {t(() =>
                m.sessions_move_preview_summary({
                  from: `${report().from?.workspace ?? props.workspace}/${report().from?.project ?? props.project}`,
                  handoffs: report().summary?.handoffs ?? 0,
                  observations: report().summary?.observations ?? 0,
                  pages: report().summary?.page_versions_moved ?? 0,
                  to: `${report().to?.workspace ?? (destWorkspace().trim() || props.workspace)}/${report().to?.project ?? destProject().trim()}`,
                }),
              )}
            </p>
            <details class="text-xs text-muted-foreground">
              <summary class="cursor-pointer">{t(() => m.sessions_move_details())}</summary>
              <ScrollArea class="mt-1.5 max-h-80">
                <pre class="whitespace-pre-wrap">{JSON.stringify(report(), null, 2)}</pre>
              </ScrollArea>
            </details>
          </div>
        )}
      </Show>
    </section>
  );
}

function ObservationsDrawer(props: {
  workspace: string;
  project: string;
  session: SessionSummary;
  onClose: () => void;
  onListRefetch: () => void;
}) {
  const [order, setOrder] = createSignal<ObservationOrder>("asc");
  const [kind, setKind] = createSignal("");
  const [q, setQ] = createSignal("");
  const [offset, setOffset] = createSignal(0);
  const limit = 50;
  let drawer: HTMLElement | undefined;

  // O painel é modal (role="dialog", aria-modal), como o de /my-sessions:
  // ao abrir, o foco vai para dentro (o botão de fechar — primeiro controle
  // do painel); Esc fecha e devolve o foco à linha que o abriu (r6b-F8).
  onSettled(() => {
    drawer?.querySelector<HTMLElement>("button")?.focus();
  });

  createEffect(
    () => [order(), kind(), q(), props.session.session_id],
    () => {
      setOffset(0);
    },
  );

  const obs$ = useQuery(() => ({
    queryFn: () =>
      listSessionObservations(props.workspace, props.project, props.session.session_id, {
        body_max_chars: 4000,
        kinds: kind() || undefined,
        limit,
        offset: offset(),
        order: order(),
        q: q() || undefined,
      }),
    queryKey: [
      "api",
      "observations",
      props.workspace,
      props.project,
      props.session.session_id,
      order(),
      kind(),
      q(),
      offset(),
    ],
  }));

  return (
    <>
      <div class="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm" onClick={props.onClose} />
      <aside
        aria-labelledby="scope-sessions-observations-title"
        aria-modal="true"
        class="fixed inset-y-0 right-0 z-50 flex w-[480px] max-w-full min-h-0 flex-col gap-4 border-l border-hairline bg-content-bg p-4 shadow-card"
        onKeyDown={(event) => {
          // A-F3: o evento que vem de fora do painel (o Esc do ConfirmDialog,
          // renderizado em Portal dentro de `SessionOps`) não fecha o painel —
          // cada dono do Esc cuida do seu; o diálogo também para a propagação.
          if (drawer !== undefined && !drawer.contains(event.target as Node)) return;
          if (event.key === "Escape") {
            // O painel é dono do Esc (mesmo padrão do ConfirmDialog):
            // `preventDefault` marca isso para quem ouve o Esc no documento.
            event.preventDefault();
            props.onClose();
            return;
          }
          // O trap é o mesmo do ConfirmDialog (um só mecanismo); o listener
          // vive no próprio painel e sai do DOM junto com ele.
          trapTabFocus(event, drawer);
        }}
        ref={drawer}
        role="dialog"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <h2 class="text-sm font-medium" id="scope-sessions-observations-title">
              {t(() => m.sessions_drawer_title())}
            </h2>
            <Tooltip class="block min-w-0" content={props.session.session_id}>
            <p class="truncate text-xs text-muted-foreground">
              {props.session.session_id}
            </p>
            </Tooltip>
          </div>
          <Button aria-label={t(() => m.sessions_close())} size="icon" type="button" variant="ghost" onClick={props.onClose}>
            <X size={16} />
          </Button>
        </div>

        <Show when={isAdminTier(tier())}>
          <SessionOps
            project={props.project}
            sessionId={props.session.session_id}
            workspace={props.workspace}
            onPurged={props.onClose}
            onListRefetch={props.onListRefetch}
          />
        </Show>

        <div class="flex flex-wrap items-end gap-2">
          <label class="flex flex-col gap-1.5 text-sm font-medium">
            {t(() => m.sessions_order())}
            <Select
              class="w-40"
              options={[
                { label: t(() => m.sessions_order_asc()), value: "asc" },
                { label: t(() => m.sessions_order_desc()), value: "desc" },
              ]}
              value={order()}
              onChange={(value) => setOrder(value as ObservationOrder)}
            />
          </label>
          <label class="flex flex-col gap-1.5 text-sm font-medium">
            {t(() => m.sessions_kind())}
            <Select
              class="w-44"
              options={[
                { label: t(() => m.sessions_kind_all()), value: "" },
                ...OBSERVATION_KINDS.map((value) => ({ label: value, value })),
              ]}
              value={kind()}
              onChange={setKind}
            />
          </label>
          <Input class="max-w-48"
            value={q()}
            placeholder={t(() => m.sessions_search())}
            onInput={(event) => setQ(event.currentTarget.value)}
          />
        </div>

        <Show when={obs$.isPending}>
          <Skeleton class="h-24 w-full rounded-md" />
        </Show>
        <Show when={obs$.isError}>
          <QueryError error={obs$.error} onRetry={() => void obs$.refetch()} />
        </Show>
        <Show when={obs$.data}>
          {(data) => (
            <>
              <p class="text-xs text-muted-foreground">
                {sessionsTotalText(data().total)}
              </p>
              <Show when={data().elided_other_scope > 0}>
                <p class="text-xs text-muted-foreground">
                  {t(() => (data().elided_other_scope === 1 ? m.sessions_elided_one({ n: data().elided_other_scope }) : m.sessions_elided({ n: data().elided_other_scope })))}
                </p>
              </Show>
              <Show
                when={data().observations.length > 0}
                fallback={
                  <EmptyState
                    title={t(() => m.state_empty_title())}
                    body={t(() => m.sessions_obs_empty())}
                  />
                }
              >
                <ScrollArea fill class="min-h-0 flex-1">
                <ul class="flex flex-col gap-3">
                  <For each={data().observations}>
                    {(item) => (
                      <li class="flex flex-col gap-1 rounded-md border border-hairline p-2">
                        <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span>{item.kind}</span>
                          <span class="tabular-nums">
                            {formatDateTime(fromRfc3339(item.created_at))}
                          </span>
                        </div>
                        <strong class="text-sm">{item.title}</strong>
                        {/* Sufixo `[body truncated; N chars omitted]` vem do engine
                            e precisa permanecer visível — não recortar de novo. */}
                        <pre class="whitespace-pre-wrap text-sm">{item.body}</pre>
                      </li>
                    )}
                  </For>
                </ul>
                </ScrollArea>
              </Show>
              <OffsetPager
                canNext={offset() + data().observations.length < data().total}
                canPrev={offset() > 0}
                nextLabel={t(() => m.sessions_next())}
                page={Math.floor(offset() / limit) + 1}
                prevLabel={t(() => m.sessions_prev())}
                onNext={() => setOffset((v) => v + limit)}
                onPrev={() => setOffset((v) => Math.max(0, v - limit))}
              />
            </>
          )}
        </Show>
      </aside>
    </>
  );
}

function QueryError(props: { error: Error | null; onRetry: () => void }) {
  // B-F6 (r6b-F5): a recusa do engine sai localizada (mesmo padrão do
  // QueryError de scope-handoffs/messages/pending).
  const message = () =>
    props.error ? engineErrorText(props.error) : t(() => m.state_error_title());
  return (
    <div class="flex flex-col items-start gap-2" role="alert">
      <p class="text-sm text-destructive">{message()}</p>
      <Button type="button" variant="outline" onClick={props.onRetry}>
        {t(() => m.state_retry())}
      </Button>
    </div>
  );
}
