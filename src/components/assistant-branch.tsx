// Editar uma pergunta no lugar dela e trocar entre as versões que ela já teve.

import { Show, createEffect, onSettled } from "solid-js";

import { ChevronLeft, ChevronRight } from "~/components/icons";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

/** Tempo em que um clique de ponteiro ainda é o segundo de um clique duplo. */
const DOUBLE_CLICK_MS = 500;

/** O campo no lugar do balão. As teclas são as do compositor. */
export function QuestionEditor(props: {
  /** Uma resposta, um ditado ou uma ação está em curso: dá para digitar, não enviar. */
  busy: boolean;
  onCancel: () => void;
  onInput: (text: string) => void;
  onSubmit: () => void;
  text: string;
}) {
  let field: HTMLTextAreaElement | undefined;
  let form: HTMLDivElement | undefined;
  const canSubmit = () => !props.busy && props.text.trim() !== "";

  // Navegador sem `field-sizing`: a altura acompanha o texto por medida.
  createEffect(
    () => props.text,
    () => {
      if (!field || globalThis.CSS?.supports?.("field-sizing", "content") === true) return;
      field.style.height = "0px";
      field.style.height = `${field.scrollHeight}px`;
    },
  );

  // Os botões entram perto de onde estava "Editar": o segundo clique de um
  // clique duplo enviaria. Clique de teclado tem `detail` 0.
  onSettled(() => {
    const root = form;
    const openedAt = performance.now();
    const swallow = (event: MouseEvent) => {
      if (event.detail === 0 || performance.now() - openedAt >= DOUBLE_CLICK_MS) return;
      if (event.target === field) return;
      event.preventDefault();
      event.stopPropagation();
    };
    root?.addEventListener("click", swallow, true);
    return () => root?.removeEventListener("click", swallow, true);
  });

  return (
    <div
      class="flex w-full flex-col gap-2"
      data-testid="assistant-edit"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.isComposing) return;
        // Na folha, o Esc é só do campo: não fecha o painel.
        event.preventDefault();
        event.stopPropagation();
        props.onCancel();
      }}
      ref={(element) => {
        form = element;
      }}
    >
      <Textarea
        aria-label={t(() => m.assistant_edit_question())}
        class="max-h-40 min-h-10 resize-none"
        onInput={(event) => props.onInput(event.currentTarget.value)}
        onKeyDown={(event) => {
          // Enter envia; Shift+Enter e IME mantêm o comportamento nativo.
          if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          // O Enter que abriu o campo, ainda preso, não envia.
          if (!event.repeat && canSubmit()) props.onSubmit();
        }}
        ref={(element: HTMLTextAreaElement) => {
          field = element;
        }}
        value={props.text}
      />
      <div class="flex justify-end gap-2">
        <Button onClick={() => props.onCancel()} size="sm" type="button" variant="outline">
          {t(() => m.assistant_edit_cancel())}
        </Button>
        <Button
          disabled={!canSubmit()}
          focusableWhenDisabled
          onClick={() => props.onSubmit()}
          size="sm"
          type="button"
        >
          {t(() => m.assistant_send())}
        </Button>
      </div>
    </div>
  );
}

export type VersionStep = "previous" | "next";

/** "Branch" dos AI Elements: anterior, posição e próxima, em volta. */
export function VersionPicker(props: {
  busy: boolean;
  count: number;
  current: number;
  onSelect: (version: number, step: VersionStep) => void;
}) {
  const go = (step: VersionStep) => {
    const by = step === "next" ? 1 : -1;
    props.onSelect((props.current + by + props.count) % props.count, step);
  };
  const arrow = (step: VersionStep) => (
    <Button
      aria-label={
        step === "next"
          ? t(() => m.assistant_version_next())
          : t(() => m.assistant_version_previous())
      }
      data-version-step={step}
      disabled={props.busy}
      focusableWhenDisabled
      onClick={() => go(step)}
      size="icon-sm"
      type="button"
      variant="ghost"
    >
      <Show fallback={<ChevronLeft />} when={step === "next"}>
        <ChevronRight />
      </Show>
    </Button>
  );
  return (
    <div
      aria-label={t(() => m.assistant_versions())}
      class="flex shrink-0 items-center"
      data-testid="assistant-versions"
      role="group"
    >
      {arrow("previous")}
      <span class="tabular-nums">
        <span aria-hidden="true">{`${props.current + 1}/${props.count}`}</span>
        <span class="sr-only">{versionPosition(props.current, props.count)}</span>
      </span>
      {arrow("next")}
    </div>
  );
}

export function versionPosition(current: number, total: number): string {
  return t(() => m.assistant_version_position({ current: current + 1, total }));
}
