// Inline SVG icons from Lucide (https://lucide.dev), ISC License, Copyright (c) Lucide Icons and Contributors.
import type { ComponentProps } from "@solidjs/web"
import * as CalendarPrimitive from "@ui-sdk/solid/calendar"

import { cn } from "~/lib/utils"

export function CalendarRoot(
  props: Omit<ComponentProps<typeof CalendarPrimitive.Calendar>, "class"> & {
    class?: string
  }
) {
  return (
    <CalendarPrimitive.Calendar
      {...props}
      class={cn("p-2 [--cell-radius:var(--radius-md)] [--cell-size:--spacing(7)] w-fit", props.class)}
    />
  )
}

export function CalendarPrevious(
  props: Omit<
    ComponentProps<typeof CalendarPrimitive.CalendarPrevious>,
    "class"
  > & {
    class?: string
  }
) {
  return (
    <CalendarPrimitive.CalendarPrevious
      {...props}
      class={cn(
        "inline-flex size-(--cell-size) items-center justify-center rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-disabled:pointer-events-none data-disabled:opacity-40",
        props.class
      )}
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
          class="size-4 rtl:rotate-180"
        >
          <path d="m15 18-6-6 6-6" />
        </svg>
      )}
    </CalendarPrimitive.CalendarPrevious>
  )
}

export function CalendarNext(
  props: Omit<
    ComponentProps<typeof CalendarPrimitive.CalendarNext>,
    "class"
  > & {
    class?: string
  }
) {
  return (
    <CalendarPrimitive.CalendarNext
      {...props}
      class={cn(
        "inline-flex size-(--cell-size) items-center justify-center rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-disabled:pointer-events-none data-disabled:opacity-40",
        props.class
      )}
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
          class="size-4 rtl:rotate-180"
        >
          <path d="m9 18 6-6-6-6" />
        </svg>
      )}
    </CalendarPrimitive.CalendarNext>
  )
}

export function CalendarHeading(
  props: Omit<
    ComponentProps<typeof CalendarPrimitive.CalendarHeading>,
    "class"
  > & {
    class?: string
  }
) {
  return (
    <CalendarPrimitive.CalendarHeading
      {...props}
      class={cn(
        "h-6 pr-1 pl-1.5 flex-1 text-center text-sm leading-6 font-medium",
        props.class
      )}
    />
  )
}

export function CalendarGrid(
  props: Omit<
    ComponentProps<typeof CalendarPrimitive.CalendarGrid>,
    "class"
  > & {
    class?: string
  }
) {
  return (
    <CalendarPrimitive.CalendarGrid
      {...props}
      class={cn("w-full border-collapse", props.class)}
    />
  )
}

export function CalendarWeekday(
  props: Omit<
    ComponentProps<typeof CalendarPrimitive.CalendarWeekday>,
    "class"
  > & {
    class?: string
  }
) {
  return (
    <CalendarPrimitive.CalendarWeekday
      {...props}
      class={cn(
        "text-xs h-(--cell-size) font-normal text-muted-foreground",
        props.class
      )}
    />
  )
}

export function CalendarDayButton(
  props: Omit<ComponentProps<typeof CalendarPrimitive.CalendarDay>, "class"> & {
    class?: string
  }
) {
  return (
    <CalendarPrimitive.CalendarDay
      {...props}
      class={cn(
        "size-(--cell-size) rounded-(--cell-radius) text-center text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-outside:text-muted-foreground data-range-end:not-data-range-start:rounded-s-none data-range-middle:rounded-none data-range-start:not-data-range-end:rounded-e-none data-today:font-bold data-[selected]:bg-primary data-[selected]:text-primary-foreground data-disabled:opacity-40 data-disabled:hover:bg-transparent",
        props.class
      )}
    />
  )
}

export function CalendarMonth(props: { offset?: number }) {
  return (
    <CalendarGrid offset={props.offset ?? 0}>
      <CalendarPrimitive.CalendarWeekdays>
        {(index) => <CalendarWeekday index={index} />}
      </CalendarPrimitive.CalendarWeekdays>
      <CalendarPrimitive.CalendarWeeks>
        {(cell) => <CalendarDayButton value={cell.date} />}
      </CalendarPrimitive.CalendarWeeks>
    </CalendarGrid>
  )
}
