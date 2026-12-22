import { dynamic, type ComponentProps, type JSX } from "@solidjs/web"
import { cva, type VariantProps } from "class-variance-authority"
import { isStatic, omit } from "solid-js"

import { cn } from "~/lib/utils"

const bubbleVariants = cva(
  "max-w-[80%] gap-1 group-data-[align=end]/message:self-end data-[align=end]:self-end data-[variant=ghost]:max-w-full group/bubble relative flex w-fit min-w-0 flex-col",
  {
    variants: {
      variant: {
        default: "*:data-[slot=bubble-content]:bg-primary *:data-[slot=bubble-content]:text-primary-foreground [&>[data-slot=bubble-content]:is(button,a):hover]:bg-primary/80",
        secondary: "*:data-[slot=bubble-content]:bg-secondary *:data-[slot=bubble-content]:text-secondary-foreground [&>[data-slot=bubble-content]:is(button,a):hover]:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]",
        muted: "*:data-[slot=bubble-content]:bg-muted [&>[data-slot=bubble-content]:is(button,a):hover]:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_5%)]",
        tinted: "*:data-[slot=bubble-content]:bg-[oklch(from_var(--primary)_0.93_calc(c*0.4)_h)] *:data-[slot=bubble-content]:text-foreground dark:*:data-[slot=bubble-content]:bg-[oklch(from_var(--primary)_0.3_calc(c*0.4)_h)] [&>[data-slot=bubble-content]:is(button,a):hover]:bg-[oklch(from_var(--primary)_0.88_calc(c*0.5)_h)] dark:[&>[data-slot=bubble-content]:is(button,a):hover]:bg-[oklch(from_var(--primary)_0.35_calc(c*0.5)_h)]",
        outline: "*:data-[slot=bubble-content]:border-border *:data-[slot=bubble-content]:bg-background [&>[data-slot=bubble-content]:is(button,a):hover]:bg-muted [&>[data-slot=bubble-content]:is(button,a):hover]:text-foreground dark:[&>[data-slot=bubble-content]:is(button,a):hover]:bg-input/30",
        ghost: "border-none *:data-[slot=bubble-content]:rounded-none *:data-[slot=bubble-content]:bg-transparent *:data-[slot=bubble-content]:p-0 [&>[data-slot=bubble-content]:is(button,a):hover]:bg-muted [&>[data-slot=bubble-content]:is(button,a):hover]:text-foreground dark:[&>[data-slot=bubble-content]:is(button,a):hover]:bg-muted/50",
        destructive: "*:data-[slot=bubble-content]:bg-destructive/10 *:data-[slot=bubble-content]:text-destructive dark:*:data-[slot=bubble-content]:bg-destructive/20 [&>[data-slot=bubble-content]:is(button,a):hover]:bg-destructive/20 dark:[&>[data-slot=bubble-content]:is(button,a):hover]:bg-destructive/30"
      }
    },
    defaultVariants: {
      variant: "default"
    }
  }
)

const bubbleReactionsVariants = cva(
  "shrink-0 gap-1 rounded-full bg-muted px-1.5 py-0.5 text-sm ring-3 ring-card has-[button]:p-0 absolute z-10 flex w-fit items-center justify-center",
  {
    variants: {
      side: {
        top: "top-0 -translate-y-3/4",
        bottom: "bottom-0 translate-y-3/4"
      },
      align: {
        start: "left-3",
        end: "right-3"
      }
    },
    defaultVariants: {
      side: "bottom",
      align: "end"
    }
  }
)

export function BubbleGroup(
  props: Omit<ComponentProps<"div">, "class"> & { class?: string }
) {
  return (
    <div
      {...props}
      data-slot="bubble-group"
      class={cn("gap-2 flex min-w-0 flex-col", props.class)}
    />
  )
}

export function Bubble(
  props: Omit<ComponentProps<"div">, "class"> & {
    class?: string
    align?: "start" | "end"
    variant?: VariantProps<typeof bubbleVariants>["variant"]
  }
) {
  const rest = omit(props, "class", "align", "variant")
  return (
    <div
      {...rest}
      data-slot="bubble"
      data-align={props.align ?? "start"}
      data-variant={props.variant ?? "default"}
      class={cn(
        bubbleVariants({ variant: props.variant ?? "default" }),
        props.class
      )}
    />
  )
}

export function BubbleContent(
  props: ComponentProps<"div"> & {
    render?: (
      props: Record<string, unknown> & { class: string; children?: JSX.Element }
    ) => JSX.Element
  }
) {
  const Comp = dynamic(() => props.render ?? "div", {
    static: isStatic(props, "render")
  })
  const rest = omit(props, "class", "render")
  return (
    <Comp
      data-slot="bubble-content"
      class={cn(
        "rounded-xl border border-transparent px-3 py-2 text-sm leading-relaxed group-data-[align=end]/bubble:self-end [button,a]:outline-none [button,a]:focus-visible:border-ring [button,a]:focus-visible:ring-3 [button,a]:focus-visible:ring-ring/50 w-fit max-w-full min-w-0 overflow-hidden wrap-break-word",
        props.class
      )}
      {...rest}
    />
  )
}

export function BubbleReactions(
  props: Omit<ComponentProps<"div">, "class"> & {
    class?: string
    side?: "top" | "bottom"
    align?: "start" | "end"
  }
) {
  const rest = omit(props, "class", "side", "align")
  return (
    <div
      {...rest}
      data-slot="bubble-reactions"
      data-side={props.side ?? "bottom"}
      data-align={props.align ?? "end"}
      class={cn(
        bubbleReactionsVariants({
          side: props.side ?? "bottom",
          align: props.align ?? "end"
        }),
        props.class
      )}
    />
  )
}
