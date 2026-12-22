import type { JSX } from "@solidjs/web";
import { Show, createSignal } from "solid-js";

import { Tooltip as TooltipRoot, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

type TooltipSide = "top" | "right" | "bottom" | "left";
type TooltipAlign = "start" | "center" | "end";

// Substitui o `title` nativo. O invólucro é um `<span>` neutro: quem chama põe
// links, botões e selos aqui dentro, então ele não vira parada de Tab nem muda o
// nome do controle. A árvore é a mesma com e sem `content`: trocar a dica não
// recria os filhos nem tira o foco deles.
export function Tooltip(props: {
  children: JSX.Element;
  class?: string;
  content?: string;
  side?: TooltipSide | `${TooltipSide}-${Exclude<TooltipAlign, "center">}`;
}) {
  const side = () => (props.side?.split("-")[0] ?? "top") as TooltipSide;
  const align = () => (props.side?.split("-")[1] ?? "center") as TooltipAlign;
  const [open, setOpen] = createSignal(false);
  return (
    <TooltipRoot delay={300} open={open()} onOpenChange={(next) => setOpen(next && !!props.content)}>
      <TooltipTrigger
        class={cn(props.class ?? "inline-flex")}
        render={(part) => <span {...part} />}
      >
        {props.children}
      </TooltipTrigger>
      <Show when={open() && props.content}>
        <TooltipContent
          align={align()}
          side={side()}
          class="pointer-events-none z-[80] w-max max-w-xs rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-md [&>[data-slot=tooltip-arrow]]:hidden"
        >
          {props.content}
        </TooltipContent>
      </Show>
    </TooltipRoot>
  );
}
