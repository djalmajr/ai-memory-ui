import { useQuery } from "~/lib/query";
import { exclusive, exclusiveBy } from "~/lib/exclusive";
import { Show, Switch, Match, createEffect, createMemo, createSignal, onSettled } from "solid-js";
import type { JSX } from "@solidjs/web";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { ConfirmNameDialog } from "~/components/confirm-name-dialog";
import { CopyButton } from "~/components/copy-button";
import { Tooltip } from "~/components/tooltip";
import { Ban, Check, CircleHelp, Clock, Ellipsis, KeyRound, Pencil, RefreshCw, Trash2 } from "~/components/icons";
import { Input } from "~/components/ui/input";
import { Content as PopoverContent, Portal as PopoverPortal, Root as PopoverRoot, Trigger as PopoverTrigger } from "~/components/popover";
import { DataGrid } from "~/components/data-grid";
import { Select } from "~/components/select";
import { Shell } from "~/components/shell";
import { Skeleton } from "~/components/ui/skeleton";
import { EmptyState } from "~/components/ui-bits";
import {
  adminCreateUser,
  adminDeleteUser,
  adminDisableUser,
  adminEnableUser,
  adminExpireUser,
  adminResetUserPassword,
  adminReviveUser,
  adminUpdateUser,
  adminUsers,
} from "~/lib/admin-api";
import type { AdminDeleteUserResult, AdminUser, UserWithPassword } from "~/lib/admin-types";
import { ApiError } from "~/lib/api";
import { canManageUsers, tier } from "~/lib/auth";
import { formatDateTime, formatRelative, fromMicros } from "~/lib/datetime";
import { engineErrorText } from "~/lib/engine-errors";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

type Dialog =
  | { kind: "create" }
  | { kind: "edit"; user: AdminUser }
  | { kind: "reset-password"; user: AdminUser }
  | { kind: "disable"; user: AdminUser }
  | { kind: "delete"; user: AdminUser }
  | { kind: "expire"; user: AdminUser }
  | { kind: "secret"; username: string; password: string };

export function UsersScreen(props: {
  onQueryChange?: (q: string) => void;
  query?: string;
}) {
  const allowed = () => canManageUsers(tier());

  return (
    <Shell
      description={<span>{t(() => m.users_subtitle())}</span>}
      heading={<span>{t(() => m.nav_users())}</span>}
      screen={t(() => m.nav_users())}
      help={<UsersHelp />}
      level="server"
    >
      <Show when={allowed()} fallback={<Forbidden />}>
        <UsersBody {...props} />
      </Show>
    </Shell>
  );
}

function Forbidden() {
  return (
    <div class="flex flex-col gap-4">
      <EmptyState title={t(() => m.users_forbidden_title())} body={t(() => m.users_forbidden_body())} />
    </div>
  );
}

function isLastActiveRoot(user: AdminUser, users: AdminUser[]): boolean {
  if (user.role !== "root" || user.disabled_at !== null || !user.has_password) {
    return false;
  }
  const activeRoots = users.filter(
    (u) => u.role === "root" && u.disabled_at === null && u.has_password,
  );
  return activeRoots.length <= 1;
}

/** 404 de usuário inexistente é um erro normal; 404/405 de rota é engine antigo. */
function isMissingDeleteRoute(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.status === 405) return true;
  if (error.status !== 404) return false;
  const message = error.message.trim();
  if (/user.*(?:not found|does not exist)|no such user/i.test(message)) return false;
  return message.length === 0 || /not found|no route|route.*missing/i.test(message);
}

function UserRowActions(props: {
  busy: boolean;
  disabled: boolean;
  lastRoot: boolean;
  onDisable: () => void;
  onDelete: (trigger: HTMLButtonElement) => void;
  onEdit: () => void;
  onEnable: () => void;
  onExpire: () => void;
  onReset: () => void;
  onRevive: () => void;
}) {
  const [open, setOpen] = createSignal(false);
  let menuTrigger: HTMLButtonElement | undefined;
  const close = (action: () => void) => {
    setOpen(false);
    action();
  };
  const itemClass =
    "flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-sm outline-none hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4";

  return (
    <div class="flex justify-end gap-1">
      <Tooltip content={t(() => m.users_action_edit())}>
        <Button
          aria-label={t(() => m.users_action_edit())}
          disabled={props.busy}
          size="icon-sm"
          type="button"
          variant="ghost"
          onClick={() => props.onEdit()}
        >
          <Pencil />
        </Button>
      </Tooltip>
      <PopoverRoot gutter={4} open={open()} placement="bottom-end" onOpenChange={setOpen}>
        <Tooltip content={t(() => m.users_actions())}>
          <PopoverTrigger
            aria-label={t(() => m.users_actions())}
            class="inline-flex size-7 items-center justify-center rounded-lg outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4"
            disabled={props.busy}
            onClick={(event) => {
              menuTrigger = event.currentTarget;
            }}
          >
            <Ellipsis />
          </PopoverTrigger>
        </Tooltip>
        <PopoverPortal>
          <PopoverContent class="w-48 gap-0.5 p-1" role="menu">
            <button class={itemClass} type="button" onClick={() => close(props.onReset)}>
              <KeyRound />
              {t(() => m.users_action_reset_password())}
            </button>
            <button class={itemClass} type="button" onClick={() => close(props.onExpire)}>
              <Clock />
              {t(() => m.users_action_expire())}
            </button>
            <button class={itemClass} type="button" onClick={() => close(props.onRevive)}>
              <RefreshCw />
              {t(() => m.users_action_revive())}
            </button>
            <Show
              when={!props.disabled}
              fallback={
                <button class={itemClass} type="button" onClick={() => close(props.onEnable)}>
                  <Check />
                  {t(() => m.users_action_enable())}
                </button>
              }
            >
              <Tooltip class="flex w-full" content={props.lastRoot ? t(() => m.users_last_root_protected()) : undefined}>
              <button
                class={cn(itemClass, "text-destructive hover:bg-destructive/10")}
                disabled={props.lastRoot}
                type="button"
                onClick={() => close(props.onDisable)}
              >
                <Ban />
                {t(() => m.users_action_disable())}
              </button>
              </Tooltip>
            </Show>
            <Show when={props.disabled && canManageUsers(tier())}>
              <button
                class={cn(itemClass, "text-destructive hover:bg-destructive/10")}
                type="button"
                onClick={() => close(() => props.onDelete(menuTrigger!))}
              >
                <Trash2 />
                {t(() => m.users_delete_action())}
              </button>
            </Show>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
    </div>
  );
}

export function UsersBody(props: {
  onQueryChange?: (q: string) => void;
  query?: string;
}) {
  const q = useQuery(() => ({
    queryKey: ["admin", "users"],
    queryFn: adminUsers,
  }));

  const [dialog, setDialog] = createSignal<Dialog | null>(null);
  // Usuários com escrita em voo. Um conjunto, não um nome só: com a trava por
  // chave, duas linhas podem estar em voo ao mesmo tempo, e o `finally` de
  // uma não pode liberar o indicador da outra (revisão rodada 2, F2).
  const [busySet, setBusySet] = createSignal<ReadonlySet<string>>(new Set());
  const isBusy = (username: string) => busySet().has(username);
  const markBusy = (username: string) => setBusySet((prev) => new Set(prev).add(username));
  const clearBusy = (username: string) =>
    setBusySet((prev) => {
      const next = new Set(prev);
      next.delete(username);
      return next;
    });
  const [rowError, setRowError] = createSignal<string | null>(null);
  const [deleteNotice, setDeleteNotice] = createSignal<
    (AdminDeleteUserResult & { username: string }) | null
  >(null);
  let deleteTrigger: HTMLButtonElement | null = null;
  let deleteNoticeRef: HTMLDivElement | undefined;

  createEffect(
    () => deleteNotice(),
    (notice) => {
      if (notice) queueMicrotask(() => deleteNoticeRef?.focus());
    },
  );

  const rows = () => q.data ?? [];

  const close = () => setDialog(null);

  // Travas compartilhadas (`exclusive`/`exclusiveBy`) das ações de escrita: o
  // sinal `busy` só desabilita os botões depois do flush, e a guarda
  // `props.pending` do `ConfirmNameDialog` lê o sinal escalonado — um
  // segundo clique no mesmo tick repetia a escrita (criar/editar usuário,
  // habilitar, restaurar, resetar senha, expirar, desabilitar). Os adapters
  // nos `onConfirm` dos diálogos mantêm o tipo `() => Promise<void>`.
  // `enable`/`runRevive` são ações de linha da grade (o botão só desabilita
  // na própria linha): a trava é por usuário (`exclusiveBy`), para que uma
  // linha em voo não descarte a ação de outra linha (revisão F1). Os demais
  // passam por diálogo modal — um alvo por vez, trava única basta.
  const enable = exclusiveBy(
    async (user: AdminUser) => {
      markBusy(user.username);
      setRowError(null);
      try {
        await adminEnableUser(user.username);
        await q.refetch();
      } catch (error) {
        // B-F6: a recusa do engine sai localizada (engineErrorText).
        setRowError(engineErrorText(error));
      } finally {
        clearBusy(user.username);
      }
    },
    (user) => user.username,
  );

  const runRevive = exclusiveBy(
    async (username: string) => {
      markBusy(username);
      try {
        await adminReviveUser(username);
        await q.refetch();
      } finally {
        clearBusy(username);
      }
    },
    (username) => username,
  );

  const runResetPassword = exclusive(async (username: string) => {
    markBusy(username);
    try {
      const result = await adminResetUserPassword(username);
      await q.refetch();
      const pw = result.temporary_password || result.password || "";
      if (pw) {
        setDialog({ kind: "secret", username, password: pw });
      } else {
        close();
      }
    } finally {
      clearBusy(username);
    }
  });

  const runExpireUser = exclusive(async (username: string) => {
    markBusy(username);
    try {
      await adminExpireUser(username);
      await q.refetch();
      close();
    } finally {
      clearBusy(username);
    }
  });

  const runDisableUser = exclusive(async (username: string) => {
    markBusy(username);
    try {
      await adminDisableUser(username);
      await q.refetch();
      close();
    } finally {
      clearBusy(username);
    }
  });

  const runDeleteUser = exclusive(async (username: string) => {
    markBusy(username);
    setDeleteNotice(null);
    try {
      let result: AdminDeleteUserResult;
      try {
        result = await adminDeleteUser(username);
      } catch (error) {
        if (isMissingDeleteRoute(error)) {
          throw new Error(t(() => m.users_delete_unsupported()));
        }
        throw error;
      }
      await q.refetch();
      close();
      setDeleteNotice({ username, ...result });
    } finally {
      clearBusy(username);
    }
  });

  return (
    <div class="flex flex-col gap-4">
      <Show when={rowError()}>
        {(message) => (
          <p class="text-xs text-destructive" role="alert">
            {message()}
          </p>
        )}
      </Show>

      <Show when={deleteNotice()}>
        {(notice) => (
          <div
            ref={deleteNoticeRef}
            class="flex flex-col gap-1 text-xs text-muted-foreground"
            role="status"
            tabindex="-1"
          >
            <p>
              {t(() =>
                m.users_delete_success({
                  name: notice().username,
                  credentials: notice().credentials_removed,
                  sessions: notice().sessions_removed,
                  grants: notice().grants_removed,
                }),
              )}
            </p>
            <Show when={notice().profile_project}>
              {(project) => (
                <p>{t(() => m.users_delete_profile({ project: project() }))}</p>
              )}
            </Show>
          </div>
        )}
      </Show>

      <Show when={q.isPending}>
        <div class="flex flex-col gap-2">
          <Skeleton class="h-4 w-1/3 rounded-md" />
          <Skeleton class="h-8 w-full rounded-md" />
          <Skeleton class="h-8 w-full rounded-md" />
          <Skeleton class="h-8 w-full rounded-md" />
        </div>
      </Show>

      <Show when={q.isError && !q.isPending}>
        <div class="flex flex-col items-center gap-2">
          <EmptyState
            title={t(() => m.state_error_title())}
            body={q.error ? engineErrorText(q.error) : t(() => m.state_error_title())}
          />
          <Button variant="outline" onClick={() => void q.refetch()}>
            {t(() => m.state_retry())}
          </Button>
        </div>
      </Show>

      <Show when={!q.isPending && !q.isError}>
        <DataGrid
          action={
            <Button
              onClick={() => {
                setRowError(null);
                setDialog({ kind: "create" });
              }}
            >
              {t(() => m.users_new())}
            </Button>
          }
          empty={t(() => m.users_empty_body())}
          defaultQuery={props.query}
          onQueryChange={props.onQueryChange}
          persistKey="users"
          emptyFiltered={t(() => m.table_no_results())}
          items={rows()}
          searchPlaceholder={t(() => m.users_col_username())}
          columns={[
            {
              id: "username",
              label: t(() => m.users_col_username()),
              class: "w-[140px]",
              search: (user) => `${user.username} ${user.name ?? ""} ${user.email ?? ""}`,
              sortValue: (user) => user.username,
              cell: (user) => user.username,
            },
            {
              id: "name",
              label: t(() => m.users_col_name()),
              class: "w-[150px]",
              sortValue: (user) => user.name ?? "",
              cell: (user) => user.name ?? "—",
            },
            {
              id: "email",
              label: t(() => m.users_col_email()),
              class: "w-[180px]",
              sortValue: (user) => user.email ?? "",
              cell: (user) => user.email ?? "—",
            },
            {
              id: "role",
              label: t(() => m.users_col_role()),
              class: "w-[90px]",
              sortValue: (user) => user.role,
              filter: {
                label: t(() => m.users_col_role()),
                value: (user) => user.role,
                options: [
                  { label: t(() => m.users_role_user()), value: "user" },
                  { label: t(() => m.users_role_root()), value: "root" },
                ],
              },
              cell: (user) => (
                <Badge variant={user.role === "root" ? "outline" : "secondary"}>
                  {user.role === "root" ? t(() => m.users_role_root()) : t(() => m.users_role_user())}
                </Badge>
              ),
            },
            {
              id: "status",
              label: t(() => m.users_col_status()),
              class: "w-[120px]",
              cell: (user) => <StatusCell user={user} />,
            },
            {
              id: "created",
              label: t(() => m.users_col_created()),
              class: "w-[130px]",
              sortValue: (user) => user.created_at,
              cell: (user) => formatDateTime(fromMicros(user.created_at)),
            },
            {
              id: "seen",
              label: t(() => m.users_col_last_seen()),
              class: "w-[120px]",
              sortValue: (user) => user.last_used_at ?? user.last_seen_at ?? 0,
              cell: (user) =>
                user.last_used_at !== null && user.last_used_at !== undefined
                  ? formatRelative(fromMicros(user.last_used_at))
                  : user.last_seen_at !== null && user.last_seen_at !== undefined
                    ? formatRelative(fromMicros(user.last_seen_at))
                    : "—",
            },
            {
              id: "actions",
              label: t(() => m.users_actions()),
              class: "w-24 text-right",
              hideable: false,
              cell: (user) => (
                <UserRowActions
                  busy={isBusy(user.username)}
                  disabled={user.disabled_at !== null}
                  lastRoot={isLastActiveRoot(user, rows())}
                  onDisable={() => setDialog({ kind: "disable", user })}
                  onDelete={(trigger) => {
                    deleteTrigger = trigger;
                    setDeleteNotice(null);
                    setDialog({ kind: "delete", user });
                  }}
                  onEdit={() => setDialog({ kind: "edit", user })}
                  onEnable={() => void enable(user)}
                  onExpire={() => setDialog({ kind: "expire", user })}
                  onReset={() => setDialog({ kind: "reset-password", user })}
                  onRevive={() => void runRevive(user.username)}
                />
              ),
            },
          ]}
        />
      </Show>

      <Show when={dialog()?.kind === "create"}>
        <CreateUserDialog
          onClose={close}
          onCreated={(result) => {
            void q.refetch();
            const pw = result.temporary_password || result.password || "";
            if (pw) {
              setDialog({
                kind: "secret",
                username: result.user.username,
                password: pw,
              });
            } else {
              close();
            }
          }}
        />
      </Show>

      <Show when={dialog()?.kind === "edit" ? dialog() : null}>
        {(current) => {
          const d = current() as Extract<Dialog, { kind: "edit" }>;
          const isLastRoot = () => isLastActiveRoot(d.user, q.data ?? []);
          return (
            <EditUserDialog
              user={d.user}
              isLastRoot={isLastRoot()}
              onClose={close}
              onUpdated={() => {
                void q.refetch();
                close();
              }}
            />
          );
        }}
      </Show>

      <Show when={dialog()?.kind === "reset-password" ? dialog() : null}>
        {(current) => {
          const d = current() as Extract<Dialog, { kind: "reset-password" }>;
          return (
            <ConfirmNameDialog
              title={t(() => m.users_action_reset_password())}
              body={t(() => m.users_confirm_reset_password_body({ name: d.user.username }))}
              target={d.user.username}
              confirmLabel={t(() => m.users_action_reset_password())}
              destructive
              pending={isBusy(d.user.username)}
              onClose={close}
              onConfirm={async () => {
                await runResetPassword(d.user.username);
              }}
            />
          );
        }}
      </Show>

      <Show when={dialog()?.kind === "expire" ? dialog() : null}>
        {(current) => {
          const d = current() as Extract<Dialog, { kind: "expire" }>;
          return (
            <ConfirmNameDialog
              title={t(() => m.users_action_expire())}
              body={t(() => m.users_confirm_expire_body({ name: d.user.username }))}
              target={d.user.username}
              confirmLabel={t(() => m.users_action_expire())}
              destructive
              pending={isBusy(d.user.username)}
              onClose={close}
              onConfirm={async () => {
                await runExpireUser(d.user.username);
              }}
            />
          );
        }}
      </Show>

      <Show when={dialog()?.kind === "disable" ? dialog() : null}>
        {(current) => {
          const d = current() as Extract<Dialog, { kind: "disable" }>;
          return (
            <ConfirmNameDialog
              title={t(() => m.users_action_disable())}
              body={t(() => m.users_confirm_disable_body({ name: d.user.username }))}
              target={d.user.username}
              confirmLabel={t(() => m.users_action_disable())}
              destructive
              pending={isBusy(d.user.username)}
              onClose={close}
              onConfirm={async () => {
                await runDisableUser(d.user.username);
              }}
            />
          );
        }}
      </Show>

      <Show when={dialog()?.kind === "delete" ? dialog() : null}>
        {(current) => {
          const d = current() as Extract<Dialog, { kind: "delete" }>;
          return (
            <DeleteUserDialog
              user={d.user}
              trigger={deleteTrigger}
              pending={isBusy(d.user.username)}
              onClose={() => {
                if (!isBusy(d.user.username)) close();
              }}
              onConfirm={async () => {
                await runDeleteUser(d.user.username);
              }}
            />
          );
        }}
      </Show>

      <Show when={dialog()?.kind === "secret" ? dialog() : null}>
        {(current) => {
          const d = current() as Extract<Dialog, { kind: "secret" }>;
          return (
            <SecretDialog
              username={d.username}
              password={d.password}
              onClose={close}
            />
          );
        }}
      </Show>
    </div>
  );
}

function DeleteUserDialog(props: {
  user: AdminUser;
  trigger: HTMLButtonElement | null;
  pending: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const trigger = props.trigger;
  onSettled(() => {
    return () => {
      if (trigger?.isConnected) trigger.focus();
    };
  });

  return (
    <ConfirmNameDialog
      title={t(() => m.users_delete_action())}
      body={t(() => m.users_delete_confirm_body({ name: props.user.username }))}
      target={props.user.username}
      confirmLabel={t(() => m.users_delete_action())}
      destructive
      pending={props.pending}
      onClose={props.onClose}
      onConfirm={props.onConfirm}
    />
  );
}

function StatusCell(props: { user: AdminUser }) {
  // D2 (fatia #32a): ler `props.user` no corpo do componente é snapshot — o
  // dev do Solid avisa `STRICT_READ_UNTRACKED` — e o ramo ficava congelado no
  // primeiro render: o refetch do disable/enable trazia o dado novo, mas o
  // badge não mudava. A leitura num memo faz o ramo seguir as props.
  const status = createMemo(() => {
    if (props.user.disabled_at !== null && props.user.disabled_at !== undefined) {
      return "disabled";
    }
    if (!props.user.has_password) return "api_only";
    if (props.user.must_change_password) return "must_change";
    return "active";
  });
  return (
    <Switch>
      <Match when={status() === "disabled"}>
        <Badge variant="error" class="w-fit">
          {t(() => m.users_status_disabled())}
        </Badge>
      </Match>
      <Match when={status() === "api_only"}>
        <Badge variant="outline" class="w-fit">
          {t(() => m.users_status_api_only())}
        </Badge>
      </Match>
      <Match when={status() === "must_change"}>
        <Badge variant="secondary" class="w-fit border-warning-foreground text-warning-foreground">
          {t(() => m.users_status_must_change())}
        </Badge>
      </Match>
      <Match when={status() === "active"}>
        <Badge variant="success" class="w-fit">
          {t(() => m.users_status_active())}
        </Badge>
      </Match>
    </Switch>
  );
}

function UsersHelp() {
  const [open, setOpen] = createSignal(false);
  const id = "users-help";
  return (
    <div class="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <Button
        aria-describedby={id}
        aria-label={t(() => m.users_help())}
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
        <p>
          <span class="font-medium">{t(() => m.users_lifecycle_title())}. </span>
          {t(() => m.users_lifecycle_body())}
        </p>
        <p>
          <span class="font-medium">{t(() => m.users_not_operator_title())}. </span>
          {t(() => m.users_not_operator_body())}
        </p>
      </div>
    </div>
  );
}

function Modal(props: { title: string; onClose: () => void; children: JSX.Element }) {
  let dialog!: HTMLDivElement;
  const previousFocus =
    typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);
  onSettled(() => {
    dialog.focus();
    return () => previousFocus?.focus();
  });

  return (
    <div
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      role="presentation"
      onClick={props.onClose}
    >
      <div
        ref={dialog}
        class="flex w-[420px] max-w-full flex-col gap-4 rounded-lg border border-hairline bg-content-bg p-4 shadow-card outline-none focus-visible:ring-2 focus-visible:ring-ring"
        role="dialog"
        aria-modal="true"
        aria-labelledby="users-dialog-title"
        tabindex="-1"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            // O diálogo é dono do Esc: `preventDefault` marca isso para quem
            // ouve o Esc no documento (ver `AboutDialog` em shell.tsx).
            event.preventDefault();
            props.onClose();
            return;
          }
          if (event.key !== "Tab") return;
          const focusable = Array.from(
            dialog.querySelectorAll<HTMLElement>(
              'button:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
            ),
          );
          if (focusable.length === 0) {
            event.preventDefault();
            return;
          }
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="users-dialog-title" class="text-sm font-semibold">
          {props.title}
        </h2>
        {props.children}
      </div>
    </div>
  );
}

function CreateUserDialog(props: {
  onClose: () => void;
  onCreated: (result: UserWithPassword) => void;
}) {
  const [username, setUsername] = createSignal("");
  const [name, setName] = createSignal("");
  const [email, setEmail] = createSignal("");
  const [role, setRole] = createSignal<"root" | "user">("user");
  const [pending, setPending] = createSignal(false);
  const [duplicate, setDuplicate] = createSignal(false);
  const [formError, setFormError] = createSignal<string | null>(null);

  // O `preventDefault` fica no `onSubmit` (fora da trava): um segundo submit
  // no mesmo tick, com a primeira escrita em voo, também tem o default
  // prevenido — sem isso o navegador faria GET do formulário e recarregaria a
  // página (revisão F3).
  const submit = exclusive(async () => {
    const value = username().trim();
    if (!value) return;
    setPending(true);
    setDuplicate(false);
    setFormError(null);
    try {
      const input: { username: string; name?: string; email?: string; role: "root" | "user" } = {
        username: value,
        role: role(),
      };
      const nameValue = name().trim();
      const emailValue = email().trim();
      if (nameValue) input.name = nameValue;
      if (emailValue) input.email = emailValue;
      const result = await adminCreateUser(input);
      props.onCreated(result);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setDuplicate(true);
        return;
      }
      // B-F6: a recusa do engine sai localizada (engineErrorText).
      setFormError(engineErrorText(error));
    } finally {
      setPending(false);
    }
  });

  return (
    <Modal title={t(() => m.users_create_title())} onClose={props.onClose}>
      <form class="flex flex-col gap-3.5" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">
            {t(() => m.users_field_username())}
          </span>
          <Input
            autofocus
            autocomplete="off"
            class={cn(duplicate() && "border-destructive")}
            value={username()}
            onInput={(event) => {
              setUsername(event.currentTarget.value);
              setDuplicate(false);
            }}
          />
          <Show when={duplicate()}>
            <p class="text-xs text-destructive" role="alert">
              {t(() => m.users_duplicate())}
            </p>
          </Show>
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">
            {t(() => m.users_field_name())}
          </span>
          <Input
            autocomplete="off"
            value={name()}
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">
            {t(() => m.users_field_email())}
          </span>
          <Input
            type="email"
            autocomplete="off"
            value={email()}
            onInput={(event) => setEmail(event.currentTarget.value)}
          />
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">
            {t(() => m.users_field_role())}
          </span>
          <Select
            options={[
              { value: "user", label: t(() => m.users_role_user()) },
              { value: "root", label: t(() => m.users_role_root()) },
            ]}
            value={role()}
            onChange={setRole}
          />
        </label>
        <Show when={formError()}>
          {(message) => (
            <p class="text-xs text-destructive" role="alert">
              {message()}
            </p>
          )}
        </Show>
        <div class="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={props.onClose}>
            {t(() => m.users_cancel())}
          </Button>
          <Button type="submit" disabled={pending() || username().trim().length === 0}>
            {t(() => m.users_create_submit())}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function EditUserDialog(props: {
  user: AdminUser;
  isLastRoot: boolean;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [name, setName] = createSignal(props.user.name ?? "");
  const [email, setEmail] = createSignal(props.user.email ?? "");
  const [role, setRole] = createSignal<"root" | "user">(props.user.role);
  const [pending, setPending] = createSignal(false);
  const [formError, setFormError] = createSignal<string | null>(null);

  // O `preventDefault` fica no `onSubmit` (fora da trava), como no
  // `CreateUserDialog` (revisão F3).
  const submit = exclusive(async () => {
    setPending(true);
    setFormError(null);
    try {
      await adminUpdateUser(props.user.username, {
        name: name().trim() || null,
        email: email().trim() || null,
        role: role(),
      });
      props.onUpdated();
    } catch (error) {
      // B-F6: a recusa do engine sai localizada (engineErrorText).
      setFormError(engineErrorText(error));
    } finally {
      setPending(false);
    }
  });

  return (
    <Modal title={t(() => m.users_edit_title({ name: props.user.username }))} onClose={props.onClose}>
      <form class="flex flex-col gap-3.5" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">
            {t(() => m.users_field_name())}
          </span>
          <Input
            autocomplete="off"
            value={name()}
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">
            {t(() => m.users_field_email())}
          </span>
          <Input
            type="email"
            autocomplete="off"
            value={email()}
            onInput={(event) => setEmail(event.currentTarget.value)}
          />
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">
            {t(() => m.users_field_role())}
          </span>
          <Select
            disabled={props.isLastRoot}
            options={[
              { value: "user", label: t(() => m.users_role_user()) },
              { value: "root", label: t(() => m.users_role_root()) },
            ]}
            value={role()}
            onChange={setRole}
          />
          <Show when={props.isLastRoot}>
            <p class="text-xs text-muted-foreground">
              {t(() => m.users_last_root_protected())}
            </p>
          </Show>
        </label>
        <Show when={formError()}>
          {(message) => (
            <p class="text-xs text-destructive" role="alert">
              {message()}
            </p>
          )}
        </Show>
        <div class="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={props.onClose}>
            {t(() => m.users_cancel())}
          </Button>
          <Button type="submit" disabled={pending()}>
            {t(() => m.users_edit_submit())}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function SecretDialog(props: {
  username: string;
  password: string;
  onClose: () => void;
}) {

  return (
    <Modal
      title={t(() => m.users_secret_title({ name: props.username }))}
      onClose={props.onClose}
    >
      <p class="text-xs text-muted-foreground">{t(() => m.users_secret_warning())}</p>
      <code class="break-all rounded-md border border-hairline bg-active-item p-2 font-mono text-xs">
        {props.password}
      </code>
      <div class="flex justify-end gap-2">
        <CopyButton
          copiedLabel={t(() => m.users_secret_copied())}
          errorLabel={t(() => m.copy_failed())}
          label={t(() => m.users_secret_copy())}
          text={props.password}
        />
        <Button onClick={props.onClose}>
          {t(() => m.users_secret_done())}
        </Button>
      </div>
    </Modal>
  );
}
