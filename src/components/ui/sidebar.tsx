import {
  dynamic,
  type ComponentProps,
  type JSX,
  type ValidComponent
} from "@solidjs/web"
import { cva, type VariantProps } from "class-variance-authority"
import {
  isStatic,
  createContext,
  createSignal,
  Match,
  merge,
  omit,
  Switch,
  useContext,
  type Accessor,
  type Component
} from "solid-js"

import { cn } from "~/lib/utils"
import { useIsMobile } from "~/hooks/use-mobile"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "~/components/ui/sheet"

type PolymorphicProps<T extends ValidComponent, P> = Omit<
  P,
  "as" | "class" | "children"
> &
  Omit<
    ComponentProps<T>,
    keyof P | "as" | "class" | "children" | "onChange"
  > & {
    as?: T
    class?: string | undefined
    children?: JSX.Element
  }

type SidebarContextProps = {
  state: Accessor<"expanded" | "collapsed">
  open: Accessor<boolean>
  setOpen: (open: boolean | ((value: boolean) => boolean)) => void
  openMobile: Accessor<boolean>
  setOpenMobile: (open: boolean | ((value: boolean) => boolean)) => void
  isMobile: Accessor<boolean>
}

const SidebarContext = createContext<SidebarContextProps | null>(null)

function useSidebar() {
  const context = useContext(SidebarContext)
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.")
  }
  return context
}

type SidebarProviderProps = ComponentProps<"div"> & {
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  openMobile?: boolean
  onOpenMobileChange?: (open: boolean) => void
}

const SidebarProvider = (props: SidebarProviderProps) => {
  const local = merge({ defaultOpen: true }, props)
  const others = omit(
    props,
    "defaultOpen",
    "open",
    "onOpenChange",
    "openMobile",
    "onOpenMobileChange",
    "class",
    "style",
    "children"
  )
  const isMobile = useIsMobile()
  const [_open, _setOpen] = createSignal(local.defaultOpen)
  const open = () => local.open ?? _open()
  const setOpen = (value: boolean | ((value: boolean) => boolean)) => {
    const next = typeof value === "function" ? value(open()) : value
    if (local.onOpenChange) {
      local.onOpenChange(next)
      return
    }
    _setOpen(next)
  }
  const [_openMobile, _setOpenMobile] = createSignal(false)
  const openMobile = () => local.openMobile ?? _openMobile()
  const setOpenMobile = (value: boolean | ((value: boolean) => boolean)) => {
    const next = typeof value === "function" ? value(openMobile()) : value
    if (local.onOpenMobileChange) {
      local.onOpenMobileChange(next)
      return
    }
    _setOpenMobile(next)
  }
  const state = () => (open() ? "expanded" : "collapsed")
  const contextValue: SidebarContextProps = {
    state,
    open,
    setOpen,
    isMobile,
    openMobile,
    setOpenMobile
  }
  return (
    <SidebarContext value={contextValue}>
      <div
        data-slot="sidebar-wrapper"
        style={{
          "--sidebar-width": "220px",
          "--sidebar-width-mobile": "220px",
          "--sidebar-width-icon": "52px",
          ...(local.style as JSX.CSSProperties)
        }}
        class={cn("group/sidebar-wrapper flex h-screen min-h-0 w-full", local.class)}
        {...others}
      >
        {local.children}
      </div>
    </SidebarContext>
  )
}

type SidebarProps = ComponentProps<"nav"> & {
  side?: "left" | "right"
  variant?: "sidebar" | "floating" | "inset"
  collapsible?: "icon"
  mobileCloseLabel?: string
}

const Sidebar: Component<SidebarProps> = (props) => {
  const local = merge<SidebarProps[]>(
    {
      side: "left",
      variant: "sidebar",
      collapsible: "icon"
    },
    props
  )
  const others = omit(
    props,
    "side",
    "variant",
    "collapsible",
    "mobileCloseLabel",
    "class",
    "children"
  )
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar()
  const mobileLabel = () => local["aria-label"]
  return (
    <Switch>
      <Match when={isMobile() || openMobile()}>
        <Sheet open={openMobile()} onOpenChange={setOpenMobile}>
          <SheetContent
            class="bg-sidebar-bg p-0 text-foreground data-[side=left]:w-(--sidebar-width-mobile) data-[side=left]:border-r-0 [&>button]:not-focus-visible:sr-only"
            data-sidebar="sidebar"
            data-slot="sidebar"
            side={local.side ?? "left"}
            closeLabel={local.mobileCloseLabel}
            finalFocus="[data-sidebar-mobile-trigger]"
          >
            <SheetHeader class="sr-only">
              <SheetTitle>{mobileLabel()}</SheetTitle>
              <SheetDescription>{mobileLabel()}</SheetDescription>
            </SheetHeader>
            <nav aria-label={mobileLabel()} class="flex size-full flex-col gap-4 p-4">
              {local.children}
            </nav>
          </SheetContent>
        </Sheet>
      </Match>

      <Match when={!isMobile()}>
        <nav
          class={cn(
            "group peer hidden min-h-0 shrink-0 flex-col gap-4 border-r border-hairline bg-sidebar-bg p-2 text-foreground lg:flex",
            "w-(--sidebar-width) data-[collapsible=icon]:w-(--sidebar-width-icon)",
            local.class
          )}
          data-state={state()}
          data-collapsible={state() === "collapsed" ? local.collapsible : ""}
          data-variant={local.variant}
          data-side={local.side}
          data-slot="sidebar"
          {...others}
        >
          <div data-sidebar="sidebar" data-slot="sidebar-inner" class="flex min-h-0 flex-1 flex-col gap-4">
            {local.children}
          </div>
        </nav>
      </Match>
    </Switch>
  )
}

const SidebarHeader = (props: ComponentProps<"div">) => (
  <div
    data-slot="sidebar-header"
    data-sidebar="header"
    {...props}
    class={cn("gap-2 p-2 flex flex-col", props.class)}
  />
)

const SidebarFooter = (props: ComponentProps<"div">) => (
  <div
    data-slot="sidebar-footer"
    data-sidebar="footer"
    {...props}
    class={cn("gap-2 p-2 flex flex-col", props.class)}
  />
)

const SidebarContent = (props: ComponentProps<"div">) => (
  <div
    data-slot="sidebar-content"
    data-sidebar="content"
    {...props}
    class={cn(
      "no-scrollbar gap-0 flex min-h-0 flex-1 flex-col overflow-auto",
      props.class
    )}
  />
)

const SidebarGroup = (props: ComponentProps<"div">) => (
  <div
    data-slot="sidebar-group"
    data-sidebar="group"
    {...props}
    class={cn("p-2 relative flex w-full min-w-0 flex-col", props.class)}
  />
)

const SidebarGroupLabel = (props: ComponentProps<"div">) => (
  <div
    data-slot="sidebar-group-label"
    data-sidebar="group-label"
    {...props}
    class={cn(
      "h-8 rounded-md px-2 text-xs font-medium text-muted-foreground flex shrink-0 items-center",
      props.class
    )}
  />
)

const SidebarMenu = (props: ComponentProps<"ul">) => (
  <ul
    data-slot="sidebar-menu"
    data-sidebar="menu"
    {...props}
    class={cn("gap-0 flex w-full min-w-0 flex-col", props.class)}
  />
)

const SidebarMenuItem = (props: ComponentProps<"li">) => (
  <li
    data-slot="sidebar-menu-item"
    data-sidebar="menu-item"
    {...props}
    class={cn("group/menu-item relative", props.class)}
  />
)

const sidebarMenuButtonVariants = cva(
  "peer/menu-button gap-2 rounded-md p-2 text-left text-sm ring-sidebar-ring transition-[width,height,padding] hover:bg-hover hover:text-foreground focus-visible:ring-2 active:bg-hover data-active:bg-active-item data-active:font-medium data-active:text-foreground flex w-full items-center overflow-hidden outline-hidden disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 group-data-[collapsible=icon]:size-6.5! group-data-[collapsible=icon]:p-1.5! [&_svg]:size-3.5 [&_svg]:shrink-0 [&>span:last-child]:truncate",
  {
    variants: {
      variant: {
        default: "hover:bg-hover hover:text-foreground",
        outline: "bg-background shadow-[0_0_0_1px_var(--sidebar-border)] hover:bg-hover hover:text-foreground"
      },
      size: {
        default: "h-8 text-sm",
        sm: "h-7 text-xs",
        lg: "h-12 text-sm group-data-[collapsible=icon]:p-0!"
      }
    },
    defaultVariants: {
      variant: "default",
      size: "default"
    }
  }
)

type SidebarMenuButtonProps<T extends ValidComponent = "button"> =
  PolymorphicProps<T, Pick<ComponentProps<T>, "class" | "children">> &
    VariantProps<typeof sidebarMenuButtonVariants> & {
      isActive?: boolean
    }

const SidebarMenuButton = <T extends ValidComponent = "button">(
  rawProps: SidebarMenuButtonProps<T>
) => {
  const local = merge(
    { isActive: false, variant: "default", size: "default" },
    rawProps
  ) as SidebarMenuButtonProps
  const others = omit(
    rawProps as SidebarMenuButtonProps,
    "isActive",
    "as",
    "variant",
    "size",
    "class"
  )
  const Comp = dynamic(() => local.as ?? "button", {
    static: isStatic(rawProps, "as")
  })
  return (
    <Comp
      data-slot="sidebar-menu-button"
      data-sidebar="menu-button"
      data-size={local.size}
      data-active={local.isActive}
      class={cn(
        sidebarMenuButtonVariants({
          variant: local.variant,
          size: local.size
        }),
        local.class
      )}
      {...others}
    />
  )
}

const SidebarMenuBadge: Component<ComponentProps<"div">> = (props) => (
  <div
    data-slot="sidebar-menu-badge"
    data-sidebar="menu-badge"
    {...props}
    class={cn(
      "pointer-events-none absolute right-1 flex h-5 min-w-5 rounded-md px-1 text-xs font-medium text-muted-foreground peer-hover/menu-button:text-foreground peer-data-[size=default]/menu-button:top-1.5 peer-data-[size=lg]/menu-button:top-2.5 peer-data-[size=sm]/menu-button:top-1 peer-data-active/menu-button:text-foreground flex items-center justify-center tabular-nums select-none group-data-[collapsible=icon]:hidden",
      props.class
    )}
  />
)

export {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
  type SidebarProps
}
