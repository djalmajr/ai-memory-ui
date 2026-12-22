import {
  Activity,
  Calendar,
  Check,
  ChevronRight,
  Copy,
  Hash,
  Layers,
  Link2,
  List,
  Tag,
  Type,
  Users,
} from "~/components/icons";
import { For, Show, createMemo } from "solid-js";

import { Link, useNavigate } from "@tanstack/solid-router";

import { useCopyFeedback } from "~/components/copy-button";
import { Button } from "~/components/ui/button";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "~/components/ui/breadcrumb";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import { pageCopyText } from "~/components/shell";
import { Tooltip } from "~/components/tooltip";
import { Markdown, stripFrontmatter, stripLeadingTitle } from "~/components/markdown";
import { Chip, KindBadge } from "~/components/ui-bits";
import { isAdminTier, tier } from "~/lib/auth";
import { formatDateShort } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import type { ApiPage, RelatedPage } from "~/lib/types";
import * as m from "~/paraglide/messages";

/** Escopo de destino de uma relação: o alvo mora em outro projeto quando a
 *  API traz `workspace`/`project` no item de `links`/`backlinks` (decisão
 *  B1-6). Sem o par, a navegação cai no escopo atual. */
export interface RelatedTarget {
  workspace: string;
  project: string;
}

export function PagePathBreadcrumb(props: { path: string; project: string; workspace: string }) {
  const feedback = useCopyFeedback();
  const copyLabel = () =>
    feedback.state() === "copied"
      ? t(() => m.page_path_copied())
      : feedback.state() === "failed"
        ? t(() => m.copy_failed())
        : t(() => m.page_copy_path());
  const copyPath = () => void feedback.copy(pageCopyText(props.path));
  const segments = () => props.path.split("/").filter(Boolean);
  const crumb = "truncate rounded-sm hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring";
  // O copiar fica colado ao último segmento: renderizado dentro do mesmo
  // invólucro flex do trecho final, ele não se separa na quebra de linha.
  const copyButton = () => (
    <Tooltip class="inline-flex" content={copyLabel()}>
      <Button
        aria-label={copyLabel()}
        class="size-4 shrink-0 rounded-sm border-0 text-muted-foreground hover:bg-transparent dark:hover:bg-transparent"
        type="button"
        variant="ghost"
        size="icon-xs"
        onClick={() => copyPath()}
      >
        <Show when={feedback.state() === "copied"} fallback={<Copy class="size-3" size={12} />}>
          <Check class="size-3" size={12} />
        </Show>
      </Button>
    </Tooltip>
  );
  return (
    <Breadcrumb
      aria-label={t(() => m.nav_breadcrumb_aria())}
      class="flex shrink-0 flex-wrap items-center gap-1 text-xs text-muted-foreground"
    >
      <BreadcrumbList class="min-w-0 gap-1 text-xs text-muted-foreground">
        {/* Raiz "Workspaces" para quem enxerga a lista (admin), igual à faixa
            da lista de escopo; para os demais o trilho começa pelo workspace,
            sem link para `/workspaces` (decisão B1-8). */}
        <Show when={isAdminTier(tier())}>
          <BreadcrumbItem>
            <BreadcrumbLink as={Link} activeOptions={{ exact: true, includeSearch: false }} class={crumb} to="/workspaces">
              {t(() => m.nav_workspaces())}
            </BreadcrumbLink>
            <BreadcrumbSeparator class="opacity-40">/</BreadcrumbSeparator>
          </BreadcrumbItem>
        </Show>
        <BreadcrumbItem>
          <BreadcrumbLink
            as={Link}
            activeOptions={{ exact: true, includeSearch: false }}
            class={crumb}
            params={{ workspace: props.workspace } as never}
            to="/workspaces/$workspace"
          >
            {props.workspace}
          </BreadcrumbLink>
          <BreadcrumbSeparator class="opacity-40">/</BreadcrumbSeparator>
        </BreadcrumbItem>
        <BreadcrumbItem>
          <BreadcrumbLink
            as={Link}
            activeOptions={{ exact: true, includeSearch: false }}
            class={crumb}
            params={{ project: props.project, workspace: props.workspace } as never}
            to="/s/$workspace/$project"
          >
            {props.project}
          </BreadcrumbLink>
        </BreadcrumbItem>
        <For each={segments()}>
          {(segment, index) => (
            <BreadcrumbItem class="min-w-0">
              <BreadcrumbSeparator class="opacity-40">/</BreadcrumbSeparator>
              <Show
                when={index() === segments().length - 1}
                fallback={
                  <BreadcrumbLink
                    as={Link}
                    activeOptions={{ exact: true, includeSearch: false }}
                    class={crumb}
                    params={{ project: props.project, workspace: props.workspace } as never}
                    search={{ q: `${segments().slice(0, index() + 1).join("/")}/` } as never}
                    to="/s/$workspace/$project"
                  >
                    {segment}
                  </BreadcrumbLink>
                }
              >
                <span class="inline-flex min-w-0 items-center gap-0.5">
                  <BreadcrumbPage class="truncate font-medium text-foreground">{segment}</BreadcrumbPage>
                  {copyButton()}
                </span>
              </Show>
            </BreadcrumbItem>
          )}
        </For>
        <Show when={segments().length === 0}>
          <BreadcrumbItem>{copyButton()}</BreadcrumbItem>
        </Show>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

export function PageReader(props: {
  onNavigate: (path: string, target?: RelatedTarget) => void;
  page: ApiPage;
}) {
  // Soft-nav for same-project wikilinks; cross-project links soft-nav to the
  // target scope's `/s/` route (decision B1-6) instead of falling through to
  // the legacy `/projects/` href.
  const navigate = useNavigate();
  // Relação cujo alvo mora em outro projeto: a navegação usa o escopo do
  // alvo (r7-F12/J11-F1 — antes usava o escopo atual e caía em page not
  // found). Sem alvo (ou alvo igual ao atual), o soft-nav do escopo atual.
  const handleRelationNavigate = (path: string, target?: RelatedTarget) => {
    if (
      target &&
      (target.workspace !== props.page.workspace || target.project !== props.page.project)
    ) {
      void navigate({
        params: { _splat: path, project: target.project, workspace: target.workspace },
        search: {},
        to: "/s/$workspace/$project/pages/$",
      });
      return;
    }
    props.onNavigate(path);
  };
  const handleWikilinkClick = (event: MouseEvent) => {
    const anchor = (event.target as HTMLElement | null)?.closest?.("a.wikilink") as
      | HTMLAnchorElement
      | null;
    if (!anchor) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return; // allow open-in-new-tab / new-window
    }
    const ws = anchor.dataset.ws;
    const proj = anchor.dataset.proj;
    if (!ws || !proj) return;
    if (anchor.dataset.q != null) {
      event.preventDefault();
      void navigate({
        params: { project: proj, workspace: ws },
        search: anchor.dataset.q ? { q: anchor.dataset.q } : {},
        to: "/s/$workspace/$project",
      });
      return;
    }
    const path = anchor.dataset.path;
    if (path == null) return;
    event.preventDefault();
    if (ws === props.page.workspace && proj === props.page.project) {
      props.onNavigate(path);
      return;
    }
    void navigate({
      params: { _splat: path, project: proj, workspace: ws },
      search: {},
      to: "/s/$workspace/$project/pages/$",
    });
  };
  return (
    <article class="flex min-w-0 flex-col gap-4" data-testid="page-reader">
      <header>
        <h3 class="text-2xl font-semibold tracking-normal">{props.page.title}</h3>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <p class="text-xs text-muted-foreground">
            {t(() => m.reader_updated())} {formatDateShort(props.page.updated_at)}
            <Show when={props.page.supersedes}>
              {(supersedes) => (
                <>
                  {" · "}
                  {t(() => m.reader_supersedes())} {supersedes()}
                </>
              )}
            </Show>
          </p>
          <div class="flex flex-wrap items-center gap-2">
            <KindBadge kind={props.page.kind} />
            <Chip class="bg-muted text-muted-foreground">{props.page.tier}</Chip>
            <Show when={props.page.pinned}>
              <Chip class="bg-primary/15 text-primary">{t(() => m.reader_pinned())}</Chip>
            </Show>
          </div>
        </div>
      </header>
      <Show when={Object.keys(props.page.frontmatter ?? {}).length > 0}>
        <Frontmatter frontmatter={props.page.frontmatter} />
      </Show>
      <div class="min-w-0">
        <Markdown
          onClick={handleWikilinkClick}
          pagePath={props.page.path}
          project={props.page.project}
          source={stripLeadingTitle(stripFrontmatter(props.page.body_markdown), props.page.title)}
          workspace={props.page.workspace}
        />
      </div>
      <Show when={props.page.links.length > 0 || props.page.backlinks.length > 0}>
        <footer class="grid gap-6 border-t pt-4 sm:grid-cols-2" data-testid="page-relations">
          <RelatedList items={props.page.links} onNavigate={handleRelationNavigate} title={t(() => m.reader_links())} />
          <RelatedList items={props.page.backlinks} onNavigate={handleRelationNavigate} title={t(() => m.reader_backlinks())} />
        </footer>
      </Show>
    </article>
  );
}

export function RelatedList(props: {
  title: string;
  items: RelatedPage[];
  onNavigate: (path: string, target?: RelatedTarget) => void;
}) {
  return (
    <Show when={props.items.length > 0}>
      <section>
        <h3 class="mb-2 flex items-center gap-2 text-xs font-bold uppercase text-muted-foreground">
          {props.title}
          <span class="font-normal lowercase">({props.items.length})</span>
        </h3>
        <ul class="flex flex-col gap-1">
          <For each={props.items}>
            {(item) => (
              <li>
                <Button
                  class="h-auto w-full justify-start gap-2 rounded-md border-0 p-1.5 font-normal whitespace-normal text-left outline-none transition hover:bg-hover dark:hover:bg-hover"
                  variant="ghost"
                  onClick={() =>
                    props.onNavigate(
                      item.path,
                      item.workspace && item.project
                        ? { project: item.project, workspace: item.workspace }
                        : undefined,
                    )
                  }
                  type="button"
                >
                  <KindBadge kind={item.kind} />
                  <span class="min-w-0 truncate text-sm">{item.title}</span>
                </Button>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  );
}

// Chaves cujo valor é renderizado como chip (mesmo visual de "tags").
const FM_CHIP_KEYS = new Set(["kind", "tier", "type", "status", "audience", "category", "labels", "tags"]);

// Ícone por chave conhecida; demais caem no genérico (List).
function frontmatterIcon(key: string) {
  switch (key.toLowerCase()) {
    case "title":
      return Type;
    case "kind":
    case "type":
      return Tag;
    case "tier":
      return Layers;
    case "tags":
    case "category":
    case "labels":
      return Hash;
    case "created":
    case "updated":
    case "date":
      return Calendar;
    case "status":
      return Activity;
    case "audience":
    case "owner":
      return Users;
    case "sources":
    case "related":
    case "links":
      return Link2;
    default:
      return List;
  }
}

// Returns the primitive items as strings IF every entry is primitive.
// Returns null for non-arrays AND for arrays whose entries are objects —
// those fall through to a richer renderer instead of stringifying to
// "[object Object]".
function frontmatterArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  if (value.some((item) => item !== null && typeof item === "object")) return null;
  return value.map((item) => (item == null ? "" : String(item))).filter((s) => s.length > 0);
}

// Heurística: tokens curtos sem espaço parecem tag → viram chip.
function looksLikeTag(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 32 && !/\s/.test(trimmed);
}

export function FrontmatterValue(props: { name: string; value: unknown }) {
  const chips = (items: string[]) => (
    <div class="flex flex-wrap gap-1.5">
      <For each={items}>{(item) => <Chip class="bg-muted text-muted-foreground">{item}</Chip>}</For>
    </div>
  );
  return (
    <Show fallback={<span class="text-sm text-muted-foreground">—</span>} when={props.value != null && props.value !== ""}>
      {(() => {
        const value = props.value;
        const arr = frontmatterArray(value);
        if (arr) {
          return arr.length > 0 ? chips(arr) : <span class="text-sm text-muted-foreground">—</span>;
        }
        if (Array.isArray(value)) {
          // Array of objects (e.g. `contributors`). Render each entry as a
          // mini key:value table so the user can actually read the data.
          return (
            <ul class="flex flex-col gap-2">
              <For each={value as Record<string, unknown>[]}>
                {(entry) => (
                  <li class="rounded-md border bg-muted/30 px-3 py-2">
                    <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                      <For each={Object.entries(entry ?? {})}>
                        {([k, v]) => (
                          <>
                            <dt class="font-medium text-muted-foreground">{k}</dt>
                            <dd class="min-w-0 break-words font-mono text-foreground/90">
                              {v == null ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v)}
                            </dd>
                          </>
                        )}
                      </For>
                    </dl>
                  </li>
                )}
              </For>
            </ul>
          );
        }
        if (typeof value === "object") {
          return <span class="break-words font-mono text-xs text-foreground/80">{JSON.stringify(value)}</span>;
        }
        const str = String(value);
        if (/^https?:\/\//i.test(str.trim())) {
          return (
            <a class="break-all text-sm text-primary underline-offset-2 hover:underline" href={str.trim()} rel="noreferrer" target="_blank">
              {str}
            </a>
          );
        }
        if (FM_CHIP_KEYS.has(props.name.toLowerCase()) || looksLikeTag(str)) {
          return chips([str.trim()]);
        }
        return <span class="break-words text-sm text-foreground/90">{str}</span>;
      })()}
    </Show>
  );
}

export function Frontmatter(props: { frontmatter: Record<string, unknown> }) {
  const entries = createMemo(() =>
    Object.entries(props.frontmatter ?? {}).filter(([, value]) => value != null && value !== ""),
  );
  return (
    <Collapsible class="overflow-hidden rounded-lg border bg-card" data-testid="frontmatter">
      <CollapsibleTrigger
        class="group/fm flex w-full cursor-pointer items-center gap-2 border-b border-transparent bg-muted/40 px-4 py-2.5 text-left text-xs font-semibold text-foreground outline-none transition hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring aria-expanded:border-border"
      >
        <ChevronRight class="text-muted-foreground transition group-aria-expanded/fm:rotate-90" size={14} />
        <span>{t(() => m.reader_frontmatter())}</span>
        <span class="font-normal text-muted-foreground">({entries().length})</span>
      </CollapsibleTrigger>
      <CollapsibleContent hiddenUntilFound>
        <dl class="flex flex-col py-2">
          <For each={entries()}>
            {([key, value]) => {
              const Icon = frontmatterIcon(key);
              return (
                <div class="flex items-start gap-4 px-4 py-1.5 transition hover:bg-muted/30">
                  <dt class="flex w-32 shrink-0 items-center gap-2 pt-0.5 text-xs text-muted-foreground">
                    <Icon class="shrink-0" size={14} />
                    <span class="truncate">{key}</span>
                  </dt>
                  <dd class="min-w-0 flex-1">
                    <FrontmatterValue name={key} value={value} />
                  </dd>
                </div>
              );
            }}
          </For>
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}
