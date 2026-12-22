import type { JSX } from "@solidjs/web";
import type { DialogInitialFocus } from "@ui-sdk/solid/dialog";
import { Show, onSettled } from "solid-js";

import {
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "~/components/ui/dialog";
import { Dialog } from "~/components/ui/dialog";
import { cn } from "~/lib/utils";

export type ModalProps = {
  title: string;
  onClose: () => void;
  children: JSX.Element;
  class?: string;
  description?: string;
  pending?: boolean;
  returnFocusTo?: HTMLElement | null;
  side?: "center" | "right";
  /** Focus the first input instead of the dialog container. */
  focusInput?: boolean;
  initialFocus?: DialogInitialFocus;
  titleClass?: string;
  titleId?: string;
  descriptionClass?: string;
  overlayClass?: string;
  contentRef?: (element: HTMLDivElement) => void;
  stopEscapePropagation?: boolean;
};

const centerClass =
  "flex w-[420px] max-w-[calc(100%-2rem)] flex-col gap-4 rounded-lg border border-hairline bg-content-bg p-4 text-foreground shadow-card outline-none ring-0 focus-visible:ring-2 focus-visible:ring-ring sm:max-w-full";

const rightClass =
  "fixed inset-y-0 right-0 bottom-0 left-auto top-0 z-50 flex h-full w-[480px] max-w-full min-h-0 flex-col gap-4 rounded-none border-l border-hairline bg-content-bg p-4 text-foreground shadow-card outline-none ring-0 sm:max-w-full translate-x-0 translate-y-0";

/**
 * The application's modal dialog. Callers mount it with `<Show>` and remove
 * it when they close it, just as they did with the previous hand-written
 * dialogs. The UI SDK owns the top layer, focus trap and dismissal behavior.
 */
export function Modal(props: ModalProps) {
  const side = () => props.side ?? "center";
  const initialFocus = () =>
    props.initialFocus ?? (side() === "right" || props.focusInput ? "auto" : "content");
  let closeRequested = false;
  onSettled(() => {
    return () => {
      const target = props.returnFocusTo;
      if (!target) return;
      if (target.isConnected && !target.matches(":disabled")) {
        target.focus();
        return;
      }
      const fallback = Array.from(
        document.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ),
      ).find((element) => element.isConnected && element.closest("[inert]") === null);
      fallback?.focus();
    };
  });

  const requestClose = () => {
    if (props.pending || closeRequested) return;
    closeRequested = true;
    props.onClose();
  };

  return (
    <Dialog
      open={true}
      modal={true}
      dismissible={!props.pending}
      closeOnOutsidePress={!props.pending}
      onOpenChange={(open, details) => {
        if (open) return;
        if (props.pending) {
          details.cancel();
          return;
        }
        requestClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        overlayClass={cn("bg-black/40 backdrop-blur-sm", props.overlayClass)}
        class={cn(side() === "right" ? rightClass : centerClass, props.class)}
        initialFocus={initialFocus()}
        finalFocus="trigger"
        ref={props.contentRef}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          if (props.stopEscapePropagation) event.stopPropagation();
          requestClose();
        }}
      >
        <DialogTitle id={props.titleId} class={cn("text-sm font-medium", props.titleClass)}>
          {props.title}
        </DialogTitle>
        <Show when={props.description}>
          <DialogDescription class={cn("text-sm text-muted-foreground", props.descriptionClass)}>
            {props.description}
          </DialogDescription>
        </Show>
        {props.children}
      </DialogContent>
    </Dialog>
  );
}
