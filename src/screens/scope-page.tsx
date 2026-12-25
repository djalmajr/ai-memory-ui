import { Link, useNavigate } from "@tanstack/solid-router";
import { useInvalidate, useQuery } from "~/lib/query";
import { Ellipsis, History, Pencil, Save, Trash2, X } from "~/components/icons";
import { Portal } from "@solidjs/web";
import { Show, createMemo, createSignal, onCleanup, onSettled, untrack } from "solid-js";

import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { Modal } from "~/components/modal";
import { exclusive } from "~/lib/exclusive";
import { ConfirmNameDialog } from "~/components/confirm-name-dialog";
import { DataGrid } from "~/components/data-grid";
import { Input } from "~/components/ui/input";
import { MarkdownEditor } from "~/components/markdown-editor";
import { stripFrontmatter } from "~/components/markdown";
import { PAGE_BAR } from "~/components/page-bar";
import { PagePathBreadcrumb, PageReader, type RelatedTarget } from "~/components/page-reader";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { ScopeBreadcrumb, Shell } from "~/components/shell";
import { Skeleton } from "~/components/ui/skeleton";
import { Tooltip } from "~/components/tooltip";
import { EmptyState } from "~/components/ui-bits";
import { EngineError } from "~/components/engine-error";
import { adminCheckpoints, adminDeletePage, adminPendingWrites, adminRestorePage, adminWritePage } from "~/lib/admin-api";
import type { Checkpoint } from "~/lib/admin-types";
import { ApiError, readPage, recentPages } from "~/lib/api";
import type { ProjectAddress } from "~/lib/assistant-refresh";
import { authMe, canAdminWrite, identityKey, isAdminTier, tier } from "~/lib/auth";
import { engineErrorText } from "~/lib/engine-errors";
import { formatDateTime, fromUnixSeconds } from "~/lib/datetime";
import { afterMove, isSameProject } from "~/lib/follow-project";
import { t } from "~/lib/i18n";
import { changesRevision, isChanging, isDoubtful, onChangeEnd, projectMoves } from "~/lib/project-changes";
import * as m from "~/paraglide/messages";

// Leitor de página do escopo. `ApiPage.supersedes` é ponteiro de linhagem
// (outro path), nunca "versão anterior desta página" — o `PageReader` já
// rotula como supersede via `reader_supersedes`.
//
// Restaurar usa `POST /admin/restore-page {workspace,project,path,rev}` onde
// `rev` é revisão git. Não existe histórico por página: o seletor lista
// `GET /admin/checkpoints?limit=100` e envia `rev = oid`.

export function ScopePageScreen(props: {
  editing: boolean;
  path: string;
  project: string;
  workspace: string;
}) {
  const navigate = useNavigate();
  const [restoreOpen, setRestoreOpen] = createSignal(false);
  const [menuOpen, setMenuOpen] = createSignal(false);
  const [deleteOpen, setDeleteOpen] = createSignal(false);
  const [deletePending, setDeletePending] = createSignal(false);
  let menuTrigger: HTMLButtonElement | undefined;
  let deleteRunning = false;
  // Escrita de página invalida a lista da Wiki do escopo (a página mesma é
  // recarregada pelo `refetch` dos callbacks) — sem isso, a lista vizinha só
  // refletiria a mudança quando o `staleTime` de 15 s expirasse.
  const invalidate = useInvalidate();
  const pagesKey = ["pages", props.workspace, props.project] as const;
  const scope = () => ({ project: props.project, workspace: props.workspace });
  const pageParams = () => ({
    _splat: props.path,
    project: props.project,
    workspace: props.workspace,
  });

  const openEdit = () => {
    void navigate({
      params: pageParams(),
      search: { mode: "edit" },
      to: "/s/$workspace/$project/pages/$",
    });
  };

  /** Sai do editor para a página `path` de `at`: o projeto pode ter mudado de
   * endereço com o editor aberto, e o antigo sai do histórico. */
  const leaveEdit = (path: string, at: ProjectAddress) => {
    void navigate({
      params: { _splat: path, ...at },
      replace: !isSameProject(at, scope()),
      search: {},
      to: "/s/$workspace/$project/pages/$",
    });
  };

  const closeEdit = async (at: ProjectAddress) => {
    const { path } = props;
    if (isDoubtful(at) && (await isMissing(at).catch(() => false))) {
      void navigate({ params: { workspace: at.workspace }, replace: true, to: "/workspaces/$workspace" });
      return;
    }
    leaveEdit(path, at);
  };

  const saved = (path: string, at: ProjectAddress, stays: boolean) => {
    if (!stays) leaveEdit(path, at);
    invalidate(["page", at.workspace, at.project, path]);
    invalidate(["pages", at.workspace, at.project]);
  };

  const openRestore = () => {
    setDeleteOpen(false);
    setRestoreOpen(true);
  };

  const openDelete = () => {
    setRestoreOpen(false);
    setDeleteOpen(true);
  };

  // O erro fica no `ConfirmNameDialog`; a trava impede dois cliques no mesmo
  // tick de apagarem a página duas vezes.
  const remove = exclusive(async () => {
    deleteRunning = true;
    setDeletePending(true);
    try {
      await adminDeletePage({ project: props.project, workspace: props.workspace }, props.path);
      setDeleteOpen(false);
      invalidate(pagesKey);
      void navigate({
        params: { project: props.project, workspace: props.workspace },
        to: "/s/$workspace/$project",
      });
    } finally {
      deleteRunning = false;
      setDeletePending(false);
    }
  });

  const page$ = useQuery(() => ({
    enabled: props.path.length > 0,
    queryFn: () => readPage({ project: props.project, workspace: props.workspace }, props.path),
    queryKey: ["page", props.workspace, props.project, props.path],
  }));

  // Com o assistente ao lado, a consulta pode ser refeita durante a edição e
  // falhar (rede, página apagada). O editor segura o último corpo lido: sem
  // isto ele desmontaria e o texto digitado se perderia.
  const held = createMemo<HeldPage | undefined>((previous) => {
    const { path, project, workspace } = props;
    if (page$.data) return { page: page$.data, path, project, workspace };
    const same =
      previous?.path === path && previous.project === project && previous.workspace === workspace;
    return props.editing && same ? previous : undefined;
  });

  // Página apagada (404): o motor ainda tem histórico deste caminho? Os
  // checkpoints são os commits do wiki inteiro — o que indica histórico é o
  // resumo de algum commit citar o caminho da página.
  const notFound = () => page$.error instanceof ApiError && page$.error.status === 404;
  const history$ = useQuery(() => ({
    // `/admin/checkpoints`: só perfis admin no modo multiusuário (r12-F13);
    // o engine recusa o perfil `user`.
    enabled: notFound() && canAdminWrite(tier()),
    queryFn: () => adminCheckpoints(100),
    queryKey: ["admin", "checkpoints", 100],
  }));
  // Os checkpoints são do wiki inteiro: o resumo termina em
  // `<workspace>/<projeto>: <caminho>`, e só esse fim exato vale (um
  // `includes` casaria `notes/a.md.bak` ou o mesmo caminho em outro escopo).
  const hasHistory = () =>
    (history$.data ?? []).some((checkpoint) =>
      checkpoint.summary.endsWith(`${props.workspace}/${props.project}: ${props.path}`),
    );

  const pending$ = useQuery(() => ({
    enabled: isAdminTier(tier()),
    queryFn: () => adminPendingWrites(scope(), { limit: 200, status: "pending" }),
    queryKey: ["admin", "pending-writes", props.workspace, props.project, "pending", 200],
  }));

  const screenLabel = () => page$.data?.title ?? t(() => m.nav_wiki());

  return (
    <Shell
      bar={
        <Show when={(props.path && page$.data) || (props.editing && canAdminWrite(tier()))}>
          <div class={PAGE_BAR}>
            <div class="flex min-w-0 flex-1 items-center gap-2">
              <Show when={props.path}>
                <div class="min-w-0 py-1">
                  <PagePathBreadcrumb path={props.path} project={props.project} workspace={props.workspace} />
                </div>
              </Show>
              <div class="ml-auto flex shrink-0 items-center gap-0.5" id="page-body-actions">
                {/* Editar e o menu usam `/admin/*` (write-page, restore-page,
                    checkpoints, delete-page) — só perfis admin no modo
                    multiusuário (r12-F13); o engine recusa o perfil `user`. */}
                <Show when={!props.editing && props.path && canAdminWrite(tier())}>
                  <Tooltip content={t(() => m.page_edit())}>
                    <Button
                      aria-label={t(() => m.page_edit())}
                      size="icon"
                      type="button"
                      variant="ghost"
                      onClick={openEdit}
                    >
                      <Pencil class="size-3.5" size={14} />
                    </Button>
                  </Tooltip>
                  <DropdownMenu
                    open={menuOpen()}
                    onOpenChange={setMenuOpen}
                    onAction={(value) => {
                      setMenuOpen(false);
                      menuTrigger?.focus();
                      if (value === "restore") openRestore();
                      if (value === "delete") openDelete();
                    }}
                  >
                    <DropdownMenuTrigger
                      ref={(element) => {
                        menuTrigger = element;
                      }}
                      aria-label={t(() => m.users_actions())}
                      class="inline-flex size-8 items-center justify-center rounded-lg outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                    >
                      <Ellipsis class="size-3.5" size={14} />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      side="bottom"
                      align="end"
                      sideOffset={4}
                      finalFocus={restoreOpen() || deleteOpen() ? "none" : menuTrigger}
                      class="flex w-44 flex-col gap-0.5 p-1"
                    >
                      <DropdownMenuItem class="px-2 py-1.5" value="restore">
                        <History size={16} />
                        {t(() => m.page_restore_menu())}
                      </DropdownMenuItem>
                      <DropdownMenuItem class="px-2 py-1.5" value="delete" destructive variant="destructive">
                        <Trash2 size={16} />
                        {t(() => m.page_delete())}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </Show>
              </div>
            </div>
          </div>
        </Show>
      }
      description={<span>{props.path ? t(() => m.page_subtitle()) : t(() => m.page_new_subtitle())}</span>}
      fill={props.editing}
      heading={
        props.path ? (
          <span>{page$.data?.title ?? props.path}</span>
        ) : (
          <ScopeBreadcrumb scope={scope()} screen={screenLabel()} />
        )
      }
      level="scope"
      pendingCount={pending$.data?.length}
      scope={scope()}
    >
      <Show when={!props.path && !props.editing}>
        <EmptyState body={t(() => m.reader_empty_body())} title={t(() => m.reader_empty_title())} />
        <Show when={canAdminWrite(tier())}>
          <Button type="button" onClick={openEdit}>
            {t(() => m.page_write_title())}
          </Button>
        </Show>
      </Show>

      <Show when={!props.path && props.editing && canAdminWrite(tier())}>
        <PageEditor
          body=""
          kind="note"
          path=""
          pinned={false}
          project={props.project}
          tags={[]}
          tierName="semantic"
          title=""
          workspace={props.workspace}
          onBack={(at) => void closeEdit(at)}
          onSaved={saved}
        />
      </Show>

      <Show when={props.path && page$.isPending}>
        <div class="flex flex-col gap-2">
          <Skeleton class="h-6 w-1/2 rounded-md" />
          <Skeleton class="h-4 w-1/3 rounded-md" />
          <Skeleton class="h-40 w-full rounded-md" />
        </div>
      </Show>

      <Show when={props.path && page$.isError}>
        <div class="flex flex-col items-start gap-2 text-sm" role="alert">
          <strong>{t(() => m.state_error_title())}</strong>
          <EngineError error={page$.error} />
          <Button type="button" variant="outline" onClick={() => void page$.refetch()}>
            {t(() => m.state_retry())}
          </Button>
        </div>
        {/* 404 com histórico no wiki: o mesmo RestoreDialog do leitor oferece
            a volta da página. Sem histórico, o estado de erro fica como está. */}
        <Show when={notFound() && canAdminWrite(tier()) && hasHistory()}>
          <div class="flex flex-col items-start gap-2 text-sm">
            <p class="text-muted-foreground">{t(() => m.page_restore_404_hint())}</p>
            <Button type="button" variant="outline" onClick={openRestore}>
              {t(() => m.page_restore_404_action())}
            </Button>
          </div>
          <Show when={restoreOpen()}>
            <RestoreDialog
              onClose={() => setRestoreOpen(false)}
              onRestored={() => {
                // O restore bem-sucedido troca o estado do 404 por página
                // carregada; fechar aqui evita remontar o diálogo sobre o leitor.
                setRestoreOpen(false);
                void page$.refetch();
                invalidate(pagesKey);
              }}
              path={props.path}
              project={props.project}
              workspace={props.workspace}
            />
          </Show>
        </Show>
      </Show>

      <Show when={held()?.page}>
        {(page) => (
          <Show
            when={props.editing && canAdminWrite(tier())}
            fallback={
              <div class="flex flex-col gap-4">
                <PageReader
                  page={page()}
                  onNavigate={(nextPath: string, target?: RelatedTarget) => {
                    // Relação entre projetos: o alvo manda no escopo (decisão
                    // B1-6); sem alvo, a página é do escopo atual.
                    void navigate({
                      params: {
                        _splat: nextPath,
                        project: target?.project ?? props.project,
                        workspace: target?.workspace ?? props.workspace,
                      },
                      search: {},
                      to: "/s/$workspace/$project/pages/$",
                    });
                  }}
                />
                <Show when={restoreOpen() && !deleteOpen() && canAdminWrite(tier())}>
                  <RestoreDialog
                    onClose={() => setRestoreOpen(false)}
                    onRestored={() => {
                      void page$.refetch();
                      invalidate(pagesKey);
                    }}
                    path={props.path}
                    project={props.project}
                    workspace={props.workspace}
                  />
                </Show>
              </div>
            }
          >
            <PageEditor
              body={page().body_markdown}
              kind={page().kind}
              path={page().path}
              pinned={page().pinned}
              project={props.project}
              tags={stringTags(page().frontmatter)}
              tierName={page().tier}
              title={page().title}
              workspace={props.workspace}
              onBack={(at) => void closeEdit(at)}
              onSaved={saved}
            />
          </Show>
        )}
      </Show>
      <Show when={deleteOpen() && props.path && canAdminWrite(tier())}>
        <ConfirmNameDialog
          body={t(() => m.page_delete_hint())}
          confirmLabel={t(() => m.page_delete_confirm())}
          destructive
          pending={deletePending()}
          target={props.path}
          title={t(() => m.page_delete())}
          onClose={() => {
            if (!deleteRunning && !deletePending()) setDeleteOpen(false);
          }}
          onConfirm={async () => {
            await remove();
          }}
        />
      </Show>
    </Shell>
  );
}

interface HeldPage {
  page: Awaited<ReturnType<typeof readPage>>;
  path: string;
  project: string;
  workspace: string;
}

function stringTags(frontmatter: Record<string, unknown>): string[] {
  const tags = frontmatter.tags;
  return Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === "string") : [];
}

function frontmatterBlock(source: string): string {
  if (!source.startsWith("---")) return "";
  const end = source.indexOf("\n---", 3);
  if (end === -1) return "";
  const after = source.indexOf("\n", end + 1);
  return after === -1 ? source : source.slice(0, after + 1);
}

function titleFromMarkdown(body: string, fallback: string): string | undefined {
  const match = /^#\s+(.+)$/m.exec(body);
  const title = match?.[1]?.trim() || fallback.trim();
  return title || undefined;
}

const isNotFound = (error: unknown): boolean => error instanceof ApiError && error.status === 404;

/** O engine não tem este projeto. Outra falha é erro: não se sabe. */
async function isMissing(at: ProjectAddress): Promise<boolean> {
  try {
    await recentPages(at, 1);
    return false;
  } catch (error) {
    if (isNotFound(error)) return true;
    throw error;
  }
}

/** Por que nada foi gravado. */
interface Refusal extends ProjectAddress {
  path: string;
  reason: "changed" | "changing" | "missing";
}

/** Se gravar em `at` recriaria o projeto ou apagaria um texto que o editor não
 * carregou; `null` quando não. `loaded` é `null` numa página nova. */
async function refusalAt(at: ProjectAddress, path: string, loaded: string | null): Promise<Refusal | null> {
  if (await isMissing(at)) return { ...at, path, reason: "missing" };
  let current: string | null = null;
  try {
    current = (await readPage(at, path)).body_markdown;
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  return current === null || current === loaded ? null : { ...at, path, reason: "changed" };
}

function PageEditor(props: {
  body: string;
  kind: string;
  onBack: (at: ProjectAddress) => void;
  /** `stays`: o editor tem texto mais novo, ou a pessoa já saiu dele. */
  onSaved: (path: string, at: ProjectAddress, stays: boolean) => void;
  path: string;
  pinned: boolean;
  project: string;
  tags: string[];
  tierName: string;
  title: string;
  workspace: string;
}) {
  const initial = untrack(() => ({
    body: props.body,
    path: props.path,
    project: props.project,
    title: props.title,
    workspace: props.workspace,
  }));
  const front = frontmatterBlock(initial.body);
  const [path, setPath] = createSignal(initial.path);
  const [markdown, setMarkdown] = createSignal(stripFrontmatter(initial.body));
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [refusal, setRefusal] = createSignal<Refusal | null>(null);
  const [actionSlot, setActionSlot] = createSignal<HTMLElement>();

  /** O que o servidor tem, pelo que esta tela leu ou gravou. */
  let stored = initial.path ? { body: initial.body, path: initial.path } : null;
  const movesBefore = projectMoves.length;
  let cancelled = false;
  let closed = false;
  onCleanup(() => {
    closed = true;
  });
  onCleanup(
    onChangeEnd(() => setRefusal((why) => (why?.reason === "changing" && !isChanging(why) ? null : why))),
  );
  /** Onde a página está agora, e se um cartão mexeu no projeto dela. */
  const destination = () => {
    let at: ProjectAddress = { project: initial.project, workspace: initial.workspace };
    let moved = false;
    for (const move of projectMoves.slice(movesBefore)) {
      at = afterMove(at, move);
      moved ||= isSameProject(at, move.kept);
    }
    return { at, moved };
  };

  onSettled(() => {
    const slot = document.getElementById("page-body-actions");
    if (slot) setActionSlot(slot);
  });

  // O sinal `pending` só desabilita o botão depois do flush; a trava
  // `exclusive` fecha a janela de um segundo clique no mesmo tick.
  const save = exclusive(async () => {
    const nextPath = path().trim();
    if (!nextPath || !markdown().trim()) return;
    // Lidos agora: a pessoa pode sair da tela durante a conferência.
    const { kind, pinned, tags, tierName } = props;
    setPending(true);
    setError(null);
    setRefusal(null);
    try {
      const { at, moved } = destination();
      const seen = changesRevision();
      let found: Refusal | null = null;
      if (!isChanging(at) && (moved || isDoubtful(at))) {
        const person = identityKey(authMe());
        found = await refusalAt(at, nextPath, stored?.path === nextPath ? stored.body : null);
        // Sair da tela não desiste de salvar; cancelar e trocar de pessoa, sim.
        if (cancelled || identityKey(authMe()) !== person) return;
      }
      // A conferência não vale se uma operação começou ou acabou durante ela.
      if (isChanging(at) || seen !== changesRevision()) found = { ...at, path: nextPath, reason: "changing" };
      if (found) {
        setRefusal(found);
        return;
      }
      const text = markdown();
      const nextMarkdown = text.trim();
      if (!nextMarkdown) return;
      const body = front ? `${front}${nextMarkdown}\n` : `${nextMarkdown}\n`;
      const written = await adminWritePage({
        body,
        kind: kind || undefined,
        path: nextPath,
        pinned,
        project: at.project,
        tags,
        tier: tierName || "semantic",
        title: titleFromMarkdown(nextMarkdown, initial.title),
        workspace: at.workspace,
      });
      stored = { body, path: nextPath };
      const stays = cancelled || closed || markdown() !== text || path().trim() !== nextPath;
      props.onSaved(written.path, destination().at, stays);
    } catch (caught) {
      // r12-F13: a recusa do engine ("admin operation is root-only…") não
      // pode vazar em inglês cru.
      setError(engineErrorText(caught));
    } finally {
      setPending(false);
    }
  });

  return (
    <div class="flex min-h-0 flex-1 flex-col gap-4" data-testid="page-editor">
      <Show when={props.path.length === 0}>
        <label class="flex flex-col gap-1.5 text-sm">
          {t(() => m.page_write_path())}
          <Input
            class="font-mono"
            value={path()}
            onValueChange={(value) => setPath(value)}
          />
        </label>
      </Show>
      <Show when={actionSlot()}>
        {(slot) => (
          <Portal mount={slot()}>
            <Tooltip content={t(() => m.confirm_cancel())}>
              <Button
                aria-label={t(() => m.confirm_cancel())}
                size="icon"
                type="button"
                variant="ghost"
                onClick={() => {
                  cancelled = true;
                  props.onBack(destination().at);
                }}
              >
                <X class="size-3.5" size={14} />
              </Button>
            </Tooltip>
            <Tooltip content={t(() => m.page_write_save())}>
              <Button
                aria-label={t(() => m.page_write_save())}
                disabled={pending()}
                size="icon"
                type="button"
                variant="ghost"
                onClick={() => void save()}
              >
                <Save class="size-3.5" size={14} />
              </Button>
            </Tooltip>
          </Portal>
        )}
      </Show>
      <MarkdownEditor initial={stripFrontmatter(initial.body)} onChange={setMarkdown} />
      <Show when={refusal()}>
        {(why) => (
          <p class="text-sm wrap-anywhere text-destructive" role="alert">
            {why().reason === "changing"
              ? t(() => m.page_write_project_changing())
              : why().reason === "missing"
                ? t(() => m.page_write_project_missing({ project: why().project }))
                : t(() => m.page_write_changed({ project: why().project }))}{" "}
            <Show when={why().reason === "changed"}>
              <Link
                class="underline underline-offset-2 hover:no-underline"
                params={{ _splat: why().path, project: why().project, workspace: why().workspace }}
                rel="noreferrer"
                search={{}}
                target="_blank"
                to="/s/$workspace/$project/pages/$"
              >
                {t(() => m.page_write_open_current())}
              </Link>
            </Show>
          </p>
        )}
      </Show>
      <Show when={error()}>
        {(message) => (
          <p class="text-sm text-destructive" role="alert">
            {message()}
          </p>
        )}
      </Show>
    </div>
  );
}

function RestoreDialog(props: {
  onClose: () => void;
  onRestored: () => void;
  path: string;
  project: string;
  workspace: string;
}) {
  const checkpoints$ = useQuery(() => ({
    queryFn: () => adminCheckpoints(100),
    queryKey: ["admin", "checkpoints", 100],
  }));
  const [confirmRestore, setConfirmRestore] = createSignal<Checkpoint | null>(null);
  const [restoringOid, setRestoringOid] = createSignal<string | null>(null);
  const [restoreError, setRestoreError] = createSignal<string | null>(null);
  const [restoredOid, setRestoredOid] = createSignal<string | null>(null);

  const restore = exclusive(async (checkpoint: Checkpoint) => {
    setRestoringOid(checkpoint.oid);
    setRestoreError(null);
    setRestoredOid(null);
    try {
      await adminRestorePage(
        { project: props.project, workspace: props.workspace },
        props.path,
        checkpoint.oid,
      );
      setRestoredOid(checkpoint.short_oid);
      props.onRestored();
      return true;
    } catch (error) {
      // Mensagem do engine (arquivo ausente naquele commit, 4xx/5xx) —
      // conhecida vira texto do catálogo; a original fica no detalhe do
      // `EngineError` quando há slot de JSX.
      setRestoreError(engineErrorText(error));
      return false;
    } finally {
      setRestoringOid(null);
    }
  });

  return (
    <Modal
      title={t(() => m.page_restore_title())}
      titleId="page-restore-title"
      titleClass="pr-8 leading-7"
      class="max-h-[85vh] w-full max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-5xl"
      onClose={props.onClose}
    >
      <Button
        aria-label={t(() => m.page_restore_close())}
        class="absolute top-4 right-4"
        size="icon-sm"
        type="button"
        variant="ghost"
        onClick={props.onClose}
      >
        <X />
      </Button>
        <p class="text-xs text-muted-foreground">{t(() => m.page_restore_hint())}</p>
        <Show when={checkpoints$.isPending}>
          <Skeleton class="h-16 w-full rounded-md" />
        </Show>

        <Show when={checkpoints$.isError}>
          <div class="flex flex-col items-start gap-2 text-sm" role="alert">
            <EngineError error={checkpoints$.error} />
            <Button type="button" variant="outline" onClick={() => void checkpoints$.refetch()}>
              {t(() => m.state_retry())}
            </Button>
          </div>
        </Show>

        <Show when={!checkpoints$.isPending && !checkpoints$.isError}>
          <DataGrid
            empty={t(() => m.page_restore_empty())}
            persistKey={`scope-checkpoints:${props.workspace}/${props.project}`}
            // Layout fixo: sem ele o `truncate` do resumo não limita a coluna, e um
            // resumo longo alarga a tabela e abre scroll horizontal no diálogo.
            tableClass="table-fixed"
            items={checkpoints$.data ?? []}
            shrink
            columns={[
              {
                id: "commit",
                label: t(() => m.page_col_commit()),
                class: "w-28 font-mono text-xs",
                search: (checkpoint) => `${checkpoint.short_oid} ${checkpoint.summary}`,
                sortValue: (checkpoint) => checkpoint.short_oid,
                cell: (checkpoint) => checkpoint.short_oid,
              },
              {
                id: "summary",
                label: t(() => m.page_col_summary()),
                class: "min-w-0 truncate",
                sortValue: (checkpoint) => checkpoint.summary,
                cell: (checkpoint) => checkpoint.summary,
              },
              {
                id: "date",
                label: t(() => m.page_col_date()),
                class: "w-52 text-muted-foreground",
                sortValue: (checkpoint) => checkpoint.time,
                cell: (checkpoint) => formatDateTime(fromUnixSeconds(checkpoint.time)),
              },
              {
                id: "restore",
                label: t(() => m.page_restore_action()),
                class: "w-24",
                hideable: false,
                cell: (checkpoint) => (
                  <Tooltip
                    content={
                      restoringOid() === checkpoint.oid
                        ? t(() => m.page_restore_working())
                        : t(() => m.page_restore_action())
                    }
                  >
                    <Button
                      aria-label={t(() => m.page_restore_action())}
                      disabled={restoringOid() !== null}
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                      onClick={() => setConfirmRestore(checkpoint)}
                    >
                      <History size={16} />
                    </Button>
                  </Tooltip>
                ),
              },
            ]}
          />
        </Show>

        <Show when={restoreError()}>
          {(message) => (
            <p class="text-sm text-destructive" role="alert">
              {message()}
            </p>
          )}
        </Show>
        <Show when={restoredOid()}>
          {(oid) => <p class="text-sm text-muted-foreground">{t(() => m.page_restore_ok({ oid: oid() }))}</p>}
        </Show>
      <Show when={confirmRestore()}>
        {(checkpoint) => (
          <ConfirmDialog
            body={t(() => m.page_restore_confirm_body({ oid: checkpoint().short_oid }))}
            confirmLabel={t(() => m.page_restore_action())}
            destructive
            error={restoreError()}
            pending={restoringOid() !== null}
            title={t(() => m.page_restore_action())}
            onClose={() => {
              if (restoringOid() === null) setConfirmRestore(null);
            }}
            onConfirm={() => {
              // `Promise.resolve`: a chamada ignorada pelo `exclusive` devolve
              // `undefined`, que não tem `.then`.
              void Promise.resolve(restore(checkpoint())).then((ok) => {
                if (ok) setConfirmRestore(null);
              });
            }}
          />
        )}
      </Show>
    </Modal>
  );
}
