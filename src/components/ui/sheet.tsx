import { type ComponentProps } from "@solidjs/web"
import * as SheetPrimitive from "@ui-sdk/solid/dialog"
import { merge, omit, Show, type Component } from "solid-js"

import { cn } from "~/lib/utils"
import { Button } from "~/components/ui/button"

type SheetProps = ComponentProps<typeof SheetPrimitive.Dialog>
const Sheet: Component<SheetProps> = (props) => (
  <SheetPrimitive.Dialog {...props} />
)

type SheetContentProps = (Omit<
  ComponentProps<typeof SheetPrimitive.DialogContent>,
  "class"
> & {
  class?: string
  "data-slot"?: string
}) & {
  side?: "top" | "right" | "bottom" | "left"
  showCloseButton?: boolean
  closeLabel?: string
}
const SheetContent = (props: SheetContentProps) => {
  const others = omit(
    props,
    "children",
    "side",
    "showCloseButton",
    "closeLabel",
    "render",
    "data-slot"
  )
  const renderContent: SheetContentProps["render"] = (part, state) => {
    const attributes = merge(part, () => ({
      "data-slot": props["data-slot"] ?? "sheet-content"
    }))
    return props.render ? (
      props.render(attributes, state)
    ) : (
      <div {...attributes} />
    )
  }
  return (
    <>
      <SheetPrimitive.DialogBackdrop class="bg-black/40 backdrop-blur-sm fixed inset-0 isolate z-50" />
      <SheetPrimitive.DialogContent
        data-side={props.side ?? "right"}
        {...others}
        class={cn("fixed z-50 flex flex-col gap-4 bg-popover bg-clip-padding text-sm text-popover-foreground shadow-lg transition duration-200 ease-in-out data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b", props.class)}
        render={renderContent}
      >
        {props.children}
        <Show when={props.showCloseButton !== false}>
          <SheetPrimitive.DialogClose
            render={(partProps) => (
              <Button
                {...partProps}
                aria-label={props.closeLabel}
                variant="ghost"
                size="icon-sm"
              />
            )}
            class="absolute top-3 right-3"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
            <span class="sr-only">{props.closeLabel}</span>
          </SheetPrimitive.DialogClose>
        </Show>
      </SheetPrimitive.DialogContent>
    </>
  )
}

type SheetHeaderProps = ComponentProps<"div">
const SheetHeader = (props: SheetHeaderProps) => (
  <div
    data-slot="sheet-header"
    {...props}
    class={cn("gap-0.5 p-4 flex flex-col", props.class)}
  />
)

type SheetTitleProps = Omit<
  ComponentProps<typeof SheetPrimitive.DialogTitle>,
  "class"
> & {
  class?: string
}
const SheetTitle = (props: SheetTitleProps) => (
  <SheetPrimitive.DialogTitle
    {...props}
    class={cn("text-base font-medium text-foreground", props.class)}
  />
)

type SheetDescriptionProps = Omit<
  ComponentProps<typeof SheetPrimitive.DialogDescription>,
  "class"
> & {
  class?: string
}
const SheetDescription = (props: SheetDescriptionProps) => (
  <SheetPrimitive.DialogDescription
    {...props}
    class={cn("text-sm text-muted-foreground", props.class)}
  />
)

export { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle }
