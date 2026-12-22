import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "~/components/ui/dialog";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "~/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import {
  Box,
  Boxes,
  ChevronDown,
  ChevronRight,
  CornerDownLeft,
  Globe,
  Loader2,
  Search,
  X,
} from "~/components/icons";
import { For, Match, Show, Switch, createEffect, createMemo, createSignal } from "solid-js";

import { KindBadge } from "~/components/ui-bits";
import { ScrollArea } from "~/components/scroll-area";
import { Button } from "~/components/ui/button";
import { HighlightMatch } from "~/components/highlight-match";
import { paletteResultsText, pagesText, t } from "~/lib/i18n";
import type { SearchHit, WorkspaceWithProjects } from "~/lib/types";
import * as m from "~/paraglide/messages";
import { cn } from "~/lib/utils";

// Explicit search scope chosen via the cascader.
export type SearchTarget =
  | { kind: "global" }
  | { kind: "workspace"; workspace: string }
  | { kind: "project"; workspace: string; project: string };

type PaletteItem = { hit: SearchHit; value: string };

// Linha da lista de escopos: `Button` da biblioteca com texto à esquerda e altura livre.
const scopeRowClass =
  "h-auto w-full justify-start gap-2 rounded-md border-0 px-2 py-1.5 text-left font-normal whitespace-normal hover:bg-hover focus-visible:bg-hover focus-visible:ring-0 dark:hover:bg-hover";

export function CommandPalette(props: {
  loading: boolean;
  target: SearchTarget;
  workspaces: WorkspaceWithProjects[];
  onClose: () => void;
  onInput: (value: string) => void;
  onTargetChange: (target: SearchTarget) => void;
  onSelect: (hit: SearchHit) => void;
  open: boolean;
  query: string;
  results: SearchHit[];
  submitted: string;
  error?: string;
}) {
  const [scopeOpen, setScopeOpen] = createSignal(false);
  const [activeValue, setActiveValue] = createSignal<string | null>(null);

  const resultItems = createMemo<PaletteItem[]>(() => {
    const occurrences = new Map<string, number>();
    return props.results.map((hit) => {
      const base = JSON.stringify([hit.workspace, hit.project, hit.path, hit.title, hit.snippet]);
      const occurrence = occurrences.get(base) ?? 0;
      occurrences.set(base, occurrence + 1);
      return { hit, value: `${base}:${occurrence}` };
    });
  });

  createEffect(
    () => resultItems(),
    (items) => {
      setActiveValue(items[0]?.value ?? null);
    },
  );

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        overlayClass="bg-black/40 backdrop-blur-sm"
        initialFocus='[data-testid="palette-input"]'
        data-testid="command-palette"
        class="top-[14vh] flex max-h-[70vh] min-h-0 w-full max-w-2xl translate-y-0 sm:max-w-2xl flex-col overflow-hidden rounded-xl border bg-popover p-0 text-popover-foreground shadow-2xl"
      >
        <DialogTitle class="sr-only">{t(() => m.palette_ready_title())}</DialogTitle>
        <DialogDescription class="sr-only">{t(() => m.palette_ready_body())}</DialogDescription>
        <Command
          filter={false}
          loop={false}
          value={activeValue()}
          onValueChange={setActiveValue}
          query={props.query}
          onQueryChange={props.onInput}
          onAction={(value) => {
            const item = resultItems().find((entry) => entry.value === value);
            if (item) props.onSelect(item.hit);
          }}
          class="p-0"
        >
          <div class="flex items-center gap-2 border-b px-3 py-2.5">
            <SearchScopeCascader
              open={scopeOpen()}
              onOpenChange={setScopeOpen}
              target={props.target}
              workspaces={props.workspaces}
              onTargetChange={props.onTargetChange}
            />
            <Search class="shrink-0 text-muted-foreground" size={18} />
            <CommandInput
              bare
              aria-label={t(() => m.search_input_aria())}
              class="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              data-testid="palette-input"
              placeholder={t(() => m.search_placeholder())}
              onKeyDown={(event) => {
                // Por padrão, o 1º Esc só limparia o texto; aqui ele fecha.
                // Compondo texto (IME), ele só cancela a composição; o Safari a
                // sinaliza só pelo código 229.
                if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                event.stopPropagation();
                // Com a lista de escopos aberta, o Esc fecha só ela.
                if (scopeOpen()) setScopeOpen(false);
                else props.onClose();
              }}
            />
            <Show when={props.query.length > 0}>
              <Button
                aria-label={t(() => m.palette_clear_aria())}
                class="text-muted-foreground hover:bg-hover hover:text-foreground dark:hover:bg-hover"
                size="icon-xs"
                variant="ghost"
                onClick={() => props.onInput("")}
              >
                <X class="size-3.5" />
              </Button>
            </Show>
            <kbd class="hidden shrink-0 rounded border bg-muted px-1.5 py-0.5 font-mono text-[0.7rem] text-muted-foreground sm:inline-block">
              esc
            </kbd>
          </div>
          <Switch>
            <Match when={props.submitted.length === 0}>
              <PaletteHint body={t(() => m.palette_ready_body())} title={t(() => m.palette_ready_title())} />
            </Match>
            <Match when={props.loading && props.results.length === 0}>
              <div class="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
                <Loader2 class="animate-spin" size={16} />
                {t(() => m.palette_searching())}
              </div>
            </Match>
            <Match when={props.error !== undefined && props.results.length === 0}>
              <PaletteHint body={props.error ?? ""} title={t(() => m.state_error_title())} />
            </Match>
            <Match when={props.results.length === 0}>
              <CommandEmpty class="p-0">
                <PaletteHint
                  body={t(() => m.palette_no_results_body())}
                  title={t(() => m.palette_no_results_title())}
                />
              </CommandEmpty>
            </Match>
            <Match when={props.results.length > 0}>
              <CommandList class="max-h-[min(32rem,calc(70vh-7rem))] p-2">
                <For each={resultItems()}>
                  {(item) => (
                    <CommandItem
                      value={item.value}
                      label={item.hit.title}
                      class="flex w-full min-w-0 flex-col items-stretch gap-1 rounded-lg p-3 text-left outline-none transition data-highlighted:bg-selected hover:bg-hover"
                    >
                      <span class="flex min-w-0 items-center gap-2">
                        <KindBadge kind={item.hit.kind} />
                        <strong class="min-w-0 flex-1 truncate text-sm leading-tight">{item.hit.title}</strong>
                      </span>
                      <small class="truncate text-xs text-muted-foreground">
                        {item.hit.workspace}/{item.hit.project} ·{" "}
                        <HighlightMatch query={props.submitted} text={item.hit.path} />
                      </small>
                      <p class="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {renderSnippet(item.hit.snippet)}
                      </p>
                    </CommandItem>
                  )}
                </For>
              </CommandList>
            </Match>
          </Switch>
          <div class="flex items-center gap-3 border-t px-4 py-2 text-[0.7rem] text-muted-foreground">
            <span>↑↓ {t(() => m.palette_nav())}</span>
            <span class="flex items-center gap-1">
              <CornerDownLeft size={11} /> {t(() => m.palette_open())}
            </span>
            <span class="ml-auto truncate">
              {paletteResultsText(props.results.length)}
            </span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

export function PaletteHint(props: { body: string; title: string }) {
  return (
    <div class="flex min-h-32 flex-col items-center justify-center gap-1 p-6 text-center">
      <strong class="text-sm">{props.title}</strong>
      <span class="max-w-72 text-sm text-muted-foreground">{props.body}</span>
    </div>
  );
}

export function scopeTriggerLabel(target: SearchTarget): string {
  if (target.kind === "global") return t(() => m.palette_scope_global());
  if (target.kind === "workspace") return target.workspace;
  return `${target.workspace} / ${target.project}`;
}

// Search-scope picker: the same two-column cascader as the top-bar
// workspace switcher, plus an explicit "Global" row at the top. Lets the
// user pin the search to any workspace or project regardless of which
// route they're currently on.
export function SearchScopeCascader(props: {
  target: SearchTarget;
  workspaces: WorkspaceWithProjects[];
  onTargetChange: (target: SearchTarget) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalOpen, setInternalOpen] = createSignal(false);
  const [hoveredWs, setHoveredWs] = createSignal<string | null>(null);
  const open = () => props.open ?? internalOpen();
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    props.onOpenChange?.(next);
  };

  const activeWorkspace = createMemo<string>(() => {
    const hover = hoveredWs();
    if (hover && props.workspaces.some((w) => w.workspace_name === hover)) return hover;
    if (props.target.kind !== "global") {
      const target = props.target;
      if (props.workspaces.some((w) => w.workspace_name === target.workspace)) return target.workspace;
    }
    return props.workspaces[0]?.workspace_name ?? "";
  });

  const activeProjects = createMemo(
    () => props.workspaces.find((w) => w.workspace_name === activeWorkspace())?.projects ?? [],
  );

  function pick(target: SearchTarget) {
    setOpen(false);
    props.onTargetChange(target);
  }

  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={t(() => m.palette_scope_aria())}
        class="flex h-8 shrink-0 items-center gap-1.5 rounded-md border bg-card px-2.5 text-xs font-medium outline-none transition hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="search-scope-cascader"
        type="button"
      >
        <Show
          fallback={<Globe class="shrink-0 text-primary" size={13} />}
          when={props.target.kind !== "global"}
        >
          <Boxes class="shrink-0 text-primary" size={13} />
        </Show>
        <span class="max-w-[14rem] truncate">{scopeTriggerLabel(props.target)}</span>
        <ChevronDown class="text-muted-foreground" size={13} />
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={4}
        class="z-[60] mt-1 w-[min(28rem,calc(100vw-1rem))] overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-xl outline-none"
        data-testid="search-scope-cascader-content"
      >
        <Button
          class={cn(
            scopeRowClass,
            "rounded-none border-b border-border px-3 py-2",
            props.target.kind === "global" && "bg-active-item text-foreground",
          )}
          variant="ghost"
          onClick={() => pick({ kind: "global" })}
        >
          <Globe class="size-[15px] shrink-0 text-primary" />
          <span class="flex-1 font-medium">{t(() => m.palette_scope_global())}</span>
          <small class="text-xs text-muted-foreground">{t(() => m.palette_scope_global_hint())}</small>
        </Button>
        <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] divide-x">
          <ScrollArea class="max-h-72 p-1">
            <For each={props.workspaces}>
              {(ws) => (
                <Button
                  class={cn(
                    scopeRowClass,
                    props.target.kind === "workspace" && props.target.workspace === ws.workspace_name
                      ? "bg-selected text-primary hover:text-primary"
                      : activeWorkspace() === ws.workspace_name && "bg-hover",
                  )}
                  variant="ghost"
                  onMouseEnter={() => setHoveredWs(ws.workspace_name)}
                  onClick={() => pick({ kind: "workspace", workspace: ws.workspace_name })}
                >
                  <Boxes class="size-[15px] shrink-0 text-primary" />
                  <span class="flex min-w-0 flex-1 flex-col">
                    <strong class="truncate text-sm font-medium leading-tight">{ws.workspace_name}</strong>
                    <small class="truncate text-xs text-muted-foreground">
                      {t(() => m.home_ws_meta({ docs: ws.page_count, projects: ws.project_count }))}
                    </small>
                  </span>
                  <Show when={ws.projects.length > 0}>
                    <ChevronRight class="size-3.5 shrink-0 text-muted-foreground" />
                  </Show>
                </Button>
              )}
            </For>
          </ScrollArea>
          <ScrollArea class="max-h-72 p-1">
            <Show
              fallback={
                <p class="px-3 py-6 text-center text-xs text-muted-foreground">
                  {t(() => m.cascader_no_projects())}
                </p>
              }
              when={activeProjects().length > 0}
            >
              <For each={activeProjects()}>
                {(project) => (
                  <Button
                    class={cn(
                      scopeRowClass,
                      props.target.kind === "project" &&
                        props.target.workspace === project.workspace_name &&
                        props.target.project === project.project_name &&
                        "bg-selected text-primary hover:text-primary",
                    )}
                    variant="ghost"
                    onClick={() => pick({ kind: "project", workspace: project.workspace_name, project: project.project_name })}
                  >
                    <Box class="size-[15px] shrink-0 text-primary" />
                    <span class="flex min-w-0 flex-1 flex-col">
                      <strong class="truncate text-sm font-medium leading-tight">{project.project_name}</strong>
                      <small class="truncate text-xs text-muted-foreground">
                        {pagesText(project.page_count)}
                      </small>
                    </span>
                  </Button>
                )}
              </For>
            </Show>
          </ScrollArea>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function renderSnippet(snippet: string) {
  return snippet
    .replaceAll("</mark>", "<mark>")
    .split("<mark>")
    .map((part, index) =>
      index % 2 === 1 ? (
        <mark class="rounded-sm bg-primary/20 px-0.5 text-inherit" data-index={index}>
          {part}
        </mark>
      ) : (
        <span data-index={index}>{part}</span>
      ),
    );
}
