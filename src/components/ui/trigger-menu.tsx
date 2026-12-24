import type { ComponentProps } from "@solidjs/web"
import * as TriggerMenuPrimitive from "@ui-sdk/solid/trigger-menu"

import { cn } from "~/lib/utils"

const TriggerMenu = TriggerMenuPrimitive.TriggerMenu
const TriggerMenuList = TriggerMenuPrimitive.TriggerMenuList
const TriggerMenuGroup = TriggerMenuPrimitive.TriggerMenuGroup
const TriggerMenuEmpty = TriggerMenuPrimitive.TriggerMenuEmpty
const TriggerMenuStatus = TriggerMenuPrimitive.TriggerMenuStatus

type WithClass<T> = Omit<T, "class"> & { class?: string }

const TriggerMenuContent = (
  props: WithClass<ComponentProps<typeof TriggerMenuPrimitive.TriggerMenuContent>>
) => (
  <TriggerMenuPrimitive.TriggerMenuContent
    {...props}
    class={cn(
      "rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-ending-style:animate-out data-ending-style:fade-out-0 data-open:animate-in data-open:fade-in-0 z-50 max-h-[min(18rem,var(--available-height))] w-(--anchor-width) overflow-x-hidden overflow-y-auto outline-none",
      props.class
    )}
  />
)

const TriggerMenuGroupLabel = (
  props: WithClass<ComponentProps<typeof TriggerMenuPrimitive.TriggerMenuGroupLabel>>
) => (
  <TriggerMenuPrimitive.TriggerMenuGroupLabel
    {...props}
    class={cn("px-2 py-1 text-xs font-medium text-foreground/70", props.class)}
  />
)

const TriggerMenuItem = (
  props: WithClass<ComponentProps<typeof TriggerMenuPrimitive.TriggerMenuItem>>
) => (
  <TriggerMenuPrimitive.TriggerMenuItem
    {...props}
    class={cn(
      "flex min-w-0 cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground [&_svg]:shrink-0",
      props.class
    )}
  />
)

export {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuEmpty,
  TriggerMenuGroup,
  TriggerMenuGroupLabel,
  TriggerMenuItem,
  TriggerMenuList,
  TriggerMenuStatus,
}
