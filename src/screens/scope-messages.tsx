import { useQuery } from "~/lib/query";
import { exclusive } from "~/lib/exclusive";
import { Show, createEffect, createSignal } from "solid-js";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { DataGrid, type GridOption } from "~/components/data-grid";
import { Mail, X } from "~/components/icons";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { ScrollArea } from "~/components/scroll-area";
import { ScopeBreadcrumb, Shell } from "~/components/shell";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/tabs";
import { Tooltip } from "~/components/tooltip";
import { Skeleton } from "~/components/ui/skeleton";
import {
  adminCancelMessage,
  adminMessages,
  adminPendingWrites,
  adminPopMessage,
  adminSendMessage,
  type AgentMessageView,
} from "~/lib/admin-api";
import { engineErrorText } from "~/lib/engine-errors";
import { canAdminWrite, isAdminTier, tier } from "~/lib/auth";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

function messageStateLabel(state: string): string {
  switch (state) {
    case "pending":
      return t(() => m.messages_state_pending());
    case "claimed":
      return t(() => m.messages_state_claimed());
    case "cancelled":
      return t(() => m.messages_state_cancelled());
    default:
      return state;
  }
}

// Inbox do escopo. GET /admin/messages?box=inbox|outbox só devolve pending.
// Pop consome um item da inbox. Cancel retrai a outbox. O corpo é entrada
// de outro projeto: a tela mostra o aviso, não executa o texto.

export function ScopeMessagesScreen(props: {
  onQueryChange?: (q: string) => void;
  onTabChange?: (tab: "inbox" | "outbox") => void;
  project: string;
  query?: string;
  tab?: "inbox" | "outbox";
  workspace: string;
}) {
  const scope = () => ({ project: props.project, workspace: props.workspace });
  // A aba vive na URL (`?tab=`, r2-F5); a URL é a fonte quando chega de fora
  // (voltar/avançar), o clique na aba espelha para ela.
  const [box, setBox] = createSignal<"inbox" | "outbox">(props.tab === "outbox" ? "outbox" : "inbox");
  createEffect(
    () => props.tab,
    (tab) => {
      setBox(tab === "outbox" ? "outbox" : "inbox");
    },
  );
  const changeBox = (next: "inbox" | "outbox") => {
    setBox(next);
    props.onTabChange?.(next);
  };
  const [toWorkspace, setToWorkspace] = createSignal("");
  const [toProject, setToProject] = createSignal("");
  const [subject, setSubject] = createSignal("");
  const [body, setBody] = createSignal("");
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);
  const [popped, setPopped] = createSignal<AgentMessageView | null>(null);
  const [cancelled, setCancelled] = createSignal<number | null>(null);

  const pending$ = useQuery(() => ({
    enabled: isAdminTier(tier()),
    queryFn: () => adminPendingWrites(scope(), { limit: 200, status: "pending" }),
    queryKey: ["admin", "pending-writes", props.workspace, props.project, "pending", 200],
  }));

  const list$ = useQuery(() => ({
    queryFn: () => adminMessages(scope(), box()),
    queryKey: ["admin", "messages", props.workspace, props.project, box()],
  }));

  // Trocar a aba (Caixa de entrada/Enviadas) muda a chave da consulta. Em
  // solid-query v6-rc o `placeholderData` na forma de função
  // (`keepPreviousData`) computa do nada — o equivalente é segurar aqui o
  // último dado confirmado: a grade permanece montada com as linhas
  // anteriores enquanto a chave nova carrega, em vez de trocar pelo
  // esqueleto (a busca/ordenação/colunas não zeram na troca — decisão 1 do
  // brief A1).
  //
  // A-F2: a retenção vale só para a MESMA chave — escopo E aba. A troca de
  // aba não mostra mais as linhas da caixa anterior (com os botões da aba
  // nova) até o dado da aba nova chegar; a troca de projeto também não.
  const heldKey = () => `${props.workspace}/${props.project}/${box()}`;
  const [heldMessages, setHeldMessages] = createSignal<
    { key: string; rows: readonly AgentMessageView[] } | undefined
  >(undefined);
  // F4 (rodada 2): a chave é lida no `compute` (escopo e aba reativos
  // rastreados); o `apply` só grava — ler `heldKey()` no apply disparava
  // `[STRICT_READ_UNTRACKED]` do Solid 2 dev a cada chegada de dado.
  createEffect(
    () => ({ key: heldKey(), rows: list$.data }),
    (held) => {
      if (held.rows !== undefined) setHeldMessages(held);
    },
  );
  const heldForScope = () => {
    const held = heldMessages();
    return held !== undefined && held.key === heldKey() ? held.rows : undefined;
  };

  const fail = (caught: unknown) => {
    setError(engineErrorText(caught));
  };

  const rows = (): readonly AgentMessageView[] => list$.data ?? heldForScope() ?? [];

  // O facet da coluna Assunto filtra pelo estado (r2-F3): ganha o rótulo do
  // que filtra de fato ("Estado") e opções traduzidas dos estados presentes.
  const stateOptions = (): GridOption[] =>
    Array.from(new Set(rows().map((message) => message.state))).map((state) => ({
      label: messageStateLabel(state),
      value: state,
    }));

  // Travas compartilhadas (`exclusive`): o sinal `pending` só desabilita os
  // botões depois do flush; um segundo clique no mesmo tick enviava/
  // consumia/cancelava a mensagem duas vezes.
  const send = exclusive(async () => {
    const text = body().trim();
    const destWorkspace = toWorkspace().trim();
    const destProject = toProject().trim();
    if (!text || !destWorkspace || !destProject) return;
    setPending(true);
    setError(null);
    try {
      await adminSendMessage({
        body: text,
        from_project: props.project,
        from_workspace: props.workspace,
        subject: subject().trim() || undefined,
        to_project: destProject,
        to_workspace: destWorkspace,
      });
      setBody("");
      setSubject("");
      await list$.refetch();
    } catch (caught) {
      fail(caught);
    } finally {
      setPending(false);
    }
  });

  const pop = exclusive(async (id?: string) => {
    setPending(true);
    setError(null);
    try {
      const result = await adminPopMessage(scope(), id);
      setPopped(result.message);
      setNotice(result.security_notice ?? t(() => m.messages_untrusted()));
      await list$.refetch();
    } catch (caught) {
      fail(caught);
    } finally {
      setPending(false);
    }
  });

  const cancel = exclusive(async (id?: string) => {
    setPending(true);
    setError(null);
    try {
      const result = await adminCancelMessage(scope(), id);
      setCancelled(result.cancelled);
      await list$.refetch();
    } catch (caught) {
      fail(caught);
    } finally {
      setPending(false);
    }
  });

  return (
    <Shell
      description={<span>{t(() => m.messages_subtitle())}</span>}
      heading={<ScopeBreadcrumb scope={scope()} screen={t(() => m.nav_messages())} />}
      screen={t(() => m.nav_messages())}
      level="scope"
      pendingCount={pending$.data?.length}
      scope={scope()}
    >
      <Tabs defaultValue="inbox" value={box()} onChange={(value) => changeBox(value === "outbox" ? "outbox" : "inbox")}>
        <TabsList>
          <TabsTrigger value="inbox">{t(() => m.messages_inbox())}</TabsTrigger>
          <TabsTrigger value="outbox">{t(() => m.messages_outbox())}</TabsTrigger>
        </TabsList>
        <TabsContent value="inbox" />
        <TabsContent value="outbox">
      <Show when={canAdminWrite(tier())}>
        <section class="flex flex-col gap-2 rounded-lg border border-hairline p-4">
          <div class="flex flex-wrap gap-2">
            <Input
              placeholder={t(() => m.messages_to_workspace())}
              value={toWorkspace()}
              onInput={(event) => setToWorkspace(event.currentTarget.value)}
            />
            <Input
              placeholder={t(() => m.messages_to_project())}
              value={toProject()}
              onInput={(event) => setToProject(event.currentTarget.value)}
            />
            <Input
              placeholder={t(() => m.messages_subject())}
              value={subject()}
              onInput={(event) => setSubject(event.currentTarget.value)}
            />
          </div>
          <Textarea
            class="min-h-24 rounded-lg border border-input bg-transparent p-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            placeholder={t(() => m.messages_body())}
            value={body()}
            onInput={(event) => setBody(event.currentTarget.value)}
          />
          <Button disabled={pending()} type="button" onClick={() => void send()}>
            {t(() => m.messages_send())}
          </Button>
        </section>
      </Show>
        </TabsContent>
      </Tabs>

      <Show when={notice()}>
        {(text) => <p class="text-sm text-muted-foreground">{text()}</p>}
      </Show>
      <Show when={popped()}>
        {(message) => (
          <ScrollArea class="rounded-lg border border-hairline">
            <pre class="whitespace-pre-wrap p-4 text-sm">{message().body}</pre>
          </ScrollArea>
        )}
      </Show>
      <Show when={cancelled() !== null}>
        <p class="text-sm text-muted-foreground">{t(() => ((cancelled() ?? 0) === 1 ? m.messages_cancelled_one({ n: cancelled() ?? 0 }) : m.messages_cancelled_n({ n: cancelled() ?? 0 })))}</p>
      </Show>
      <Show when={error()}>
        {(message) => (
          <p class="text-sm text-destructive" role="alert">
            {message()}
          </p>
        )}
      </Show>

      <Show when={list$.isPending && list$.data === undefined && heldForScope() === undefined}>
        <Skeleton class="h-24 w-full rounded-md" />
      </Show>
      <Show when={list$.isError}>
        <p class="text-sm text-destructive">{engineErrorText(list$.error)}</p>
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
          empty={box() === "outbox" ? t(() => m.messages_outbox_empty()) : t(() => m.messages_empty())}
          emptyFiltered={t(() => m.table_no_results())}
          items={rows()}
          onQueryChange={props.onQueryChange}
          persistKey={`scope-messages:${props.workspace}/${props.project}`}
          columns={[
            {
              id: "subject",
              label: t(() => m.messages_subject()),
              search: (row) => `${row.subject ?? ""} ${row.body} ${row.from_agent}`,
              sortValue: (row) => row.subject ?? "",
              filter: { label: t(() => m.messages_col_state()), options: stateOptions(), value: (row) => row.state },
              cell: (row) => (
                <>
                  <div class="font-medium">{row.subject ?? "—"}</div>
                  <div class="text-xs text-muted-foreground">
                    {row.from_agent}
                    {row.created_at ? ` · ${formatDateTime(fromRfc3339(row.created_at))}` : ""}
                  </div>
                  <Badge variant="secondary">{row.state}</Badge>
                </>
              ),
            },
            {
              id: "body",
              label: t(() => m.messages_body()),
              class: "max-w-md truncate text-sm",
              cell: (row) => row.body,
            },
            {
              id: "actions",
              label: t(() => m.table_actions()),
              // Nome acessível só para leitores de tela (r1-F5); a coluna não
              // entra no seletor (hideable: false).
              headerHidden: true,
              class: "w-16",
              hideable: false,
              cell: (row) => (
                <div class="flex justify-end gap-1">
                  <Show when={canAdminWrite(tier()) && box() === "inbox"}>
                    <Tooltip content={t(() => m.messages_pop())}>
                      <Button
                        aria-label={t(() => m.messages_pop())}
                        disabled={pending()}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                        onClick={() => void pop(row.id)}
                      >
                        <Mail size={16} />
                      </Button>
                    </Tooltip>
                  </Show>
                  <Show when={canAdminWrite(tier()) && box() === "outbox"}>
                    <Tooltip content={t(() => m.messages_cancel())}>
                      <Button
                        aria-label={t(() => m.messages_cancel())}
                        disabled={pending()}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                        onClick={() => void cancel(row.id)}
                      >
                        <X size={16} />
                      </Button>
                    </Tooltip>
                  </Show>
                </div>
              ),
            },
          ]}
        />
      </Show>
    </Shell>
  );
}
