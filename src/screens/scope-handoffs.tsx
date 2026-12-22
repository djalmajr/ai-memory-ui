import { useQuery } from "~/lib/query";
import { exclusive } from "~/lib/exclusive";
import { Show, createEffect, createSignal } from "solid-js";

import { Badge } from "~/components/ui/badge";
import { Tooltip } from "~/components/tooltip";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { DataGrid } from "~/components/data-grid";
import { ScopeBreadcrumb, Shell } from "~/components/shell";
import { StatCell, StatStrip } from "~/components/stat-strip";
import { Skeleton } from "~/components/ui/skeleton";
import { adminPendingWrites, adminExpireHandoffs } from "~/lib/admin-api";
import { engineErrorText } from "~/lib/engine-errors";
import { canAdminWrite, isAdminTier, tier } from "~/lib/auth";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import {
  HANDOFF_STATES,
  labelIdentityKey,
  listHandoffs,
  type ApiHandoffEntry,
  type HandoffState,
} from "~/lib/scope-api";
import * as m from "~/paraglide/messages";

// Handoffs do escopo (C4). `state` só aceita open|accepted|expired (outro →
// 400). `all_owners=true` exige Root; 403 `all_owners requires root
// authorization`. summary/open_questions/next_steps são omitidos (não null)
// quando redacted. owner/accepted_by são chaves de armazenamento.

export function ScopeHandoffsScreen(props: {
  onQueryChange?: (q: string) => void;
  project: string;
  query?: string;
  workspace: string;
}) {
  const scope = () => ({ workspace: props.workspace, project: props.project });
  const [state, setState] = createSignal<HandoffState | "">("");
  const [allOwners, setAllOwners] = createSignal(false);
  const [limit, setLimit] = createSignal(50);

  const pending$ = useQuery(() => ({
    enabled: isAdminTier(tier()),
    queryFn: () => adminPendingWrites(scope(), { status: "pending", limit: 200 }),
    queryKey: ["admin", "pending-writes", props.workspace, props.project, "pending", 200],
  }));

  const list$ = useQuery(() => ({
    queryFn: () =>
      listHandoffs(props.workspace, props.project, {
        all_owners: allOwners() || undefined,
        limit: limit(),
        state: state() || undefined,
      }),
    queryKey: ["api", "handoffs", props.workspace, props.project, state(), allOwners(), limit()],
  }));

  // Trocar um controle da barra (Estado, limite, todos os donos) muda a
  // chave da consulta. Em solid-query v6-rc o `placeholderData` na forma de
  // função (`keepPreviousData`) computa do nada — o equivalente é segurar
  // aqui o último dado confirmado: a grade permanece montada com as linhas
  // anteriores enquanto a chave nova carrega, em vez de trocar pelo
  // esqueleto (o reset de ordenação, colunas, busca e tamanho de página era
  // o desmonte — decisão 1 do brief A1).
  //
  // A-F2: a retenção vale só para a MESMA chave de escopo — o dado fica
  // guardado com a chave e só é usado quando a chave guardada é igual à
  // atual. Trocar de projeto na mesma instância não mostra mais as linhas do
  // projeto anterior enquanto a nova carga não chega (antes da correção a
  // tela oferecia Aprovar/Rejeitar/Expirar em handoffs de outro projeto).
  const scopeKey = () => `${props.workspace}/${props.project}`;
  const [heldRows, setHeldRows] = createSignal<
    { key: string; rows: readonly ApiHandoffEntry[] } | undefined
  >(undefined);
  // F4 (rodada 2): a chave é lida no `compute` (escopo reativo rastreado);
  // o `apply` só grava — ler `scopeKey()` no apply disparava
  // `[STRICT_READ_UNTRACKED]` do Solid 2 dev a cada chegada de dado.
  createEffect(
    () => ({ key: scopeKey(), rows: list$.data?.handoffs }),
    (held) => {
      if (held.rows !== undefined) setHeldRows(held);
    },
  );
  const heldForScope = () => {
    const held = heldRows();
    return held !== undefined && held.key === scopeKey() ? held.rows : undefined;
  };

  // O botão de expirar só habilita com handoff aberto do PRÓPRIO usuário: o
  // engine (`/admin/handoffs/expire`) só expira handoffs do chamador, e a
  // lista sem `all_owners` é justamente o recorte por dono do chamador —
  // esse dono é o que o engine considera. Com "todos os donos" ligado e só
  // handoffs de outros, o botão fica desabilitado e um texto curto diz por quê.
  const open$ = useQuery(() => ({
    queryFn: () =>
      listHandoffs(props.workspace, props.project, {
        limit: 1,
        state: "open",
      }),
    queryKey: ["api", "handoffs", props.workspace, props.project, "open-own"],
  }));
  const hasOpen = () => (open$.data?.handoffs.length ?? 0) > 0;

  const rows = () => list$.data?.handoffs ?? heldForScope() ?? [];
  const [expireOpen, setExpireOpen] = createSignal(false);
  const [expirePending, setExpirePending] = createSignal(false);
  const [expireError, setExpireError] = createSignal<string | null>(null);
  const [expiredCount, setExpiredCount] = createSignal<number | null>(null);

  // Trava compartilhada (`exclusive`): o sinal `expirePending` só desabilita
  // o botão depois do flush; um segundo clique no confirm no mesmo tick
  // expirava os handoffs duas vezes.
  const expire = exclusive(async () => {
    setExpirePending(true);
    setExpireError(null);
    try {
      const result = await adminExpireHandoffs(scope());
      setExpiredCount(result.expired);
      await Promise.all([list$.refetch(), open$.refetch()]);
      return true;
    } catch (error) {
      setExpireError(engineErrorText(error));
      return false;
    } finally {
      setExpirePending(false);
    }
  });

  return (
    <Shell
      description={<span>{t(() => m.handoffs_subtitle())}</span>}
      level="scope"
      scope={scope()}
      pendingCount={pending$.data?.length}
      heading={<ScopeBreadcrumb scope={scope()} screen={t(() => m.nav_handoffs())} />}
      screen={t(() => m.nav_handoffs())}
    >
      <Show when={canAdminWrite(tier())}>
        <section class="flex flex-col gap-4 rounded-lg border border-hairline p-4">
          <div class="flex items-start justify-between gap-4">
            <div class="min-w-0 flex-1">
              <h2 class="text-sm font-medium">{t(() => m.handoffs_expire())}</h2>
              <p class="text-xs text-muted-foreground">{t(() => m.handoffs_expire_desc())}</p>
            </div>
            <Button
              class="shrink-0"
              disabled={!hasOpen()}
              type="button"
              variant="outline"
              onClick={() => setExpireOpen(true)}
            >
              {t(() => m.ops_execute())}
            </Button>
          </div>
          <Show when={allOwners() && !hasOpen() && rows().some((row) => row.state === "open")}>
            <p class="text-xs text-muted-foreground">
              {t(() => m.handoffs_expire_owner_hint())}
            </p>
          </Show>
            <Show when={expireOpen()}>
              <ConfirmDialog
                body={t(() => m.handoffs_expire_desc())}
                confirmLabel={t(() => m.handoffs_expire_confirm())}
                destructive
                error={expireError()}
                pending={expirePending()}
                title={t(() => m.handoffs_expire())}
                onClose={() => setExpireOpen(false)}
                onConfirm={() => void Promise.resolve(expire()).then((ok) => { if (ok) setExpireOpen(false); })}
              />
            </Show>
            <Show when={expiredCount() !== null}>
              <StatStrip>
                <StatCell label={t(() => m.handoffs_expire())} value={expiredCount() ?? 0} />
              </StatStrip>
            </Show>
          <Show when={expireError()}>
            {(message) => (
              <p class="text-sm text-destructive" role="alert">
                {message()}
              </p>
            )}
          </Show>
        </section>
      </Show>

      <Show when={list$.isPending && list$.data === undefined && heldForScope() === undefined}>
        <div class="flex flex-col gap-2">
          <Skeleton class="h-4 w-1/2 rounded-md" />
          <Skeleton class="h-24 w-full rounded-md" />
        </div>
      </Show>
      <Show when={list$.isError}>
        <QueryError error={list$.error} onRetry={() => void list$.refetch()} />
      </Show>
      {/* A retenção responde primeiro — a mesma ordem do cartão de
          propostas em scope-pending (F6 rodada 3), onde ler o projection antes
          prendia o commit do filho keyed numa transição do Solid 2. Aqui é
          preventiva: nenhum gatilho tentado reproduziu com a ordem antiga
          (#35). O OR curto-circuita; o valor é o mesmo. */}
      <Show when={(heldForScope() !== undefined || list$.data !== undefined) && !list$.isError}>
        <DataGrid
          busy={list$.isPending}
          defaultQuery={props.query}
          empty={t(() => m.handoffs_empty())}
          emptyFiltered={t(() => m.table_no_results())}
          filters={[
            {
              label: t(() => m.handoffs_col_state()),
              onChange: (value) => setState(value as HandoffState | ""),
              options: [
                { label: t(() => m.handoffs_state_all()), value: "" },
                ...HANDOFF_STATES.map((value) => ({ label: handoffStateLabel(value), value })),
              ],
              value: state(),
            },
            {
              label: t(() => m.handoffs_limit()),
              onChange: (value) => setLimit(Number(value)),
              options: [
                { label: "50", value: "50" },
                { label: "100", value: "100" },
                { label: "200", value: "200" },
              ],
              value: String(limit()),
            },
          ]}
          items={rows()}
          onQueryChange={props.onQueryChange}
          persistKey={`scope-handoffs:${props.workspace}/${props.project}`}
          leading={
            // all_owners=true exige Root; 403 `all_owners requires root authorization`.
            // Sem offset neste endpoint.
            isAdminTier(tier()) ? (
              <label class="flex h-8 items-center gap-2 text-sm">
                <Checkbox checked={allOwners()} onCheckedChange={(checked) => setAllOwners(checked === true)} />
                {t(() => m.handoffs_all_owners())}
              </label>
            ) : undefined
          }
          tableClass="table-fixed"
          columns={[
            {
              id: "state",
              label: t(() => m.handoffs_col_state()),
              class: "w-28",
              // Sem faceta derivada: o controle único "Estado" da barra já
              // filtra (rótulos traduzidos); a faceta derivada listava os
              // valores crus open/expired e duplicava o controle (r1-F13,
              // r6b-F9, J11-F10).
              sortValue: (row) => row.state,
              cell: (row) => <HandoffStateBadge state={row.state} />,
            },
            {
              id: "agent",
              label: t(() => m.handoffs_col_agent()),
              class: "w-36",
              search: (row) => `${row.agent} ${row.summary ?? ""}`,
              sortValue: (row) => row.agent,
              cell: (row) => (
                <>
                  <div>{row.agent}</div>
                  <Tooltip class="block min-w-0" content={row.owner || undefined}>
                    <div class="truncate text-xs text-muted-foreground">{labelIdentityKey(row.owner)}</div>
                  </Tooltip>
                </>
              ),
            },
            {
              id: "created",
              label: t(() => m.handoffs_col_created()),
              class: "w-40 tabular-nums",
              sortValue: (row) => row.at,
              cell: (row) => formatDateTime(fromRfc3339(row.at)),
            },
            {
              id: "summary",
              label: t(() => m.handoffs_col_summary()),
              sortValue: (row) => row.summary ?? "",
              cell: (row) => (
                <Show when={!row.redacted} fallback={<span class="text-xs text-muted-foreground">{t(() => m.handoffs_redacted())}</span>}>
                  <span class="line-clamp-2">{row.summary ?? "—"}</span>
                </Show>
              ),
            },
            {
              id: "accepted",
              label: t(() => m.handoffs_col_accepted()),
              class: "w-48 text-xs",
              cell: (row) => (
                <>
                  <Tooltip class="block min-w-0" content={row.accepted_by || undefined}>
                    <div>{labelIdentityKey(row.accepted_by)}</div>
                  </Tooltip>
                  <div class="tabular-nums text-muted-foreground">
                    {row.accepted_at ? formatDateTime(fromRfc3339(row.accepted_at)) : "—"}
                  </div>
                </>
              ),
            },
          ]}
        />
      </Show>
    </Shell>
  );
}

function handoffStateLabel(state: HandoffState): string {
  switch (state) {
    case "open":
      return t(() => m.handoffs_state_open());
    case "accepted":
      return t(() => m.handoffs_state_accepted());
    case "expired":
      return t(() => m.handoffs_state_expired());
  }
}

function HandoffStateBadge(props: { state: string }) {
  const variant = () => {
    if (props.state === "accepted") return "success" as const;
    if (props.state === "expired") return "warning" as const;
    return "default" as const;
  };
  const label = () => {
    if (props.state === "open" || props.state === "accepted" || props.state === "expired") {
      return handoffStateLabel(props.state);
    }
    return props.state;
  };
  return (
    <Badge variant={variant()} class="capitalize">
      {label()}
    </Badge>
  );
}

function QueryError(props: { error: Error | null; onRetry: () => void }) {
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
