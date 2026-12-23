import {
  Check,
  ChevronRight,
  CircleHelp,
  Clock3,
  FileText,
  History,
  ShieldCheck,
} from "~/components/icons";
import { For, Show, createSignal } from "solid-js";

import { StatCell, StatStrip } from "~/components/stat-strip";
import { CopyButton } from "~/components/copy-button";
import { Button } from "~/components/ui/button";
import { KindBadge } from "~/components/ui-bits";
import { formatDateShort, formatRelative } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import type {
  BriefingSnapshot,
  HealthPage,
  MemoryHealth,
  PageSummary,
  WorkspaceHandoff,
  WorkspaceOverview,
} from "~/lib/types";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

export function ProjectOverviewBody(props: {
  briefing: BriefingSnapshot | null;
  overview: WorkspaceOverview | null;
  onOpenDoc: (path: string) => void;
  recent: PageSummary[];
}) {
  // Project overview (when available) carry a project-scoped briefing; fall back
  // to the standalone briefing query that also feeds the documents inspector.
  const briefing = () => props.overview?.briefing ?? props.briefing;
  return (
    <div class="flex flex-col gap-6">
      <Show when={props.overview?.handoff}>{(h) => <HandoffCard handoff={h()} />}</Show>
      <div class="grid grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)] gap-5 @max-[64rem]/app:grid-cols-1">
        <section class="min-w-0 rounded-lg border bg-card p-1.5">
          <div class="mb-1 flex items-center gap-2 px-2 pt-1.5 text-sm font-semibold">
            <Clock3 class="text-muted-foreground" size={15} />
            {t(() => m.inspector_recent())}
          </div>
          <div class="flex flex-col">
            <For each={props.recent}>
              {(item) => (
                <Button
                  class="h-auto w-full justify-start gap-2 rounded-md border-0 p-2 font-normal whitespace-normal text-left outline-none transition hover:bg-hover dark:hover:bg-hover"
                  variant="ghost"
                  type="button"
                  onClick={() => props.onOpenDoc(item.path)}
                >
                  <FileText class="size-[15px] shrink-0 text-muted-foreground" size={15} />
                  <span class="flex min-w-0 flex-1 flex-col">
                    <strong class="truncate text-sm font-medium leading-tight">{item.title}</strong>
                    <small class="truncate text-xs text-muted-foreground">{item.path}</small>
                  </span>
                  <Show when={item.kind && item.kind.toLowerCase() !== "note"}>
                    <KindBadge kind={item.kind} />
                  </Show>
                  <small class="shrink-0 text-xs text-muted-foreground">{formatDateShort(item.updated_at)}</small>
                </Button>
              )}
            </For>
          </div>
        </section>
        <aside class="flex min-w-0 flex-col gap-4">
          <div class="rounded-lg border bg-card p-4">
            <div class="mb-3 flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck class="text-muted-foreground" size={15} />
              {t(() => m.inspector_briefing())}
            </div>
            <Show
              fallback={<small class="text-xs text-muted-foreground">{t(() => m.palette_searching())}</small>}
              when={briefing()}
            >
              {/* o handoff já aparece no card do topo quando há overview; evita duplicar o aviso */}
              {(snapshot) => <BriefingView briefing={snapshot()} hidePendingHandoff={Boolean(props.overview?.handoff)} />}
            </Show>
          </div>
          <Show when={props.overview?.health}>
            {(health) => <HealthCard health={health()} onOpenDoc={(_project, path) => props.onOpenDoc(path)} />}
          </Show>
        </aside>
      </div>
    </div>
  );
}

export function HealthRow(props: {
  label: string;
  value: number;
  pages?: HealthPage[];
  onOpenDoc?: (project: string, path: string) => void;
}) {
  const [open, setOpen] = createSignal(false);
  const expandable = () => (props.pages?.length ?? 0) > 0;
  return (
    <div>
      <Button
        class="h-auto w-full justify-between gap-2 rounded-none border-0 p-0 font-normal whitespace-normal text-left outline-none hover:bg-transparent dark:hover:bg-transparent"
        variant="ghost"
        disabled={!expandable()}
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <span class="flex items-center gap-1 text-muted-foreground">
          <ChevronRight
            class={cn("size-[13px] transition", expandable() ? "opacity-100" : "opacity-0", open() && "rotate-90")}
            size={13}
          />
          {props.label}
        </span>
        <span
          class={cn(
            "grid min-w-6 place-items-center rounded-full px-1.5 text-xs font-semibold",
            props.value > 0 ? "bg-warning text-warning-foreground" : "bg-muted text-muted-foreground",
          )}
        >
          {props.value}
        </span>
      </Button>
      <Show when={open() && expandable()}>
        <ul class="mt-1.5 flex flex-col gap-0.5 border-l pl-3" data-testid="health-detail">
          <For each={props.pages}>
            {(item) => (
              <li>
                <Button
                  class="h-auto w-full justify-start gap-2 rounded-md border-0 p-1 font-normal whitespace-normal text-left text-xs outline-none transition hover:bg-hover dark:hover:bg-hover"
                  variant="ghost"
                  onClick={() => props.onOpenDoc?.(item.project, item.path)}
                  type="button"
                >
                  <KindBadge kind={item.kind} />
                  <span class="min-w-0 truncate">{item.title}</span>
                  <span class="ml-auto shrink-0 truncate text-[10px] text-muted-foreground/70">
                    {item.project}
                  </span>
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  );
}

export function HandoffCard(props: { handoff: WorkspaceHandoff }) {
  const copyText = () => {
    const h = props.handoff;
    return `${h.summary}\n\n${t(() => m.ws_handoff_questions())}:\n- ${h.open_questions.join("\n- ")}\n\n${t(() => m.ws_handoff_next())}:\n- ${h.next_steps.join("\n- ")}`;
  };
  return (
    <section class="rounded-xl border border-primary/30 bg-accent/40 p-5" data-testid="handoff-card">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <History class="shrink-0 text-primary" size={20} />
          <div>
            <h2 class="text-base font-semibold">{t(() => m.ws_handoff_title())}</h2>
            <p class="text-xs text-muted-foreground">
              handoff · {props.handoff.agent} · {formatRelative(props.handoff.at)} · {props.handoff.project}
            </p>
          </div>
        </div>
        <CopyButton
          copiedLabel={t(() => m.help_copied())}
          errorLabel={t(() => m.copy_failed())}
          label={t(() => m.ws_handoff_copy())}
          size="sm"
          text={copyText}
        />
      </div>
      <p class="mt-3 text-sm">{props.handoff.summary}</p>
      <div class="mt-4 grid grid-cols-2 gap-5 @max-[40rem]/app:grid-cols-1">
        <div class="flex flex-col gap-2">
          <h3 class="text-xs font-bold uppercase text-muted-foreground">
            {t(() => m.ws_handoff_questions())}
          </h3>
          <For each={props.handoff.open_questions}>
            {(q) => (
              <span class="flex items-start gap-2 text-sm">
                <CircleHelp class="mt-0.5 shrink-0 text-muted-foreground" size={14} /> {q}
              </span>
            )}
          </For>
        </div>
        <div class="flex flex-col gap-2">
          <h3 class="text-xs font-bold uppercase text-muted-foreground">{t(() => m.ws_handoff_next())}</h3>
          <For each={props.handoff.next_steps}>
            {(s) => (
              <span class="flex items-start gap-2 text-sm">
                <Check class="mt-0.5 shrink-0 text-primary" size={14} /> {s}
              </span>
            )}
          </For>
        </div>
      </div>
      <p class="mt-4 text-xs text-muted-foreground">{t(() => m.ws_handoff_note())}</p>
    </section>
  );
}

function HealthCard(props: { health: MemoryHealth; onOpenDoc: (project: string, path: string) => void }) {
  return (
    <div class="rounded-lg border bg-card p-4" data-testid="health-card">
      <div class="mb-3.5 flex items-center gap-2 text-sm font-semibold">
        <ShieldCheck class="text-muted-foreground" size={15} />
        {t(() => m.ws_health_title())}
      </div>
      <div class="flex flex-col gap-2 text-sm">
        <HealthRow
          label={t(() => m.health_stale())}
          onOpenDoc={props.onOpenDoc}
          pages={props.health.stale_pages}
          value={props.health.stale}
        />
        <HealthRow
          label={t(() => m.health_duplicates())}
          onOpenDoc={props.onOpenDoc}
          pages={props.health.duplicate_pages}
          value={props.health.duplicates}
        />
        <HealthRow label={t(() => m.health_contradictions())} value={props.health.contradictions} />
        <HealthRow
          label={t(() => m.health_orphans())}
          onOpenDoc={props.onOpenDoc}
          pages={props.health.orphan_pages}
          value={props.health.orphans}
        />
      </div>
      <p class="mt-3 text-xs text-muted-foreground">
        {">_ "}
        {t(() => m.health_audit())}
      </p>
    </div>
  );
}

function BriefingView(props: { briefing: BriefingSnapshot; hidePendingHandoff?: boolean }) {
  return (
    <div class="flex flex-col gap-4" data-testid="briefing">
      <StatStrip>
        <StatCell label={t(() => m.briefing_latest())} value={props.briefing.counts.pages_latest} />
        <StatCell label={t(() => m.briefing_versions())} value={props.briefing.counts.pages_all} />
        <StatCell label={t(() => m.briefing_sessions())} value={props.briefing.counts.sessions} />
      </StatStrip>
      <StatStrip>
        <StatCell label={t(() => m.briefing_observations())} value={props.briefing.counts.observations} />
        <StatCell label={t(() => m.briefing_pages_7d())} value={props.briefing.activity_7d.pages_updated} />
        <StatCell label={t(() => m.briefing_pages_30d())} value={props.briefing.activity_30d.pages_updated} />
      </StatStrip>
      <Show when={!props.hidePendingHandoff && props.briefing.pending_handoff_count > 0}>
        <div class="flex items-center gap-2 rounded-lg border border-warning bg-warning/15 p-2.5 text-xs text-warning-foreground">
          <Clock3 size={14} />
          <span>
            {props.briefing.pending_handoff_count === 1
              ? t(() => m.briefing_pending_handoff({ count: props.briefing.pending_handoff_count }))
              : t(() => m.briefing_pending_handoffs({ count: props.briefing.pending_handoff_count }))}
          </span>
        </div>
      </Show>
      <Show when={props.briefing.last_observation_at}>
        {(at) => (
          <small class="text-xs text-muted-foreground">
            {t(() => m.briefing_last_observation({ date: formatDateShort(at()) }))}
          </small>
        )}
      </Show>
      <div class="flex flex-col gap-2">
        <Show
          fallback={<small class="text-muted-foreground">{t(() => m.briefing_no_rules())}</small>}
          when={props.briefing.rules.length > 0}
        >
          <div class="text-xs font-bold uppercase text-muted-foreground">{t(() => m.briefing_rules())}</div>
          <For each={props.briefing.rules}>
            {(rule) => (
              <div class="rounded-lg border bg-muted/40 p-3">
                <strong class="block truncate text-sm">{rule.title}</strong>
                <small class="block truncate text-xs text-muted-foreground">{rule.path}</small>
              </div>
            )}
          </For>
        </Show>
      </div>
    </div>
  );
}
