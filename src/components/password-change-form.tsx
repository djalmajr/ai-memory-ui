import { Show, createSignal } from "solid-js";

import { Loader2 } from "~/components/icons";
import { PasswordInput } from "~/components/password-input";
import { Button } from "~/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "~/components/ui/field";
import { changePassword } from "~/lib/auth";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

// Troca de senha (`POST /auth/password` via `changePassword`): o mesmo
// formulário serve à troca obrigatória no `/login` e ao modal do avatar.
// Os rótulos do botão são getters para seguir o idioma ativo; sem eles,
// valem os do login (troca obrigatória).

/**
 * Erros conhecidos do engine (`POST /auth/password`) viram mensagem i18n;
 * o resto passa cru como antes. O conjunto é o do handler
 * `handle_change_password` do engine: 401 de senha atual errada
 * ("invalid credentials"), sessão expirada/ausente ("auth required"),
 * senha nova reservada ou igual a uma chave de API ("password is
 * reserved"), senha fora da política ("invalid password: does not meet
 * policy"), troca concorrente ("credentials changed; retry", 409) e
 * falha interna ("authentication unavailable", 500).
 */
const PASSWORD_ERROR_MESSAGES: Record<string, () => string> = {
  "invalid credentials": () => m.password_invalid_credentials(),
  "auth required": () => m.password_auth_required(),
  "password is reserved": () => m.password_is_reserved(),
  "invalid password: does not meet policy": () => m.password_does_not_meet_policy(),
  "credentials changed; retry": () => m.password_credentials_changed(),
  "authentication unavailable": () => m.password_authentication_unavailable(),
};

export function passwordChangeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const key = raw.trim().toLowerCase();
  // `Object.hasOwn`: "constructor" e "__proto__" não podem cair nas
  // propriedades herdadas do objeto literal.
  return Object.hasOwn(PASSWORD_ERROR_MESSAGES, key) ? t(PASSWORD_ERROR_MESSAGES[key]) : raw;
}

export function PasswordChangeForm(props: {
  onSuccess: () => void;
  idPrefix?: string;
  submitLabel?: () => string;
  submittingLabel?: () => string;
}) {
  const prefix = () => props.idPrefix ?? "password-change";
  const [currentPassword, setCurrentPassword] = createSignal("");
  const [newPassword, setNewPassword] = createSignal("");
  const [confirmPassword, setConfirmPassword] = createSignal("");
  const [changeError, setChangeError] = createSignal<string | null>(null);
  const [changing, setChanging] = createSignal(false);
  let submitInFlight = false;

  const handleSubmit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (submitInFlight) return;
    const np = newPassword();
    const cp = confirmPassword();
    const curr = currentPassword();
    if (!curr) return;

    if (np.length < 12) {
      setChangeError(t(() => m.login_password_too_short()));
      return;
    }
    if (np !== cp) {
      setChangeError(t(() => m.login_password_mismatch()));
      return;
    }

    setChangeError(null);
    submitInFlight = true;
    setChanging(true);
    try {
      await changePassword({
        current_password: curr,
        new_password: np,
        new_password_confirmation: cp,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      props.onSuccess();
    } catch (err: unknown) {
      setChangeError(passwordChangeErrorMessage(err));
    } finally {
      submitInFlight = false;
      setChanging(false);
    }
  };

  return (
    <form class="flex flex-col gap-3.5" onSubmit={(e) => void handleSubmit(e)}>
      <Field class="gap-1.5">
        <FieldLabel for={`${prefix()}-current`} class="text-sm font-medium">
          {t(() => m.login_field_current_password())}
        </FieldLabel>
        <PasswordInput
          id={`${prefix()}-current`}
          autocomplete="current-password"
          value={currentPassword()}
          onValueChange={(value) => {
            setCurrentPassword(value);
            setChangeError(null);
          }}
        />
      </Field>

      <Field class="gap-1.5">
        <FieldLabel for={`${prefix()}-new`} class="text-sm font-medium">
          {t(() => m.login_field_new_password())}
        </FieldLabel>
        <PasswordInput
          id={`${prefix()}-new`}
          autocomplete="new-password"
          value={newPassword()}
          onValueChange={(value) => {
            setNewPassword(value);
            setChangeError(null);
          }}
        />
        <FieldDescription
          class={cn(
            "text-xs",
            newPassword().length > 0 && newPassword().length < 12
              ? "text-destructive"
              : "text-muted-foreground",
          )}
        >
          {t(() => m.login_password_hint())}
        </FieldDescription>
      </Field>

      <Field class="gap-1.5">
        <FieldLabel for={`${prefix()}-confirm`} class="text-sm font-medium">
          {t(() => m.login_field_confirm_password())}
        </FieldLabel>
        <PasswordInput
          id={`${prefix()}-confirm`}
          autocomplete="new-password"
          value={confirmPassword()}
          onValueChange={(value) => {
            setConfirmPassword(value);
            setChangeError(null);
          }}
        />
        <Show when={confirmPassword().length > 0 && confirmPassword() !== newPassword()}>
          <p class="text-xs text-destructive" role="alert">
            {t(() => m.login_password_mismatch())}
          </p>
        </Show>
      </Field>

      <Show when={changeError()}>
        {(err) => (
          <p class="text-xs text-destructive" role="alert">
            {err()}
          </p>
        )}
      </Show>

      <Button
        class="mt-2 h-auto rounded-md border-0 px-3 py-2"
        disabled={
          changing() ||
          currentPassword().length === 0 ||
          newPassword().length < 12 ||
          confirmPassword() !== newPassword()
        }
        type="submit"
      >
        <Show when={changing()}>
          <Loader2 class="animate-spin" size={16} />
        </Show>
        <span>
          {changing()
            ? (props.submittingLabel?.() ?? t(() => m.login_must_change_submitting()))
            : (props.submitLabel?.() ?? t(() => m.login_must_change_submit()))}
        </span>
      </Button>
    </form>
  );
}
