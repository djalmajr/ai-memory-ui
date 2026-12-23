import { render as solidRender, type JSX } from "@solidjs/web";
import { getOwner, onSettled, runWithOwner } from "solid-js";

import { cn } from "~/lib/utils";
import {
  ScrollAreaCorner,
  ScrollAreaRoot,
  ScrollAreaViewport,
  ScrollBar,
} from "~/components/ui/scroll-area";

const viewportClass =
  "w-full overflow-auto overscroll-contain rounded-[inherit] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

export function ScrollArea(props: {
  children?: JSX.Element;
  class?: string;
  /** Fill a definite-height parent (`flex-1 min-h-0`, `h-dvh`) and scroll inside it. */
  fill?: boolean;
  tabIndex?: number;
  /** Extra classes for the scrolling element itself. */
  viewportClass?: string;
  viewportRef?: (el: HTMLDivElement | null) => void;
}) {
  onSettled(() => () => props.viewportRef?.(null));

  return (
    <ScrollAreaRoot
      class={cn("relative", props.fill && "min-h-0", props.fill && props.class)}
    >
      <ScrollAreaViewport
        ref={(el) => props.viewportRef?.(el)}
        class={cn(viewportClass, props.fill ? "absolute inset-0" : props.class, props.viewportClass)}
        tabindex={props.tabIndex ?? 0}
      >
        {/* Sem `ScrollAreaContent`: com barra horizontal ele aplica `min-width:
            fit-content`, e a largura de uma tabela larga vaza para a página. A
            biblioteca também mede os filhos diretos do viewport. */}
        {props.children}
      </ScrollAreaViewport>
      <ScrollBar />
      <ScrollBar orientation="horizontal" />
      <ScrollAreaCorner />
    </ScrollAreaRoot>
  );
}

/** Wrap markdown `pre` / `table` nodes in the same Solid UI scroll area. */
export function bindProseScrollAreas(root: HTMLElement): () => void {
  const owner = getOwner();
  const cleanups: Array<() => void> = [];
  let disposed = false;
  queueMicrotask(() => {
    if (disposed) return;
    runWithOwner(owner, () => {
      for (const node of Array.from(root.querySelectorAll("pre, table"))) {
        if (!(node instanceof HTMLElement)) continue;
        const existing = node.closest<HTMLElement>("[data-slot='scroll-area']");
        if (existing && (existing === root || root.contains(existing))) continue;

        const host = document.createElement("div");
        root.appendChild(host);
        const placeholder = document.createElement("div");
        const dispose = solidRender(
          () => <ScrollArea>{placeholder}</ScrollArea>,
          host,
        );
        const frame = host.querySelector<HTMLElement>("[data-slot='scroll-area']");
        if (!frame) {
          dispose();
          host.remove();
          continue;
        }
        frame.classList.add("max-w-full");
        node.replaceWith(frame);
        placeholder.replaceWith(node);
        host.remove();
        cleanups.push(() => {
          if (frame.isConnected && frame.contains(node)) frame.replaceWith(node);
          dispose();
        });
      }
    });
  });
  return () => {
    disposed = true;
    for (const cleanup of cleanups.splice(0)) cleanup();
  };
}
