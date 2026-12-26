import { Show } from "solid-js";
import type { JSX } from "@solidjs/web";

// Stat strip from the overview: label, 17px value, optional muted subtitle.
// Cells share one border and divide with a hairline.

export function StatStrip(props: { children: JSX.Element }) {
  return (
    <div class="flex w-full rounded-lg border border-hairline in-[[data-action-card]]:bg-background @max-[48rem]/app:flex-col">{props.children}</div>
  );
}

/** Num cartão estreito: duas colunas, com o número junto do rótulo. */
export function CompactStats(props: { children: JSX.Element }) {
  return (
    <dl class="grid w-full grid-cols-2 gap-x-3 gap-y-1 rounded-lg border border-hairline px-3 py-2 in-[[data-action-card]]:bg-background">{props.children}</dl>
  );
}

export function CompactStat(props: { label: string; value: string | number }) {
  return (
    <div class="flex min-w-0 flex-row-reverse items-baseline justify-end gap-1.5">
      <dt class="min-w-0 text-xs wrap-anywhere text-muted-foreground">{props.label}</dt>
      <dd class="shrink-0 text-sm font-semibold tabular-nums">{props.value}</dd>
    </div>
  );
}

export function StatCell(props: { label: string; mono?: boolean; sub?: string; value: string | number }) {
  return (
    <div class="flex min-w-0 flex-1 flex-col gap-0.5 border-hairline p-4 not-last:border-r @max-[48rem]/app:not-last:border-r-0 @max-[48rem]/app:not-last:border-b">
      <span class="text-xs text-muted-foreground">{props.label}</span>
      <strong class="truncate text-[17px] font-semibold leading-[22px]">{props.value}</strong>
      <Show when={props.sub}>
        {(sub) => (
          // J4-F4/J4-F8: a legenda longa ("estimativa do que um VACUUM
          // devolveria") era cortada pelo `truncate`; quebra a linha em vez
          // de cortar.
          <span
            class={
              props.mono
                ? "break-words font-mono text-xs text-muted-foreground"
                : "break-words text-xs text-muted-foreground"
            }
          >
            {sub()}
          </span>
        )}
      </Show>
    </div>
  );
}
