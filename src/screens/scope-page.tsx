import { Link, useBlocker, useNavigate, useRouter } from "@tanstack/solid-router";
import { useInvalidate, useQuery } from "~/lib/query";
import { Ellipsis, History, Loader2, Pencil, Save, Trash2, X } from "~/components/icons";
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
import { ApiError, readPage } from "~/lib/api";
import type { ProjectAddress } from "~/lib/assistant-refresh";
import { canAdminWrite, isAdminTier, onIdentityChange, tier } from "~/lib/auth";
import { engineErrorText } from "~/lib/engine-errors";
import { formatDateTime, fromUnixSeconds } from "~/lib/datetime";
import { afterMove, isSameProject } from "~/lib/follow-project";
import { t } from "~/lib/i18n";
import { projectMoves } from "~/lib/project-changes";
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
  const closeEdit = (path: string, at: ProjectAddress) => {
    void navigate({
      params: { _splat: path, ...at },
      replace: !isSameProject(at, scope()),
      search: {},
      to: "/s/$workspace/$project/pages/$",
    });
  };

  const readAgain = (path: string, at: ProjectAddress) =>
    invalidate(["page", at.workspace, at.project, path], { dropUnused: true });

  const saved = (path: string, at: ProjectAddress, stays: boolean) => {
    if (!stays) closeEdit(path, at);
    readAgain(path, at);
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
  // isto ele desmontaria e o texto digitado se perderia. Só quem está no
  // editor segura: quem só lê, com `?mode=edit` no endereço, vê o erro. E um
  // 403 solta o corpo também para quem edita — o acesso acabou.
  const held = createMemo<HeldPage | undefined>((previous) => {
    const { path, project, workspace } = props;
    if (page$.data) return { page: page$.data, path, project, workspace };
    const same =
      previous?.path === path && previous.project === project && previous.workspace === workspace;
    if (!props.editing || !canAdminWrite(tier())) return undefined;
    if (page$.error instanceof ApiError && page$.error.status === 403) return undefined;
    return same ? previous : undefined;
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
          onBack={(at) => closeEdit(props.path, at)}
          onReload={readAgain}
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
              version={page().id}
              workspace={props.workspace}
              onBack={(at) => closeEdit(props.path, at)}
              onReload={readAgain}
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

/** Por que nada foi gravado, com o texto ainda no editor. */
const REFUSALS = {
  changed: () => m.page_write_changed(),
  exists: () => m.page_write_exists(),
  missing: () => m.page_write_project_missing(),
  unread: () => m.page_write_unread(),
};
interface Refusal extends ProjectAddress {
  path: string;
  reason: keyof typeof REFUSALS;
}

function PageEditor(props: {
  body: string;
  kind: string;
  onBack: (at: ProjectAddress) => void;
  onReload: (path: string, at: ProjectAddress) => void;
  /** `stays`: o editor tem texto mais novo, ou a pessoa já está indo a outra tela. */
  onSaved: (path: string, at: ProjectAddress, stays: boolean) => void;
  path: string;
  pinned: boolean;
  project: string;
  tags: string[];
  tierName: string;
  title: string;
  /** O id da versão em `body`; uma página nova não tem. */
  version?: string;
  workspace: string;
}) {
  const initial = untrack(() => ({
    body: props.body,
    path: props.path,
    project: props.project,
    title: props.title,
    version: props.version,
    workspace: props.workspace,
  }));
  const front = frontmatterBlock(initial.body);
  const [path, setPath] = createSignal(initial.path);
  const [markdown, setMarkdown] = createSignal(stripFrontmatter(initial.body));
  // O que foi lido ou gravado com sucesso, em dois textos: o literal que
  // chegou e o normalizado que o editor devolve sem a pessoa digitar. Sair
  // só pergunta quando o texto difere dos dois, por igualdade literal, ou
  // quando o caminho de uma página nova difere do gravado. Variáveis comuns,
  // não sinais: a gravação atualiza e o blocker lê no mesmo tick.
  let savedMarkdown = stripFrontmatter(initial.body);
  let loadedNormalized: string | undefined;
  let savedPath = initial.path;
  /** A pessoa mudou o texto na aba Markdown. O normalizado pode ser menor que o
   * lido (o editor visual não conhece tabelas): escrito à mão, é uma mudança. */
  let changedInSource = false;
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [refusal, setRefusal] = createSignal<Refusal | null>(null);
  const [actionSlot, setActionSlot] = createSignal<HTMLElement>();
  const [leaveOpen, setLeaveOpen] = createSignal(false);
  const [leaveReturnFocus, setLeaveReturnFocus] = createSignal<HTMLElement | null>(null);

  /** A versão que esta tela leu ou gravou: o servidor só grava por cima dela. */
  let stored = initial.path ? { id: initial.version, path: initial.path } : null;
  const movesBefore = projectMoves.length;
  let closed = false;
  onCleanup(() => {
    closed = true;
  });
  /** A gravação em curso: quem quer sair espera por ela. */
  let writing: Promise<"dropped" | "refused" | "saved"> | undefined;
  let endWriting: (how: "dropped" | "refused" | "saved") => void = () => {};
  /** Quantas vezes a pessoa tentou sair durante ela: só a última vale. */
  let leaving = 0;
  onCleanup(onIdentityChange(() => endWriting("dropped")));
  const navigate = useNavigate();
  const router = useRouter();
  /** Ouve um `popstate` só para conferir se o Voltar/Avançar andou. */
  let popstateWatch: ((event: PopStateEvent) => void) | undefined;
  onCleanup(() => unwatchPopstate());
  /** A saída pedida enquanto o texto não estava salvo: o diálogo decide. */
  let pendingLeave:
    | {
        action: string;
        next: {
          fullPath: string;
          params: Record<string, unknown>;
          pathname: string;
          search: Record<string, unknown>;
        };
      }
    | undefined;
  let leaveMovesAt = 0;
  // Sem os brancos das pontas: a gravação os descarta, e o editor visual deixa
  // linhas vazias no fim depois de uma mudança desfeita.
  const dirty = () => {
    const text = markdown().trim();
    return (
      (text !== savedMarkdown.trim() && (changedInSource || text !== loadedNormalized?.trim())) ||
      path().trim() !== savedPath.trim()
    );
  };
  const unwatchPopstate = () => {
    if (popstateWatch) window.removeEventListener("popstate", popstateWatch);
    popstateWatch = undefined;
  };
  const stay = () => {
    pendingLeave = undefined;
    unwatchPopstate();
    setLeaveOpen(false);
  };
  const confirmLeave = () => {
    const attempt = pendingLeave;
    pendingLeave = undefined;
    setLeaveOpen(false);
    if (!attempt) return;
    // Voltar e Avançar usam o histórico, não uma navegação nova: um novo
    // Voltar depois não pode cair no editor. `ignoreBlocker` refaz a saída
    // sem perguntar de novo, e nada sobra ligado se ela não acontecer.
    const params = attempt.next.params as unknown as ProjectAddress;
    const byHistory = attempt.action === "BACK" || attempt.action === "FORWARD";
    // O link já nasce com o nome atual do projeto; o histórico guarda o nome de
    // quando a pessoa passou por lá, antes de um cartão mudá-lo com o editor aberto.
    const moved = projectMoves.slice(byHistory ? movesBefore : leaveMovesAt).reduce(afterMove, params);
    if (byHistory) {
      // Só depois do próprio `popstate` se confere se o roteador andou: sem
      // espera fixa, um `popstate` tardio não é substituído por navegação.
      // O endereço completo decide: leitura e edição da mesma página têm o
      // mesmo caminho e diferem em `?mode=edit`.
      const beforeHref = router.history.location.href;
      unwatchPopstate();
      popstateWatch = () => {
        popstateWatch = undefined;
        queueMicrotask(() => {
          if (router.history.location.href === beforeHref || moved !== params) {
            void navigate({
              ignoreBlocker: true,
              params: moved,
              replace: true,
              search: attempt.next.search,
              to: attempt.next.fullPath,
            } as never);
          }
        });
      };
      window.addEventListener("popstate", popstateWatch, { once: true });
      if (attempt.action === "BACK") router.history.back({ ignoreBlocker: true });
      else router.history.forward({ ignoreBlocker: true });
      return;
    }
    void navigate({
      ignoreBlocker: true,
      params: moved,
      replace: attempt.action !== "PUSH",
      search: attempt.next.search,
      to: attempt.next.fullPath,
    } as never);
  };
  useBlocker({
    enableBeforeUnload: () => writing !== undefined || dirty(),
    shouldBlockFn: async ({ action, next }) => {
      if (next.fullPath === "/login") return false;
      if (writing) {
        const attempt = (leaving += 1);
        const text = markdown();
        const moves = projectMoves.length;
        const how = await writing;
        // O Voltar e o Avançar já mudaram o endereço: só uma recusa os desfaz.
        const link = action === "PUSH" || action === "REPLACE";
        if (how === "dropped") return link;
        // Quem voltou a escrever enquanto esperava desistiu de sair.
        if (how === "refused" || markdown() !== text) return true;
        if (!link) return false;
        if (attempt !== leaving) return true;
        const params = next.params as unknown as ProjectAddress;
        const moved = projectMoves.slice(moves).reduce(afterMove, params);
        if (moved === params) return false;
        // Um cartão mudou o projeto durante a espera: o endereço antigo não existe mais.
        void navigate({ params: moved, search: next.search, to: next.fullPath } as never);
        return true;
      }
      if (!dirty()) return false;
      // Duas tentativas com o diálogo aberto não abrem dois: vale a última.
      pendingLeave = { action, next };
      leaveMovesAt = projectMoves.length;
      const active = document.activeElement;
      setLeaveReturnFocus(active instanceof HTMLElement && active !== document.body ? active : null);
      setLeaveOpen(true);
      return true;
    },
  });
  /** Onde a página está agora: um cartão pode ter mudado o projeto dela. */
  const destination = () =>
    projectMoves
      .slice(movesBefore)
      .reduce<ProjectAddress>(afterMove, { project: initial.project, workspace: initial.workspace });

  onSettled(() => {
    const slot = document.getElementById("page-body-actions");
    if (slot) setActionSlot(slot);
  });

  // O sinal `pending` só desabilita o botão depois do flush; a trava
  // `exclusive` fecha a janela de um segundo clique no mesmo tick.
  const save = exclusive(async () => {
    const nextPath = path().trim();
    const text = markdown();
    const nextMarkdown = text.trim();
    if (!nextPath || !nextMarkdown) return;
    const at = destination();
    const known = stored?.path === nextPath ? stored : null;
    const refuse = (reason: Refusal["reason"]) => setRefusal({ ...at, path: nextPath, reason });
    setError(null);
    setRefusal(null);
    // Sem o id, o servidor gravaria por cima de qualquer versão.
    if (known && !known.id) {
      refuse("unread");
      props.onReload(nextPath, at);
      return;
    }
    setPending(true);
    leaving = 0;
    writing = new Promise((resolve) => {
      endWriting = (how) => {
        writing = undefined;
        resolve(how);
      };
    });
    try {
      const written = await adminWritePage({
        body: front ? `${front}${nextMarkdown}\n` : `${nextMarkdown}\n`,
        kind: props.kind || undefined,
        path: nextPath,
        pinned: props.pinned,
        project: at.project,
        tags: props.tags,
        tier: props.tierName || "semantic",
        title: titleFromMarkdown(nextMarkdown, initial.title),
        workspace: at.workspace,
        ...(known ? { expected_page_id: known.id } : { create_only: true }),
      });
      stored = { id: written.page_id, path: nextPath };
      savedMarkdown = text;
      loadedNormalized = text;
      changedInSource = false;
      savedPath = nextPath;
      const stays = closed || leaving > 0 || markdown() !== text || path().trim() !== nextPath;
      endWriting("saved");
      props.onSaved(written.path, destination(), stays);
    } catch (caught) {
      const status = caught instanceof ApiError ? caught.status : undefined;
      const unanswered = caught instanceof DOMException && caught.name === "TimeoutError";
      // "Editar" de novo abre a versão atual; o texto deste editor não muda.
      if (status === 409 || unanswered) props.onReload(nextPath, at);
      if (status === 409) refuse(known ? "changed" : "exists");
      else if (unanswered) setError(t(() => m.page_write_timeout()));
      else if (status === 404) refuse("missing");
      // r12-F13: a recusa do engine ("admin operation is root-only…") não
      // pode vazar em inglês cru.
      else setError(engineErrorText(caught));
    } finally {
      endWriting("refused");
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
                onClick={() => props.onBack(destination())}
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
                <Show when={pending()} fallback={<Save class="size-3.5" size={14} />}>
                  <Loader2 class="size-3.5 animate-spin" size={14} />
                </Show>
              </Button>
            </Tooltip>
          </Portal>
        )}
      </Show>
      <MarkdownEditor
        initial={stripFrontmatter(initial.body)}
        onChange={(text, by) => {
          if (by === "source") changedInSource = text.trim() !== savedMarkdown.trim();
          setMarkdown(text);
        }}
        onLoaded={(normalized) => {
          loadedNormalized = normalized;
        }}
        pagePath={initial.path}
        project={initial.project}
        workspace={initial.workspace}
      />
      <Show when={refusal()}>
        {(why) => (
          <p class="text-sm wrap-anywhere text-destructive" role="alert">
            {t(() => REFUSALS[why().reason]())}{" "}
            <Show when={why().reason !== "missing"}>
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
      <Show when={leaveOpen()}>
        <ConfirmDialog
          body={t(() => m.page_leave_body())}
          cancelLabel={t(() => m.page_leave_stay())}
          confirmLabel={t(() => m.page_leave_confirm())}
          destructive
          returnFocusTo={leaveReturnFocus()}
          title={t(() => m.page_leave_title())}
          onClose={stay}
          onConfirm={confirmLeave}
        />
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
    reconcile: "oid",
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
