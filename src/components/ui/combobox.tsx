// Inline SVG icons from Lucide (https://lucide.dev), ISC License, Copyright (c) Lucide Icons and Contributors.
import type { ComponentProps, JSX } from "@solidjs/web";
import * as ComboboxPrimitive from "@ui-sdk/solid/combobox";
import { omit, Show } from "solid-js";

import { cn } from "~/lib/utils";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
} from "~/components/ui/input-group";
const Combobox = ComboboxPrimitive.Combobox;
const ComboboxValue = ComboboxPrimitive.ComboboxValue;
type ComboboxInputProps = Omit<
  ComponentProps<typeof ComboboxPrimitive.ComboboxInput>,
  "class"
> & {
  class?: string;
  children?: JSX.Element;
  showTrigger?: boolean;
  showClear?: boolean;
};
const ComboboxInput = (props: ComboboxInputProps) => {
  const rest = omit(props, "class", "children", "showTrigger", "showClear");
  return (
    <InputGroup class={cn("w-auto", props.class)}>
      <ComboboxPrimitive.ComboboxInput
        {...rest}
        data-ui="input-group-control"
        class={cn(
          "h-8 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors file:h-6 file:text-sm file:font-medium focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:bg-input/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 rounded-none border-0 bg-transparent shadow-none ring-0 focus-visible:ring-0 disabled:bg-transparent aria-invalid:ring-0 dark:bg-transparent dark:disabled:bg-transparent w-full min-w-0 flex-1 outline-none placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        )}
      />
      <InputGroupAddon align="inline-end">
        <Show when={props.showTrigger !== false}>
          <ComboboxTrigger
            disabled={props.disabled}
            class="group-has-data-[slot=combobox-clear]/input-group:hidden"
          />
        </Show>
        <Show when={props.showClear}>
          <ComboboxClear disabled={props.disabled} />
        </Show>
      </InputGroupAddon>
      {props.children}
    </InputGroup>
  );
};
const ComboboxTrigger = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxTrigger>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => (
  <ComboboxPrimitive.ComboboxTrigger
    aria-label="Show options"
    render={(partProps) => (
      <InputGroupButton {...partProps} size="icon-xs" variant="ghost" />
    )}
    {...props}
    class={cn("[&_svg:not([class*='size-'])]:size-4", props.class)}
  >
    {props.children ?? (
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
        class="size-4 text-muted-foreground pointer-events-none"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    )}
  </ComboboxPrimitive.ComboboxTrigger>
);
const ComboboxClear = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxClear>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => (
  <ComboboxPrimitive.ComboboxClear
    aria-label="Clear selection"
    render={(partProps) => (
      <InputGroupButton {...partProps} size="icon-xs" variant="ghost" />
    )}
    {...props}
    class={cn("", props.class)}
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
      class="pointer-events-none"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  </ComboboxPrimitive.ComboboxClear>
);
const ComboboxContent = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxContent>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => (
  <ComboboxPrimitive.ComboboxContent
    sideOffset={6}
    align="start"
    {...props}
    class={cn(
      "max-h-72 min-w-36 overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-ending-style:animate-out data-ending-style:fade-out-0 data-ending-style:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 *:data-[slot=input-group]:m-1 *:data-[slot=input-group]:mb-0 *:data-[slot=input-group]:h-8 *:data-[slot=input-group]:border-input/30 *:data-[slot=input-group]:bg-input/30 *:data-[slot=input-group]:shadow-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 group/combobox-content relative z-50 max-h-(--available-height) w-(--anchor-width) max-w-(--available-width) min-w-[calc(var(--anchor-width)+--spacing(7))] origin-(--transform-origin) [[data-slot=combobox-chips]~&]:min-w-(--anchor-width)",
      props.class,
    )}
  />
);
const ComboboxList = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxList>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => (
  <ComboboxPrimitive.ComboboxList
    {...props}
    class={cn(
      "no-scrollbar max-h-[min(calc(--spacing(72)---spacing(9)),calc(var(--available-height)---spacing(9)))] scroll-py-1 overflow-y-auto p-1 group-has-[[data-slot=combobox-empty][data-empty]]/combobox-content:p-0 overflow-y-auto overscroll-contain",
      props.class,
    )}
  />
);
const ComboboxItem = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxItem>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => (
  <ComboboxPrimitive.ComboboxItem
    {...props}
    class={cn(
      "gap-2 rounded-md py-1 pr-8 pl-1.5 text-sm data-highlighted:bg-accent data-highlighted:text-accent-foreground not-data-[variant=destructive]:data-highlighted:[&_*]:text-accent-foreground [&_svg:not([class*='size-'])]:size-4 relative flex w-full cursor-default items-center outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
      props.class,
    )}
  >
    {props.children}
    <ComboboxPrimitive.ComboboxItemIndicator class="pointer-events-none absolute right-2 flex size-4 items-center justify-center">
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
        class="pointer-events-none"
      >
        <path d="M20 6 9 17l-5-5" />
      </svg>
    </ComboboxPrimitive.ComboboxItemIndicator>
  </ComboboxPrimitive.ComboboxItem>
);
const ComboboxItemText = ComboboxPrimitive.ComboboxItemText;
const ComboboxGroup = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxGroup>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => <ComboboxPrimitive.ComboboxGroup {...props} class={cn("", props.class)} />;
const ComboboxLabel = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxGroupLabel>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => (
  <ComboboxPrimitive.ComboboxGroupLabel
    {...props}
    class={cn("px-2 py-1.5 text-xs text-muted-foreground", props.class)}
  />
);
const ComboboxEmpty = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxEmpty>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => (
  <ComboboxPrimitive.ComboboxEmpty
    {...props}
    class={cn(
      "hidden w-full justify-center py-2 text-center text-sm text-muted-foreground data-empty:flex",
      props.class,
    )}
  />
);
const ComboboxSeparator = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxSeparator>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => (
  <ComboboxPrimitive.ComboboxSeparator
    {...props}
    class={cn("-mx-1 my-1 h-px bg-border", props.class)}
  />
);
const ComboboxChips = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxChips>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => (
  <ComboboxPrimitive.ComboboxChips
    render={InputGroup}
    {...props}
    class={cn(
      "flex min-h-8 flex-wrap items-center gap-1 rounded-lg border border-input bg-transparent bg-clip-padding px-2.5 py-1 text-sm transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-aria-invalid:border-destructive has-aria-invalid:ring-3 has-aria-invalid:ring-destructive/20 has-data-[slot=combobox-chip]:px-1 dark:bg-input/30 dark:has-aria-invalid:border-destructive/50 dark:has-aria-invalid:ring-destructive/40 flex-wrap",
      props.class,
    )}
  />
);
const ComboboxChip = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxChip>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => (
  <ComboboxPrimitive.ComboboxChip
    {...props}
    class={cn(
      "flex h-[calc(--spacing(5.25))] w-fit items-center justify-center gap-1 rounded-sm bg-muted px-1.5 text-xs font-medium whitespace-nowrap text-foreground has-data-[slot=combobox-chip-remove]:pr-0",
      props.class,
    )}
  />
);
const ComboboxChipRemove = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxChipRemove>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => (
  <ComboboxPrimitive.ComboboxChipRemove
    aria-label="Remove selection"
    {...props}
    class={cn("-ml-1 opacity-50 hover:opacity-100", props.class)}
  >
    {props.children ?? (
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
        class=""
      >
        <path d="M18 6 6 18" />
        <path d="m6 6 12 12" />
      </svg>
    )}
  </ComboboxPrimitive.ComboboxChipRemove>
);
const ComboboxChipInput = (
  props: Omit<
    ComponentProps<typeof ComboboxPrimitive.ComboboxInput>,
    "class" | "children"
  > & {
    class?: string;
    children?: JSX.Element;
  },
) => (
  <ComboboxPrimitive.ComboboxInput
    data-ui="input-group-control"
    {...props}
    class={cn(
      "min-w-24 flex-1 outline-none placeholder:text-muted-foreground",
      props.class,
    )}
  />
);
export {
  Combobox,
  ComboboxValue,
  ComboboxInput,
  ComboboxTrigger,
  ComboboxClear,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxItemText,
  ComboboxGroup,
  ComboboxLabel,
  ComboboxEmpty,
  ComboboxSeparator,
  ComboboxChips,
  ComboboxChip,
  ComboboxChipRemove,
  ComboboxChipInput,
};
