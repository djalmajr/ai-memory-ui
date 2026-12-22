import type { ComponentProps } from "@solidjs/web"
import * as ScrollAreaPrimitive from "@ui-sdk/solid/scroll-area"

import { cn } from "~/lib/utils"

export function ScrollAreaRoot(
  props: Omit<
    ComponentProps<typeof ScrollAreaPrimitive.ScrollArea>,
    "class"
  > & {
    class?: string
  }
) {
  return (
    <ScrollAreaPrimitive.ScrollArea
      {...props}
      class={cn("relative", props.class)}
    />
  )
}

export function ScrollAreaViewport(
  props: Omit<
    ComponentProps<typeof ScrollAreaPrimitive.ScrollAreaViewport>,
    "class"
  > & {
    class?: string
  }
) {
  return (
    <ScrollAreaPrimitive.ScrollAreaViewport
      {...props}
      class={cn(
        "size-full overflow-auto overscroll-contain rounded-[inherit] outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        props.class
      )}
    />
  )
}

export function ScrollBar(
  props: Omit<
    ComponentProps<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>,
    "class"
  > & {
    class?: string
  }
) {
  return (
    <ScrollAreaPrimitive.ScrollAreaScrollbar
      {...props}
      class={cn(
        "absolute z-10 flex touch-none select-none p-0.5 opacity-0 pointer-events-none data-[visible]:opacity-100 data-[visible]:pointer-events-auto data-[orientation=horizontal]:inset-x-0 data-[orientation=horizontal]:bottom-0 data-[orientation=horizontal]:h-2.5 data-[orientation=horizontal]:flex-col data-[orientation=vertical]:inset-y-0 data-[orientation=vertical]:end-0 data-[orientation=vertical]:h-full data-[orientation=vertical]:w-2.5",
        props.class
      )}
    >
      <ScrollAreaThumb />
    </ScrollAreaPrimitive.ScrollAreaScrollbar>
  )
}

export function ScrollAreaThumb(
  props: Omit<
    ComponentProps<typeof ScrollAreaPrimitive.ScrollAreaThumb>,
    "class"
  > & {
    class?: string
  }
) {
  return (
    <ScrollAreaPrimitive.ScrollAreaThumb
      {...props}
      class={cn(
        "rounded-full relative flex-1 bg-border",
        props.class
      )}
    />
  )
}

export function ScrollAreaCorner(
  props: Omit<
    ComponentProps<typeof ScrollAreaPrimitive.ScrollAreaCorner>,
    "class"
  > & {
    class?: string
  }
) {
  return (
    <ScrollAreaPrimitive.ScrollAreaCorner
      {...props}
      class={cn("absolute right-0 bottom-0 z-10 size-2.5", props.class)}
    />
  )
}
