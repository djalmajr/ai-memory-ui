import type { ComponentProps } from "@solidjs/web"
import { omit } from "solid-js"

import { cn } from "~/lib/utils"

export function MessageGroup(
  props: Omit<ComponentProps<"div">, "class"> & { class?: string }
) {
  return (
    <div
      {...props}
      data-slot="message-group"
      class={cn("gap-2 flex min-w-0 flex-col", props.class)}
    />
  )
}

export function Message(
  props: Omit<ComponentProps<"div">, "class"> & {
    class?: string
    align?: "start" | "end"
  }
) {
  const rest = omit(props, "class", "align")
  return (
    <div
      {...rest}
      data-slot="message"
      data-align={props.align ?? "start"}
      class={cn(
        "gap-2 text-sm group/message relative flex w-full min-w-0 data-[align=end]:flex-row-reverse",
        props.class
      )}
    />
  )
}

export function MessageAvatar(
  props: Omit<ComponentProps<"div">, "class"> & { class?: string }
) {
  return (
    <div
      {...props}
      data-slot="message-avatar"
      class={cn(
        "min-w-8 group-has-data-[slot=message-footer]/message:-translate-y-8 flex w-fit shrink-0 items-center justify-center self-end overflow-hidden rounded-full bg-muted",
        props.class
      )}
    />
  )
}

export function MessageContent(
  props: Omit<ComponentProps<"div">, "class"> & { class?: string }
) {
  return (
    <div
      {...props}
      data-slot="message-content"
      class={cn(
        "gap-2.5 group-data-[align=end]/message:*:data-slot:self-end flex w-full min-w-0 flex-col wrap-break-word",
        props.class
      )}
    />
  )
}

export function MessageHeader(
  props: Omit<ComponentProps<"div">, "class"> & { class?: string }
) {
  return (
    <div
      {...props}
      data-slot="message-header"
      class={cn(
        "px-3 text-xs font-medium text-muted-foreground group-has-data-[variant=ghost]/message:px-0 flex max-w-full min-w-0 items-center",
        props.class
      )}
    />
  )
}

export function MessageFooter(
  props: Omit<ComponentProps<"div">, "class"> & { class?: string }
) {
  return (
    <div
      {...props}
      data-slot="message-footer"
      class={cn(
        "px-3 text-xs font-medium text-muted-foreground group-has-data-[variant=ghost]/message:px-0 flex max-w-full min-w-0 items-center group-data-[align=end]/message:justify-end",
        props.class
      )}
    />
  )
}
