import { createSignal } from "solid-js";
import type { JSX } from "@solidjs/web";

import { buttonVariants } from "~/components/ui/button";
import { CircleHelp } from "~/components/icons";
import {
  Content as PopoverContent,
  Portal as PopoverPortal,
  Root as PopoverRoot,
  Trigger as PopoverTrigger,
} from "~/components/popover";
import { cn } from "~/lib/utils";

// Botões "Sobre…" (r7-F10, r7-F11, J1-F9) viram popover: abre por clique e
// por Enter (o gatilho é um `<button>` nativo), fecha com Esc e com clique
// fora, e devolve o foco ao gatilho ao fechar — tudo que o tooltip de
// hover/focus antigo não fazia. O painel é portaled e posicionado pelo
// floating-ui, então não cobre nem engole o clique do controle vizinho
// (o tooltip antigo ficava `absolute` sobre a toolbar e interceptava o
// botão Período em /activity).

export function HelpPopover(props: { label: string; children: JSX.Element }): JSX.Element {
  const [open, setOpen] = createSignal(false);
  return (
    <PopoverRoot gutter={6} onOpenChange={setOpen} open={open()} placement="bottom-start">
      <PopoverTrigger
        aria-label={props.label}
        class={cn(buttonVariants({ size: "icon-xs", variant: "ghost" }))}
        type="button"
      >
        <CircleHelp />
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent class="w-80 gap-1.5 bg-foreground px-3 py-2 text-xs text-background">
          {props.children}
        </PopoverContent>
      </PopoverPortal>
    </PopoverRoot>
  );
}