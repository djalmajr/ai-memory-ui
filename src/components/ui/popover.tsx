import { type ComponentProps } from "@solidjs/web";
import * as PopoverPrimitive from "@ui-sdk/solid/popover";
import { omit } from "solid-js";

import { cn } from "~/lib/utils";
type PopoverProps = ComponentProps<typeof PopoverPrimitive.Popover>;
const Popover = (props: PopoverProps) => (
  <PopoverPrimitive.Popover {...props} />
);
type PopoverTriggerProps = Omit<
  ComponentProps<typeof PopoverPrimitive.PopoverTrigger>,
  "class"
> & {
  class?: string;
};
const PopoverTrigger = (props: PopoverTriggerProps) => (
  <PopoverPrimitive.PopoverTrigger {...props} />
);
type PopoverContentProps = Omit<
  ComponentProps<typeof PopoverPrimitive.PopoverContent>,
  // `onKeyDown` é nosso (ver abaixo): fora do tipo, ninguém o perde em silêncio.
  "class" | "onKeyDown"
> & {
  class?: string;
};
const PopoverContent = (props: PopoverContentProps) => {
  const others = omit(props, "class", "children");
  return (
    <>
      <PopoverPrimitive.PopoverContent
        class={cn(
          "flex flex-col gap-2.5 rounded-lg bg-popover p-2.5 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-ending-style:animate-out data-ending-style:fade-out-0 data-ending-style:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 z-50 w-72 origin-(--transform-origin) outline-hidden",
          props.class,
        )}
        {...others}
        onKeyDown={(event) => {
          // Variante nossa: o Esc que fecha o popover não chega ao painel ou
          // diálogo em volta, que ouve a mesma tecla.
          if (event.key === "Escape") event.stopPropagation();
        }}
      >
        {props.children}
      </PopoverPrimitive.PopoverContent>
    </>
  );
};
type PopoverCloseButtonProps = Omit<
  ComponentProps<typeof PopoverPrimitive.PopoverClose>,
  "class"
> & {
  class?: string;
};
const PopoverCloseButton = (props: PopoverCloseButtonProps) => (
  <PopoverPrimitive.PopoverClose {...props} class={cn(props.class)} />
);
type PopoverHeaderProps = ComponentProps<"div"> & {
  class?: string | undefined;
};
const PopoverHeader = (props: PopoverHeaderProps) => (
  <div
    data-slot="popover-header"
    {...props}
    class={cn("flex flex-col gap-0.5 text-sm", props.class)}
  />
);
type PopoverTitleProps = Omit<
  ComponentProps<typeof PopoverPrimitive.PopoverTitle>,
  "class"
> & {
  class?: string;
};
const PopoverTitle = (props: PopoverTitleProps) => (
  <PopoverPrimitive.PopoverTitle
    {...props}
    class={cn("font-medium", props.class)}
  />
);
type PopoverDescriptionProps = Omit<
  ComponentProps<typeof PopoverPrimitive.PopoverDescription>,
  "class"
> & {
  class?: string;
};
const PopoverDescription = (props: PopoverDescriptionProps) => (
  <PopoverPrimitive.PopoverDescription
    {...props}
    class={cn("text-muted-foreground", props.class)}
  />
);
type PopoverArrowProps = Omit<
  ComponentProps<typeof PopoverPrimitive.PopoverArrow>,
  "class"
> & {
  class?: string;
};
const PopoverArrow = (props: PopoverArrowProps) => (
  <PopoverPrimitive.PopoverArrow {...props} class={cn(props.class)} />
);
export {
  Popover,
  PopoverArrow,
  PopoverCloseButton,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
};
