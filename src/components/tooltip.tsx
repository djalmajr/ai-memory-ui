import type { Placement } from "@floating-ui/dom";
import type { JSX } from "@solidjs/web";
import { Show, createSignal } from "solid-js";

import {
  Tooltip as TooltipRoot,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

type TooltipSide = "top" | "right" | "bottom" | "left";

// Keep the old wrapper API, but let the ui-sdk own hover/focus timing and
// positioning. The non-focusable presentation wrapper is important: callers
// put links, buttons and badges inside it, so it must not add another Tab stop
// or a button inside a button.
export function Tooltip(props: {
  children: JSX.Element;
  class?: string;
  content?: string;
  side?: Placement;
}) {
  const side = () =>
    (props.side?.split("-")[0] ?? "top") as TooltipSide;
  const [open, setOpen] = createSignal(false);
  return (
    <Show
      when={props.content}
      fallback={<span class={cn(props.class ?? "inline-flex")}>{props.children}</span>}
    >
      <TooltipRoot delay={300} disabled={!props.content} open={open()} onOpenChange={setOpen}>
        <TooltipTrigger
          aria-label={props.content}
          class={cn(props.class ?? "inline-flex")}
          render={(part) => <span {...part} role="presentation" tabindex={-1} />}
        >
          {props.children}
        </TooltipTrigger>
        <Show when={open()}>
          <TooltipContent
            side={side()}
            class="pointer-events-none z-[80] w-max max-w-xs rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-md [&>[data-slot=tooltip-arrow]]:hidden"
          >
            {props.content}
          </TooltipContent>
        </Show>
      </TooltipRoot>
    </Show>
  );
}
