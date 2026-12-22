import { Show, createSignal } from "solid-js";

import { Modal } from "~/components/modal";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { engineErrorText } from "~/lib/engine-errors";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

export function ConfirmNameDialog(props: {
  title: string;
  body: string;
  target: string;
  confirmLabel: string;
  destructive?: boolean;
  pending?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [typed, setTyped] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  const matches = () => typed() === props.target;

  const submit = async () => {
    if (props.pending || !matches()) return;
    setError(null);
    try {
      await props.onConfirm();
    } catch (caught) {
      setError(engineErrorText(caught));
    }
  };

  return (
    <Modal
      title={props.title}
      titleId="confirm-name-dialog-title"
      initialFocus="auto"
      pending={props.pending}
      onClose={props.onClose}
    >
      <div
        class="flex flex-col gap-4"
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.target as HTMLElement).tagName === "INPUT") {
            event.preventDefault();
            void submit();
          }
        }}
      >
        <p class="text-xs text-muted-foreground">{props.body}</p>
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">
            {t(() => m.workspaces_confirm_name({ name: props.target }))}
          </span>
          <Input
            autofocus
            autocomplete="off"
            value={typed()}
            onValueChange={(value) => setTyped(value)}
          />
        </label>
        <Show when={error()}>
          {(message) => (
            <p class="text-xs text-destructive" role="alert">
              {message()}
            </p>
          )}
        </Show>
        <div class="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={props.pending} onClick={props.onClose}>
            {t(() => m.users_cancel())}
          </Button>
          <Button
            type="button"
            variant={props.destructive ? "destructive" : "default"}
            disabled={props.pending || !matches()}
            onClick={() => void submit()}
          >
            {props.confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
