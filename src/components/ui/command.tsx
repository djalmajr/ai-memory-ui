// Inline SVG icons from Lucide (https://lucide.dev), ISC License, Copyright (c) Lucide Icons and Contributors.
import type { ComponentProps, JSX } from "@solidjs/web"
import * as CommandPrimitive from "@ui-sdk/solid/command"
import { omit } from "solid-js"

import { cn } from "~/lib/utils"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from "~/components/ui/dialog"
import { InputGroup, InputGroupAddon } from "~/components/ui/input-group"
const Command = (
  props: Omit<
    ComponentProps<typeof CommandPrimitive.Command>,
    "class" | "children"
  > & {
    class?: string
    children?: JSX.Element
  }
) => (
  <CommandPrimitive.Command
    {...props}
    class={cn(
      "rounded-xl! bg-popover p-1 text-popover-foreground flex size-full flex-col overflow-hidden",
      props.class
    )}
  />
)
const CommandInput = (
  props: Omit<
    ComponentProps<typeof CommandPrimitive.CommandInput>,
    "class" | "children"
  > & {
    class?: string
    children?: JSX.Element
    bare?: boolean
  }
) => {
  const others = omit(props, "class", "children", "bare")
  if (props.bare) {
    return (
      <CommandPrimitive.CommandInput
        {...others}
        class={cn(
          "w-full text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
          props.class
        )}
      />
    )
  }
  return (
    <div data-ui="command-input-wrapper" class="p-1 pb-0">
      <InputGroup class="h-8! rounded-lg! border-input/30 bg-input/30 shadow-none! *:data-[slot=input-group-addon]:pl-2!">
        <CommandPrimitive.CommandInput
          aria-label="Search commands"
          data-ui="input-group-control"
          {...others}
          class={cn(
            "w-full text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
            props.class
          )}
        />
        <InputGroupAddon>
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
            data-ui="command-input-icon"
            class="size-4 shrink-0 opacity-50"
          >
            <path d="m21 21-4.34-4.34" />
            <circle cx="11" cy="11" r="8" />
          </svg>
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}
const CommandList = (
  props: Omit<
    ComponentProps<typeof CommandPrimitive.CommandList>,
    "class" | "children"
  > & {
    class?: string
    children?: JSX.Element
  }
) => (
  <CommandPrimitive.CommandList
    {...props}
    class={cn("no-scrollbar max-h-72 scroll-py-1 outline-none overflow-x-hidden overflow-y-auto", props.class)}
  />
)
const CommandEmpty = (
  props: Omit<
    ComponentProps<typeof CommandPrimitive.CommandEmpty>,
    "class" | "children"
  > & {
    class?: string
    children?: JSX.Element
  }
) => (
  <CommandPrimitive.CommandEmpty
    {...props}
    class={cn("py-6 text-center text-sm empty:hidden", props.class)}
  />
)
const CommandGroup = (
  props: Omit<
    ComponentProps<typeof CommandPrimitive.CommandGroup>,
    "class" | "children"
  > & {
    class?: string
    children?: JSX.Element
  }
) => (
  <CommandPrimitive.CommandGroup
    {...props}
    class={cn("overflow-hidden p-1 text-foreground [&_*]:data-[slot=command-group-label]:px-2 [&_*]:data-[slot=command-group-label]:py-1.5 [&_*]:data-[slot=command-group-label]:text-xs [&_*]:data-[slot=command-group-label]:font-medium [&_*]:data-[slot=command-group-label]:text-muted-foreground", props.class)}
  />
)
const CommandGroupLabel = CommandPrimitive.CommandGroupLabel
const CommandSeparator = (
  props: Omit<
    ComponentProps<typeof CommandPrimitive.CommandSeparator>,
    "class" | "children"
  > & {
    class?: string
    children?: JSX.Element
  }
) => (
  <CommandPrimitive.CommandSeparator
    {...props}
    class={cn("-mx-1 h-px bg-border", props.class)}
  />
)
const CommandShortcut = (
  props: Omit<
    ComponentProps<typeof CommandPrimitive.CommandShortcut>,
    "class" | "children"
  > & {
    class?: string
    children?: JSX.Element
  }
) => (
  <CommandPrimitive.CommandShortcut
    {...props}
    class={cn("ml-auto text-xs tracking-widest text-muted-foreground group-data-highlighted/command-item:text-foreground", props.class)}
  />
)
const CommandItem = (
  props: Omit<
    ComponentProps<typeof CommandPrimitive.CommandItem>,
    "class" | "children"
  > & {
    class?: string
    children?: JSX.Element
  }
) => (
  <CommandPrimitive.CommandItem
    {...props}
    class={cn(
      "relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none in-data-[slot=dialog-content]:rounded-lg! data-highlighted:bg-muted data-highlighted:text-foreground [&_svg:not([class*='size-'])]:size-4 data-highlighted:*:[svg]:text-foreground group/command-item relative flex cursor-default items-center outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50",
      props.class
    )}
  />
)
const CommandItemLabel = CommandPrimitive.CommandItemText
const CommandItemDescription = (props: ComponentProps<"span">) => (
  <span {...props} />
)
type CommandDialogProps = ComponentProps<typeof Dialog> & {
  class?: string
  title?: string
  description?: string
  showCloseButton?: boolean
}
const CommandDialog = (props: CommandDialogProps) => {
  const rest = omit(
    props,
    "class",
    "title",
    "description",
    "showCloseButton",
    "children"
  )
  return (
    <Dialog {...rest}>
      <DialogContent
        class={cn(
          "rounded-xl! top-1/3 translate-y-0 overflow-hidden p-0",
          props.class
        )}
        showCloseButton={props.showCloseButton ?? false}
      >
        <DialogHeader class="sr-only">
          <DialogTitle>{props.title ?? "Command Palette"}</DialogTitle>
          <DialogDescription>
            {props.description ?? "Search for a command to run..."}
          </DialogDescription>
        </DialogHeader>
        {props.children}
      </DialogContent>
    </Dialog>
  )
}
export {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandSeparator,
  CommandShortcut,
  CommandItem,
  CommandItemLabel,
  CommandItemDescription,
  CommandDialog
}
