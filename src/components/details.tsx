import type { JSX } from "@solidjs/web";

import { ChevronRight } from "~/components/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "~/components/ui/collapsible";
import { cn } from "~/lib/utils";

/** Texto cru recolhido. Fechado, ele continua no documento para a busca do navegador achar. */
export function Details(props: { children: JSX.Element; class?: string; label: string }) {
  return (
    <Collapsible class={cn("text-xs text-muted-foreground", props.class)}>
      <CollapsibleTrigger class="group/details flex w-full cursor-pointer items-center gap-1 rounded-sm text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRight class="size-3 shrink-0 transition-transform group-aria-expanded/details:rotate-90" />
        {props.label}
      </CollapsibleTrigger>
      <CollapsibleContent hiddenUntilFound>{props.children}</CollapsibleContent>
    </Collapsible>
  );
}
