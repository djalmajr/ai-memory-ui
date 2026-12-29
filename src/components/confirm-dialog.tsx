import { Show } from "solid-js";

import { Modal } from "~/components/modal";
import { Button } from "~/components/ui/button";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

// Kept for the assistant panel, which is intentionally outside this migration.
export function trapTabFocus(event: KeyboardEvent, container: HTMLElement | undefined): void {
  if (event.key !== "Tab" || !container) return;
  const focusable = Array.from(
    container.querySelectorAll<HTMLElement>(
      'button, input, select, textarea, [href], [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => !element.matches(":disabled") && element.closest("[inert]") === null);
  if (focusable.length === 0) {
    event.preventDefault();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || document.activeElement === container)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

export function ConfirmDialog(props: {
  body: string;
  cancelLabel?: string;
  confirmLabel: string;
  destructive?: boolean;
  error?: string | null;
  pending?: boolean;
  returnFocusTo?: HTMLElement | null;
  title: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      title={props.title}
      pending={props.pending}
      returnFocusTo={props.returnFocusTo}
      overlayClass="z-[90]"
      onClose={props.onClose}
    >
      <p class="text-sm text-muted-foreground">{props.body}</p>
      <Show when={props.error}>
        {(message) => (
          <p class="text-sm text-destructive" role="alert">
            {message()}
          </p>
        )}
      </Show>
      <div class="flex justify-end gap-2">
        <Button
          class="font-normal"
          disabled={props.pending}
          type="button"
          variant="outline"
          onClick={props.onClose}
        >
          {props.cancelLabel ?? t(() => m.confirm_cancel())}
        </Button>
        <Button
          disabled={props.pending}
          type="button"
          variant={props.destructive ? "destructive" : "default"}
          onClick={() => props.onConfirm()}
        >
          {props.confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
