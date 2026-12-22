import type { ComponentProps } from "@solidjs/web"
import { omit } from "solid-js"

import { ScrollArea } from "~/components/scroll-area"
import { cn } from "~/lib/utils"

type TableProps = ComponentProps<"table"> & { scrollClass?: string }

const Table = (props: TableProps) => {
  const others = omit(props, "class", "scrollClass")
  return (
    <ScrollArea class={cn("w-full", props.scrollClass)}>
      <table
        data-slot="table"
        {...others}
        class={cn("w-full caption-bottom text-sm", props.class)}
      />
    </ScrollArea>
  )
}

const TableHeader = (props: ComponentProps<"thead">) => {
  const others = omit(props, "class")
  return (
    <thead
      data-slot="table-header"
      {...others}
      class={cn("[&_tr]:border-b", props.class)}
    />
  )
}

const TableBody = (props: ComponentProps<"tbody">) => {
  const others = omit(props, "class")
  return (
    <tbody
      data-slot="table-body"
      {...others}
      class={cn("[&_tr:last-child]:border-0 [&_tr]:hover:bg-muted/50", props.class)}
    />
  )
}

const TableFooter = (props: ComponentProps<"tfoot">) => {
  const others = omit(props, "class")
  return (
    <tfoot
      data-slot="table-footer"
      {...others}
      class={cn("border-t bg-muted/50 font-medium [&>tr]:last:border-b-0", props.class)}
    />
  )
}

const TableRow = (props: ComponentProps<"tr">) => {
  const others = omit(props, "class")
  return (
    <tr
      data-slot="table-row"
      {...others}
      class={cn("border-b transition-colors data-[state=selected]:bg-muted", props.class)}
    />
  )
}

const TableHead = (props: ComponentProps<"th">) => {
  const others = omit(props, "class")
  return (
    <th
      data-slot="table-head"
      {...others}
      class={cn("h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground", props.class)}
    />
  )
}

const TableCell = (props: ComponentProps<"td">) => {
  const others = omit(props, "class")
  return (
    <td
      data-slot="table-cell"
      {...others}
      class={cn("p-2 align-middle whitespace-nowrap", props.class)}
    />
  )
}

const TableCaption = (props: ComponentProps<"caption">) => {
  const others = omit(props, "class")
  return (
    <caption
      data-slot="table-caption"
      {...others}
      class={cn("mt-4 text-sm text-muted-foreground", props.class)}
    />
  )
}

export {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  type TableProps,
}
