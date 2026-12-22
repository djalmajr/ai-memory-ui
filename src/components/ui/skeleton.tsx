import { type ComponentProps } from "@solidjs/web"

import { cn } from "~/lib/utils"

const Skeleton = (props: ComponentProps<"div">) => (
  <div
    data-slot="skeleton"
    aria-busy="true"
    {...props}
    class={cn("rounded-md bg-muted animate-pulse", props.class)}
  />
)

export { Skeleton }
