import { AlertTriangle, ChevronRight } from "~/components/icons";
import type { JSX } from "@solidjs/web";
import { Match, Switch, createSignal } from "solid-js";

import { Badge } from "~/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import {
  Empty,
  EmptyDescription,
  EmptyTitle,
} from "~/components/ui/empty";
import { Skeleton } from "~/components/ui/skeleton";
import { engineErrorText } from "~/lib/engine-errors";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

export interface QueryState<T> {
  data: T | undefined;
  error: Error | null;
  isError: boolean;
  isFetching: boolean;
  isPending: boolean;
}

export function CollapsibleSection(props: {
  children: JSX.Element;
  defaultOpen?: boolean;
  icon: JSX.Element;
  title: string;
}) {
  const [open, setOpen] = createSignal(props.defaultOpen ?? true);
  return (
    <Collapsible
      defaultOpen={props.defaultOpen ?? true}
      onOpenChange={(next) => setOpen(next)}
      class="flex flex-col"
    >
      <CollapsibleTrigger class="flex items-center justify-between gap-2 px-4 py-3 text-left text-sm font-semibold outline-none transition hover:bg-hover focus-visible:bg-hover">
        <span class="flex min-w-0 items-center gap-2">
          {props.icon}
          <span class="truncate">{props.title}</span>
        </span>
        <ChevronRight
          class={cn("shrink-0 text-muted-foreground transition-transform", open() && "rotate-90")}
          size={14}
        />
      </CollapsibleTrigger>
      <CollapsibleContent class="px-4 pb-4">
        {props.children}
      </CollapsibleContent>
    </Collapsible>
  );
}

export function QueryBoundary<T>(props: { children: JSX.Element; query: QueryState<T> }) {
  const hasData = () => {
    if (props.query.isPending || props.query.isError) {
      return false;
    }
    return props.query.data !== undefined;
  };
  return (
    <Switch>
      <Match when={props.query.isError && !hasData()}>
        <div class="flex min-h-32 items-center justify-center gap-2 p-4 text-sm text-destructive" role="alert">
          <AlertTriangle size={18} />
          <span>
            {/* B-F6: a recusa do engine sai localizada; o fallback fica no
                catálogo (antes: "Request failed" fixo em inglês). */}
            {props.query.error
              ? engineErrorText(props.query.error)
              : t(() => m.state_error_title())}
          </span>
        </div>
      </Match>
      <Match when={props.query.isPending && !hasData()}>
        <div class="flex min-h-32 flex-col justify-center gap-3 p-4">
          <Skeleton class="h-4 w-3/4 rounded-md" />
          <Skeleton class="h-4 w-1/2 rounded-md" />
          <Skeleton class="h-20 w-full rounded-md" />
        </div>
      </Match>
      <Match when={true}>{props.children}</Match>
    </Switch>
  );
}

export function EmptyState(props: { body: string; title: string }) {
  return (
    <Empty class="min-h-32 gap-1 rounded-none border-0 p-0 flex-none text-wrap">
      <EmptyTitle class="text-sm font-bold tracking-normal">{props.title}</EmptyTitle>
      <EmptyDescription class="max-w-64 text-sm leading-5">
        {props.body}
      </EmptyDescription>
    </Empty>
  );
}

// Chip discreto e uniforme — base compartilhada por kind/tier/pinned: o
// `Badge` do design system em caixa baixa.
export function Chip(props: { children: JSX.Element; class?: string }) {
  return (
    <Badge class={cn("lowercase", props.class)} variant="secondary">
      {props.children}
    </Badge>
  );
}

// Badge por kind — tons de status do appliance (fundo a 10% + texto forte).
export function KindBadge(props: { kind: string }) {
  const variant = () => {
    switch (props.kind.toLowerCase()) {
      case "rule":
        return "success" as const;
      case "decision":
        return "warning" as const;
      case "gotcha":
        return "error" as const;
      default:
        return "secondary" as const;
    }
  };
  return (
    <Badge class="lowercase" variant={variant()}>
      {props.kind}
    </Badge>
  );
}
