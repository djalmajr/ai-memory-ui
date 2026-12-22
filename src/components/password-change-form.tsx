import { Show, createSignal } from "solid-js";

import { Eye, EyeOff, Loader2 } from "~/components/icons";
import { Button } from "~/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "~/components/ui/field";
import {
  InputGroup,
  InputGroupButton,
  InputGroupInput,
} from "~/components/ui/input-group";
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
  const [showCurrentPassword, setShowCurrentPassword] = createSignal(false);
  const [newPassword, setNewPassword] = createSignal("");
  const [showNewPassword, setShowNewPassword] = createSignal(false);
  const [confirmPassword, setConfirmPassword] = createSignal("");
  const [showConfirmPassword, setShowConfirmPassword] = createSignal(false);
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

  const passwordToggle = (
    show: () => boolean,
    setShow: (fn: (v: boolean) => boolean) => void,
    label: () => string,
  ) => (
    <InputGroupButton
      type="button"
      size="icon-xs"
      aria-label={label()}
      class="absolute right-2 rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onPointerDown={(event) => event.preventDefault()}
      onClick={(event) => {
        const input = event.currentTarget.parentElement?.querySelector("input");
        const start = input?.selectionStart ?? null;
        const end = input?.selectionEnd ?? null;
        const direction = input?.selectionDirection ?? null;
        const value = input?.value;
        setShow((v) => !v);
        if (input && start !== null && end !== null) {
          queueMicrotask(() => {
            if (input.isConnected && input.value === value) {
              input.setSelectionRange(start, end, direction ?? undefined);
            }
          });
        }
      }}
    >
      <Show when={show()} fallback={<Eye size={16} />}>
        <EyeOff size={16} />
      </Show>
    </InputGroupButton>
  );

  const inputClass =
    "h-8 w-full min-w-0 rounded-lg border-0 bg-transparent px-2.5 py-1 pr-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-0";

  return (
    <form class="flex flex-col gap-3.5" onSubmit={(e) => void handleSubmit(e)}>
      <Field class="gap-1.5">
        <FieldLabel for={`${prefix()}-current`} class="text-sm font-medium">
          {t(() => m.login_field_current_password())}
        </FieldLabel>
        <InputGroup class="relative flex w-full items-center">
          <InputGroupInput
            id={`${prefix()}-current`}
            autocomplete="current-password"
            class={inputClass}
            type={showCurrentPassword() ? "text" : "password"}
            value={currentPassword()}
            onValueChange={(value) => {
              setCurrentPassword(value);
              setChangeError(null);
            }}
          />
          {passwordToggle(
            showCurrentPassword,
            setShowCurrentPassword,
            () =>
              showCurrentPassword()
                ? t(() => m.login_toggle_password_hide())
                : t(() => m.login_toggle_password_show()),
          )}
        </InputGroup>
      </Field>

      <Field class="gap-1.5">
        <FieldLabel for={`${prefix()}-new`} class="text-sm font-medium">
          {t(() => m.login_field_new_password())}
        </FieldLabel>
        <InputGroup class="relative flex w-full items-center">
          <InputGroupInput
            id={`${prefix()}-new`}
            autocomplete="new-password"
            class={inputClass}
            type={showNewPassword() ? "text" : "password"}
            value={newPassword()}
            onValueChange={(value) => {
              setNewPassword(value);
              setChangeError(null);
            }}
          />
          {passwordToggle(
            showNewPassword,
            setShowNewPassword,
            () =>
              showNewPassword()
                ? t(() => m.login_toggle_password_hide())
                : t(() => m.login_toggle_password_show()),
          )}
        </InputGroup>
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
        <InputGroup class="relative flex w-full items-center">
          <InputGroupInput
            id={`${prefix()}-confirm`}
            autocomplete="new-password"
            class={inputClass}
            type={showConfirmPassword() ? "text" : "password"}
            value={confirmPassword()}
            onValueChange={(value) => {
              setConfirmPassword(value);
              setChangeError(null);
            }}
          />
          {passwordToggle(
            showConfirmPassword,
            setShowConfirmPassword,
            () =>
              showConfirmPassword()
                ? t(() => m.login_toggle_password_hide())
                : t(() => m.login_toggle_password_show()),
          )}
        </InputGroup>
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
        class="mt-2 h-auto rounded-md px-3 py-2"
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
