import { useQuery } from "~/lib/query";
import { Show, createSignal, onSettled } from "solid-js";
import type { JSX } from "@solidjs/web";

import { Button } from "~/components/button";
import { CopyButton } from "~/components/copy-button";
import { Tooltip } from "~/components/tooltip";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { DataGrid } from "~/components/data-grid";
import { CircleHelp, RefreshCw, Trash2 } from "~/components/icons";
import { Input } from "~/components/input";
import { Select } from "~/components/select";
import { Shell } from "~/components/shell";
import { Skeleton } from "~/components/skeleton";
import { EmptyState } from "~/components/ui-bits";
import {
  adminApiCredentials,
  adminCreateApiCredential,
  adminRevokeApiCredential,
  adminRotateApiCredential,
  adminUsers,
} from "~/lib/admin-api";
import type { AdminUser, ApiCredential, CreatedApiCredential } from "~/lib/admin-types";
import { BASE_PATH } from "~/lib/base-path";
import {
  createMyCredential,
  isManagementRouteMissing,
  myCredentials,
  revokeMyCredential,
  type MyCredential,
} from "~/lib/management-api";
import { ApiError } from "~/lib/api";
import { authMe, canManageUsers, canMutate, tier } from "~/lib/auth";
import { formatDateTime, formatRelative, fromMicros } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

type Dialog =
  | { kind: "create" }
  | { kind: "rotate"; credential: ApiCredential }
  | { kind: "delete"; credential: ApiCredential }
  | { kind: "secret"; label: string; token: string; source: "create" | "rotate" };

/**
 * Prévia exibida: o engine guarda só os quatro últimos caracteres com
 * reticências (`…XXXX`) e todo segredo começa com `aim_`, então a prévia
 * ganha o prefixo. Sem prévia, o fallback atual.
 */
export function credentialPreview(preview: string | null | undefined): string {
  if (!preview) return "aim_…••••";
  return preview.startsWith("…") ? `aim_${preview}` : preview;
}

/**
 * Chave excluída sai da lista: o engine não apaga a linha, só carimba
 * `revoked_at`. Excluir = revogar por baixo, e a revogada volta a ser
 * invisível nas duas listas. O limite do engine conta só as ativas
 * (`count_active_api_credentials_for_user`), então excluir libera vaga.
 */
export function visibleCredentials<T extends { revoked_at?: number | null }>(items: readonly T[]): T[] {
  return items.filter((cred) => cred.revoked_at == null);
}

/**
 * Rótulo duplicado entre as chaves ATIVAS: o engine aceita dois rótulos
 * iguais (provado no explorador), então a recusa é do cliente — comparação
 * do rótulo aparado, sem diferenciar caixa.
 */
export function isDuplicateActiveLabel(labels: readonly string[], candidate: string): boolean {
  const wanted = candidate.trim().toLowerCase();
  return wanted.length > 0 && labels.some((label) => label.trim().toLowerCase() === wanted);
}

/** Excluir a própria chave chama o revoke do self-service por baixo. */
export async function excludeMyCredential(id: string): Promise<void> {
  await revokeMyCredential(id);
}

/** Excluir uma credencial pelo admin chama o revoke administrativo. */
export async function excludeApiCredential(id: string): Promise<void> {
  await adminRevokeApiCredential(id);
}

export function AccessScreen() {
  return (
    <Shell
      description={<span>{t(() => m.access_subtitle())}</span>}
      heading={<span>{t(() => m.nav_access())}</span>}
      screen={t(() => m.nav_access())}
      help={<AccessHelp />}
      level="server"
    >
      <Show
        when={canManageUsers(tier())}
        fallback={
          <Show
            when={tier() === "user"}
            fallback={
              <EmptyState title={t(() => m.state_empty_title())} body={t(() => m.ops_admin_only())} />
            }
          >
            <MyKeysBody />
          </Show>
        }
      >
        <AccessBody />
      </Show>
    </Shell>
  );
}

type MyDialog =
  | { kind: "create" }
  | { kind: "delete"; credential: MyCredential }
  | { kind: "secret"; label: string; token: string };

function MyKeysBody() {
  const credsQ = useQuery(() => ({
    queryKey: ["management", "credentials"],
    queryFn: myCredentials,
  }));

  const [dialog, setDialog] = createSignal<MyDialog | null>(null);
  const [deletePending, setDeletePending] = createSignal(false);
  const [deleteError, setDeleteError] = createSignal<string | null>(null);
  // Guarda síncrona do duplo clique: a escrita do sinal `deletePending` só é
  // visível depois do flush (Solid 2), então dois cliques no mesmo tick
  // passavam pela guarda do sinal e revogavam a mesma chave duas vezes
  // (corrida `access-double-revoke-same-tick` do Tear). A variável local é
  // conferida e ligada antes do primeiro `await`; o sinal continua
  // desabilitando o botão.
  let deleting = false;

  const rows = () => visibleCredentials(credsQ.data ?? []);
  // Só o 404 sem `error` de escopo é "desligado": o 404 de revogar
  // (`credential not found`) nunca pode virar esse estado.
  const disabled = () => isManagementRouteMissing(credsQ.error);

  const confirmDelete = async () => {
    const d = dialog();
    if (!d || d.kind !== "delete" || deleting) return;
    deleting = true;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await excludeMyCredential(d.credential.id);
      setDialog(null);
      void credsQ.refetch();
    } catch (caught) {
      setDeleteError(caught instanceof ApiError ? caught.message : String(caught));
    } finally {
      deleting = false;
      setDeletePending(false);
    }
  };

  return (
    <div class="flex flex-col gap-4">
      <Show when={credsQ.isPending}>
        <div class="flex flex-col gap-2">
          <Skeleton class="h-4 w-1/3 rounded-md" />
          <Skeleton class="h-8 w-full rounded-md" />
          <Skeleton class="h-8 w-full rounded-md" />
        </div>
      </Show>

      <Show when={credsQ.isError && disabled()}>
        <EmptyState
          title={t(() => m.access_self_disabled_title())}
          body={t(() => m.access_self_disabled_body())}
        />
      </Show>

      <Show when={credsQ.isError && !disabled()}>
        <div class="flex flex-col items-center gap-2">
          <EmptyState
            title={t(() => m.state_error_title())}
            body={credsQ.error instanceof ApiError ? credsQ.error.message : t(() => m.state_error_title())}
          />
          <Button variant="outline" onClick={() => void credsQ.refetch()}>
            {t(() => m.state_retry())}
          </Button>
        </div>
      </Show>

      <Show when={!credsQ.isPending && !credsQ.isError}>
        <DataGrid
          action={
            <Button
              onClick={() => setDialog({ kind: "create" })}
            >
              {t(() => m.access_self_new())}
            </Button>
          }
          empty={t(() => m.access_self_empty())}
          emptyFiltered={t(() => m.access_no_results())}
          items={rows()}
          columns={[
            { id: "label", label: t(() => m.access_col_label()), class: "w-[180px] font-medium", search: (cred) => cred.label, sortValue: (cred) => cred.label, cell: (cred) => cred.label },
            { id: "preview", label: t(() => m.access_col_preview()), class: "w-[150px] font-mono text-xs", cell: (cred) => credentialPreview(cred.preview) },
            { id: "created", label: t(() => m.access_col_created()), class: "w-[130px]", sortValue: (cred) => cred.created_at, cell: (cred) => formatDateTime(fromMicros(cred.created_at)) },
            { id: "used", label: t(() => m.access_col_last_used()), class: "w-[120px]", cell: (cred) => (cred.last_used_at != null ? formatRelative(fromMicros(cred.last_used_at)) : "—") },
            {
              id: "actions",
              label: t(() => m.table_actions()),
              class: "w-12 text-right",
              hideable: false,
              cell: (cred) => (
                <div class="flex justify-end">
                  <Tooltip content={t(() => m.access_action_delete())}>
                  <Button
                    aria-label={t(() => m.access_action_delete())}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setDeleteError(null);
                      setDialog({ kind: "delete", credential: cred });
                    }}
                  >
                    <Trash2 />
                  </Button>
                  </Tooltip>
                </div>
              ),
            },
          ]}
        />
      </Show>

      <Show when={dialog()?.kind === "create"}>
        <CreateMyCredentialDialog
          existingLabels={rows().map((cred) => cred.label)}
          onClose={() => setDialog(null)}
          onCreated={(result) => {
            void credsQ.refetch();
            setDialog({ kind: "secret", label: result.label, token: result.token });
          }}
        />
      </Show>

      <Show when={dialog()?.kind === "secret" ? dialog() : null}>
        {(current) => {
          const d = current() as Extract<MyDialog, { kind: "secret" }>;
          return <MySecretDialog label={d.label} token={d.token} onClose={() => setDialog(null)} />;
        }}
      </Show>

      <Show when={dialog()?.kind === "delete" ? dialog() : null}>
        {(current) => {
          const d = current() as Extract<MyDialog, { kind: "delete" }>;
          return (
            <ConfirmDialog
              body={t(() => m.access_self_delete_body({ name: d.credential.label }))}
              confirmLabel={t(() => m.access_action_delete())}
              destructive
              error={deleteError()}
              pending={deletePending()}
              title={t(() => m.access_action_delete())}
              onClose={() => setDialog(null)}
              onConfirm={() => void confirmDelete()}
            />
          );
        }}
      </Show>
    </div>
  );
}

export function CreateMyCredentialDialog(props: {
  existingLabels: readonly string[];
  onClose: () => void;
  onCreated: (result: { id: string; token: string; label: string }) => void;
}) {
  const [label, setLabel] = createSignal("");
  const [pending, setPending] = createSignal(false);
  const [formError, setFormError] = createSignal<string | null>(null);
  const tooLong = () => label().trim().length > 128;
  const duplicate = () => isDuplicateActiveLabel(props.existingLabels, label());

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const l = label().trim();
    if (!l || tooLong() || duplicate() || pending()) return;
    setPending(true);
    setFormError(null);
    try {
      const result = await createMyCredential(l);
      props.onCreated({ ...result, label: l });
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal title={t(() => m.access_self_create_title())} onClose={props.onClose}>
      <form class="flex flex-col gap-3.5" onSubmit={(event) => void submit(event)}>
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">{t(() => m.access_field_label())}</span>
          <Input
            autofocus
            autocomplete="off"
            placeholder={t(() => m.access_label_placeholder())}
            value={label()}
            onInput={(event) => setLabel(event.currentTarget.value)}
          />
          <Show
            when={tooLong()}
            fallback={<span class="text-xs text-muted-foreground">{t(() => m.access_self_label_hint())}</span>}
          >
            <span class="text-xs text-destructive" role="alert">
              {t(() => m.access_self_label_too_long())}
            </span>
          </Show>
          <Show when={duplicate()}>
            <span class="text-xs text-destructive" role="alert">
              {t(() => m.access_label_duplicate())}
            </span>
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
          <Button type="submit" disabled={pending() || label().trim().length === 0 || tooLong() || duplicate()}>
            {t(() => m.access_create_submit())}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function MySecretDialog(props: { label: string; token: string; onClose: () => void }) {
  const origin = () => `${window.location.origin}${BASE_PATH}`;
  const mcpExample = () =>
    `claude mcp add --transport http --scope user ai-memory ${origin()}/mcp --header "Authorization: Bearer ${props.token}"`;
  const hooksExample = () =>
    `ai-memory install-hooks --agent claude-code --server-url ${origin()} --auth-token ${props.token} --apply`;


  return (
    <Modal title={t(() => m.access_secret_title({ name: props.label }))} onClose={props.onClose}>
      <p class="text-xs text-muted-foreground">{t(() => m.access_secret_warning())}</p>
      <code class="break-all rounded-md border border-hairline bg-active-item p-2 font-mono text-xs select-all">
        {props.token}
      </code>
      <div class="flex flex-col gap-2">
        <p class="text-sm font-medium">{t(() => m.access_self_examples_title())}</p>
        <p class="text-xs text-muted-foreground">{t(() => m.access_self_example_mcp())}</p>
        <code class="whitespace-pre-wrap break-words rounded-md border border-hairline bg-active-item p-2 font-mono text-xs select-all">
          {mcpExample()}
        </code>
        <p class="text-xs text-muted-foreground">{t(() => m.access_self_example_hooks())}</p>
        <code class="whitespace-pre-wrap break-words rounded-md border border-hairline bg-active-item p-2 font-mono text-xs select-all">
          {hooksExample()}
        </code>
      </div>
      <div class="flex justify-end gap-2">
        <CopyButton
          copiedLabel={t(() => m.users_secret_copied())}
          errorLabel={t(() => m.copy_failed())}
          label={t(() => m.users_secret_copy())}
          text={props.token}
        />
        <Button onClick={props.onClose}>{t(() => m.users_secret_done())}</Button>
      </div>
    </Modal>
  );
}

function AccessHelp() {
  const [open, setOpen] = createSignal(false);
  const id = "access-help";
  return (
    <div class="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <Button
        aria-describedby={id}
        aria-label={t(() => m.access_help())}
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
        <p>{t(() => m.access_help_body())}</p>
      </div>
    </div>
  );
}

export function AccessBody() {
  const credsQ = useQuery(() => ({
    queryKey: ["admin", "api-credentials"],
    queryFn: adminApiCredentials,
  }));

  const usersQ = useQuery(() => ({
    queryKey: ["admin", "users"],
    queryFn: adminUsers,
  }));

  const [dialog, setDialog] = createSignal<Dialog | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [rowError, setRowError] = createSignal<string | null>(null);

  const rows = () => visibleCredentials(credsQ.data ?? []);

  const close = () => setDialog(null);

  const userMap = () => {
    const map = new Map<string, string>();
    for (const u of usersQ.data ?? []) {
      map.set(u.id, u.username);
      map.set(u.username, u.username);
    }
    return map;
  };

  return (
    <div class="flex flex-col gap-4">

      <Show when={rowError()}>
        {(message) => (
          <p class="text-xs text-destructive" role="alert">
            {message()}
          </p>
        )}
      </Show>

      <Show when={credsQ.isPending}>
        <div class="flex flex-col gap-2">
          <Skeleton class="h-4 w-1/3 rounded-md" />
          <Skeleton class="h-8 w-full rounded-md" />
          <Skeleton class="h-8 w-full rounded-md" />
        </div>
      </Show>

      <Show when={credsQ.isError && !credsQ.isPending}>
        <div class="flex flex-col items-center gap-2">
          <EmptyState
            title={t(() => m.state_error_title())}
            body={credsQ.error instanceof ApiError ? credsQ.error.message : t(() => m.state_error_title())}
          />
          <Button variant="outline" onClick={() => void credsQ.refetch()}>
            {t(() => m.state_retry())}
          </Button>
        </div>
      </Show>

      <Show when={!credsQ.isPending && !credsQ.isError}>
        <DataGrid
          action={
            <Button
              disabled={!canMutate(tier())}
              onClick={() => {
                setRowError(null);
                setDialog({ kind: "create" });
              }}
            >
              {t(() => m.access_new())}
            </Button>
          }
          empty={t(() => m.access_empty())}
          emptyFiltered={t(() => m.access_no_results())}
          items={rows()}
          columns={[
            { id: "label", label: t(() => m.access_col_label()), class: "w-[180px] font-medium", search: (cred) => cred.label, sortValue: (cred) => cred.label, cell: (cred) => cred.label },
            {
              id: "user",
              label: t(() => m.access_col_user()),
              class: "w-[150px]",
              filter: {
                label: t(() => m.access_field_user()),
                value: (cred) => userMap().get(cred.user_id) || cred.user_id,
              },
              search: (cred) => userMap().get(cred.user_id) || cred.user_id,
              sortValue: (cred) => userMap().get(cred.user_id) || cred.user_id,
              cell: (cred) => userMap().get(cred.user_id) || cred.user_id,
            },
            { id: "preview", label: t(() => m.access_col_preview()), class: "w-[150px] font-mono text-xs", cell: (cred) => credentialPreview(cred.preview) },
            { id: "created", label: t(() => m.access_col_created()), class: "w-[130px]", sortValue: (cred) => cred.created_at, cell: (cred) => formatDateTime(fromMicros(cred.created_at)) },
            { id: "used", label: t(() => m.access_col_last_used()), class: "w-[120px]", cell: (cred) => (cred.last_used_at != null ? formatRelative(fromMicros(cred.last_used_at)) : "—") },
            { id: "expires", label: t(() => m.access_col_expires()), class: "w-[120px]", cell: (cred) => (cred.expires_at != null ? formatDateTime(fromMicros(cred.expires_at)) : "—") },
            {
              id: "actions",
              label: t(() => m.table_actions()),
              class: "w-[72px] text-right",
              hideable: false,
              cell: (cred) => (
                <div class="flex justify-end gap-1">
                  <Tooltip content={t(() => m.access_action_rotate())}>
                  <Button
                    aria-label={t(() => m.access_action_rotate())}
                    disabled={busy() === cred.id || !canMutate(tier())}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                    onClick={() => setDialog({ kind: "rotate", credential: cred })}
                  >
                    <RefreshCw />
                  </Button>
                  </Tooltip>
                  <Tooltip content={t(() => m.access_action_delete())}>
                  <Button
                    aria-label={t(() => m.access_action_delete())}
                    disabled={busy() === cred.id || !canMutate(tier())}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                    onClick={() => setDialog({ kind: "delete", credential: cred })}
                  >
                    <Trash2 />
                  </Button>
                  </Tooltip>
                </div>
              ),
            },
          ]}
        />
      </Show>

      <Show when={dialog()?.kind === "create"}>
        <CreateApiCredentialDialog
          credentials={rows()}
          initialUsername={authMe()?.username ?? undefined}
          users={usersQ.data ?? []}
          onClose={close}
          onCreated={(result) => {
            void credsQ.refetch();
            setDialog({
              kind: "secret",
              label: result.credential.label,
              token: result.token,
              source: "create",
            });
          }}
        />
      </Show>

      <Show when={dialog()?.kind === "rotate" ? dialog() : null}>
        {(current) => {
          const d = current() as Extract<Dialog, { kind: "rotate" }>;
          return (
            <ConfirmNameDialog
              title={t(() => m.access_action_rotate())}
              body={t(() => m.access_confirm_rotate_body({ name: d.credential.label }))}
              target={d.credential.label}
              confirmLabel={t(() => m.access_action_rotate())}
              pending={busy() === d.credential.id}
              onClose={close}
              onConfirm={async () => {
                setBusy(d.credential.id);
                try {
                  const result = await adminRotateApiCredential(d.credential.id);
                  await credsQ.refetch();
                  setDialog({
                    kind: "secret",
                    label: result.credential.label,
                    token: result.token,
                    source: "rotate",
                  });
                } finally {
                  setBusy(null);
                }
              }}
            />
          );
        }}
      </Show>

      <Show when={dialog()?.kind === "delete" ? dialog() : null}>
        {(current) => {
          const d = current() as Extract<Dialog, { kind: "delete" }>;
          return (
            <ConfirmNameDialog
              title={t(() => m.access_action_delete())}
              body={t(() => m.access_confirm_delete_body({ name: d.credential.label }))}
              target={d.credential.label}
              confirmLabel={t(() => m.access_action_delete())}
              destructive
              pending={busy() === d.credential.id}
              onClose={close}
              onConfirm={async () => {
                setBusy(d.credential.id);
                try {
                  await excludeApiCredential(d.credential.id);
                  await credsQ.refetch();
                  close();
                } finally {
                  setBusy(null);
                }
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
              label={d.label}
              token={d.token}
              source={d.source}
              onClose={close}
            />
          );
        }}
      </Show>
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
        aria-labelledby="access-dialog-title"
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
        <h2 id="access-dialog-title" class="text-sm font-semibold">
          {props.title}
        </h2>
        {props.children}
      </div>
    </div>
  );
}

export function CreateApiCredentialDialog(props: {
  credentials: readonly ApiCredential[];
  initialUsername?: string;
  users: AdminUser[];
  onClose: () => void;
  onCreated: (result: CreatedApiCredential) => void;
}) {
  const [label, setLabel] = createSignal("");
  const defaultUser = () => props.initialUsername || authMe()?.username || props.users[0]?.username || "";
  const [username, setUsername] = createSignal(defaultUser());
  const [pending, setPending] = createSignal(false);
  const [formError, setFormError] = createSignal<string | null>(null);
  const selectedUserId = () =>
    props.users.find((user) => user.username === (username() || defaultUser()))?.id;
  const duplicate = () =>
    isDuplicateActiveLabel(
      props.credentials
        .filter((cred) => cred.user_id === selectedUserId())
        .map((cred) => cred.label),
      label(),
    );
  const tooLong = () => label().trim().length > 128;

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const l = label().trim();
    const u = username() || defaultUser();
    if (!l || !u || duplicate() || tooLong() || pending()) return;

    setPending(true);
    setFormError(null);


    try {
      const result = await adminCreateApiCredential({
        username: u,
        label: l,
      });
      props.onCreated(result);
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal title={t(() => m.access_create_title())} onClose={props.onClose}>
      <form class="flex flex-col gap-3.5" onSubmit={(event) => void submit(event)}>
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">
            {t(() => m.access_field_label())}
          </span>
          <Input
            autofocus
            autocomplete="off"
            placeholder={t(() => m.access_label_placeholder())}
            value={label()}
            onInput={(event) => setLabel(event.currentTarget.value)}
          />
          <Show when={tooLong()}>
            <span class="text-xs text-destructive" role="alert">
              {t(() => m.access_self_label_too_long())}
            </span>
          </Show>
          <Show when={duplicate()}>
            <span class="text-xs text-destructive" role="alert">
              {t(() => m.access_label_duplicate())}
            </span>
          </Show>
        </label>

        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">
            {t(() => m.access_field_user())}
          </span>
          <Select
            options={props.users.map((user) => ({
              label: user.name ? `${user.username} (${user.name})` : user.username,
              value: user.username,
            }))}
            value={username() || defaultUser()}
            onChange={setUsername}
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
          <Button type="submit" disabled={pending() || label().trim().length === 0 || duplicate() || tooLong()}>
            {t(() => m.access_create_submit())}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ConfirmNameDialog(props: {
  title: string;
  body: string;
  target: string;
  confirmLabel: string;
  destructive?: boolean;
  pending?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [error, setError] = createSignal<string | null>(null);

  const submit = async () => {
    if (props.pending) return;
    setError(null);
    try {
      await props.onConfirm();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : String(caught));
    }
  };

  return (
    <Modal title={props.title} onClose={props.onClose}>
      <div class="flex flex-col gap-4">
        <p class="text-xs text-muted-foreground">{props.body}</p>
        <Show when={error()}>
          {(message) => (
            <p class="text-xs text-destructive" role="alert">
              {message()}
            </p>
          )}
        </Show>
        <div class="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={props.onClose}>
            {t(() => m.users_cancel())}
          </Button>
          <Button
            type="button"
            variant={props.destructive ? "destructive" : "default"}
            disabled={props.pending}
            onClick={() => void submit()}
          >
            {props.confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function SecretDialog(props: {
  label: string;
  token: string;
  source: "create" | "rotate";
  onClose: () => void;
}) {

  return (
    <Modal
      title={
        props.source === "create"
          ? t(() => m.access_secret_title({ name: props.label }))
          : t(() => m.access_secret_rotated_title({ name: props.label }))
      }
      onClose={props.onClose}
    >
      <p class="text-xs text-muted-foreground">{t(() => m.access_secret_warning())}</p>
      <code class="break-all rounded-md border border-hairline bg-active-item p-2 font-mono text-xs select-all">
        {props.token}
      </code>
      <div class="flex justify-end gap-2">
        <CopyButton
          copiedLabel={t(() => m.users_secret_copied())}
          errorLabel={t(() => m.copy_failed())}
          label={t(() => m.users_secret_copy())}
          text={props.token}
        />
        <Button onClick={props.onClose}>
          {t(() => m.users_secret_done())}
        </Button>
      </div>
    </Modal>
  );
}
