import { Show, createSignal, omit } from "solid-js";

import { Eye, EyeOff } from "~/components/icons";
import type { InputProps } from "~/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "~/components/ui/input-group";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

/** Campo secreto com o botão de mostrar e ocultar. `groupClass` veste a caixa. */
export function PasswordInput(props: Omit<InputProps, "type"> & { groupClass?: string }) {
  const [shown, setShown] = createSignal(false);
  const inputProps = omit(props, "groupClass");
  return (
    <InputGroup class={props.groupClass}>
      <InputGroupInput {...inputProps} type={shown() ? "text" : "password"} />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          aria-label={shown() ? t(() => m.login_toggle_password_hide()) : t(() => m.login_toggle_password_show())}
          class="text-muted-foreground"
          size="icon-xs"
          onClick={() => setShown((value) => !value)}
        >
          <Show when={shown()} fallback={<Eye class="size-4" />}>
            <EyeOff class="size-4" />
          </Show>
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}
