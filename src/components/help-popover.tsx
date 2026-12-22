import { createSignal } from "solid-js";
import type { JSX } from "@solidjs/web";

import { buttonVariants } from "~/components/ui/button";
import { CircleHelp } from "~/components/icons";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { cn } from "~/lib/utils";

// The trigger and panel keep the appliance look while the ui-sdk owns focus,
// dismissal and top-layer positioning.
export function HelpPopover(props: { label: string; children: JSX.Element }): JSX.Element {
  const [open, setOpen] = createSignal(false);
  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={props.label}
        class={cn(buttonVariants({ size: "icon-xs", variant: "ghost" }))}
        type="button"
      >
        <CircleHelp />
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={6}
        class="w-80 gap-1.5 bg-foreground px-3 py-2 text-xs text-background"
      >
        {props.children}
      </PopoverContent>
    </Popover>
  );
}
