import { For, Show, createEffect, createSignal, onSettled } from "solid-js";

import { ArrowUp, AtSign, Mic, Square, X } from "~/components/icons";
import { useGrowingField } from "~/components/assistant-growing-field";
import { IconAction } from "~/components/assistant-icon-action";
import {
  DraftImages,
  ImageNotices,
  ImagePicker,
  createImageDrop,
  pasteImages,
  type ImageSource,
} from "~/components/assistant-images";
import {
  MentionBackdrop,
  MentionLimit,
  MentionMenu,
  createMentionController,
  openMentions,
  type MentionSource,
} from "~/components/assistant-mentions";
import { ASKING_SURFACE } from "~/components/assistant-surface";
import { InputGroup, InputGroupTextarea } from "~/components/ui/input-group";
import type { Mention, MentionDraft } from "~/lib/assistant-mentions";
import type { Dictation, DictationError } from "~/lib/dictation";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

const WAVE_BARS = 40;
/** Onde o texto do campo começa: a camada das menções usa a mesma medida. */
const FIELD_INSET = "border-0 px-3 pt-2.5 pb-1";

function errorText(error: DictationError): string {
  return t(() => {
    switch (error) {
      case "busy":
        return m.assistant_voice_error_busy();
      case "denied":
        return m.assistant_voice_error_denied();
      case "empty":
        return m.assistant_voice_error_empty();
      case "no_microphone":
        return m.assistant_voice_error_no_microphone();
      case "timeout":
        return m.assistant_voice_error_timeout();
      case "too_large":
        return m.assistant_voice_error_too_large();
      case "unavailable":
        return m.assistant_voice_error_unavailable();
      case "unsupported":
        return m.assistant_voice_error_unsupported();
      default:
        return m.assistant_voice_error_failed();
    }
  });
}

/** `0:07 / 2:00` */
export function voiceClock(seconds: number, limit: number): string {
  const clock = (value: number) =>
    `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
  return `${clock(seconds)} / ${clock(limit)}`;
}

function DictationBar(props: {
  cancelRef: (element: HTMLButtonElement) => void;
  dictation: Dictation;
  maxSeconds: number;
  stopRef: (element: HTMLButtonElement) => void;
}) {
  const state = () => props.dictation.state();
  const label = () =>
    t(() => {
      if (state() === "requesting") return m.assistant_voice_requesting();
      if (state() === "recording") return m.assistant_voice_recording();
      return props.dictation.slow() ? m.assistant_voice_slow() : m.assistant_voice_transcribing();
    });
  onSettled(() => () => props.dictation.setWave(undefined));
  return (
    <div
      aria-label={label()}
      class="flex w-full min-w-0 items-center gap-2"
      data-state={state()}
      data-testid="assistant-dictation"
      onKeyDown={(event) => {
        // A tecla que iniciou o ditado, ainda presa, não aciona a barra.
        if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
      }}
      role="group"
    >
      <IconAction
        class="rounded-full text-muted-foreground"
        label={t(() => m.assistant_voice_cancel())}
        onClick={props.dictation.cancel}
        ref={props.cancelRef}
      >
        <X size={16} />
      </IconAction>
      <Show
        fallback={
          <span class="min-w-0 flex-1 text-xs leading-tight text-foreground/70">{label()}</span>
        }
        when={state() !== "requesting" && !props.dictation.slow()}
      >
        <span class="shrink-0 text-xs text-foreground/70 tabular-nums" data-testid="assistant-voice-clock">
          {voiceClock(props.dictation.seconds(), props.maxSeconds)}
        </span>
        <span
          aria-hidden="true"
          class="flex h-6 min-w-0 flex-1 items-center justify-end gap-0.5 overflow-hidden"
          ref={(element) => props.dictation.setWave(element)}
        >
          <For each={Array.from({ length: WAVE_BARS }, (_, index) => index)}>
            {(index) => (
              <i
                class={cn("voice-bar", state() === "transcribing" && "voice-bar-processing")}
                style={{ "animation-delay": `${index * -28}ms` }}
              />
            )}
          </For>
        </span>
      </Show>
      <IconAction
        class="rounded-full"
        disabled={state() !== "recording"}
        label={t(() => m.assistant_voice_stop())}
        onClick={props.dictation.stop}
        primary
        ref={props.stopRef}
      >
        <Square size={16} />
      </IconAction>
    </div>
  );
}

/** Tempo em que um clique de ponteiro ainda é o segundo de um clique duplo. */
const DOUBLE_CLICK_MS = 500;

export function AssistantComposer(props: {
  actionsRef: (element: HTMLDivElement) => void;
  answering: boolean;
  canSubmit: boolean;
  canType: boolean;
  dictation: Dictation;
  draft: MentionDraft;
  fieldRef: (element: HTMLTextAreaElement) => void;
  /** `null`: o servidor não aceita imagens e nada muda no campo. */
  images: ImageSource | null;
  /** `null`: o servidor não aceita menções e não há "@". */
  mentions: MentionSource | null;
  /** O foco está no painel: só então o ditado pode movê-lo. */
  ownsFocus: () => boolean;
  onDraft: (text: string, caret: number) => void;
  onMention: (mention: Mention, start: number) => string | undefined;
  onStop: () => void;
  onSubmit: () => void;
  /** `null`: o servidor não transcreve e não há microfone. */
  voiceSeconds: number | null;
}) {
  let field: HTMLTextAreaElement | undefined;
  const [parts, setParts] = createSignal<{ box?: HTMLElement; field?: HTMLTextAreaElement }>({});
  const menu = createMentionController();
  const drop = createImageDrop(() => (props.canType ? props.images : null));
  let stopButton: HTMLButtonElement | undefined;
  let cancelButton: HTMLButtonElement | undefined;
  let actions: HTMLDivElement | undefined;

  useGrowingField(() => field, () => props.draft.text);

  // A barra e os botões ocupam o mesmo lugar: o segundo clique de um clique
  // duplo cairia no controle que acabou de aparecer (Ditar vira Cancelar, Parar
  // vira Enviar). Um clique de teclado ou de leitor de tela tem `detail` 0.
  let swappedAt = Number.NEGATIVE_INFINITY;
  const swallowSecondClick = (event: MouseEvent) => {
    if (event.detail === 0 || performance.now() - swappedAt >= DOUBLE_CLICK_MS) return;
    event.preventDefault();
    event.stopPropagation();
  };
  onSettled(() => {
    const row = actions;
    row?.addEventListener("click", swallowSecondClick, true);
    return () => row?.removeEventListener("click", swallowSecondClick, true);
  });

  // Gravando, o foco fica em Parar; transcrevendo, em Cancelar; no fim, no
  // campo, com o texto para revisar. Só se move o foco que estava na barra ou
  // num controle que sumiu: quem está digitando continua onde está.
  let previous = "idle";
  createEffect(
    () => props.dictation.state(),
    (state) => {
      const before = previous;
      previous = state;
      if (state === before) return;
      if (state === "idle" || before === "idle") swappedAt = performance.now();
      // O texto ditado entra sem o menu saber: a posição do "@" dele não vale mais.
      if (state === "idle") menu.close();
      queueMicrotask(() => {
        const active = document.activeElement;
        // O Safari não foca um botão clicado com o mouse: o foco vai para o painel.
        const lost =
          active === null || active === document.body || active === actions?.closest("#assistant-panel");
        if (lost ? !props.ownsFocus() : !actions?.contains(active)) return;
        if (state === "recording") stopButton?.focus();
        else if (state === "idle") field?.focus();
        else cancelButton?.focus();
      });
    },
  );

  return (
    <div class="flex shrink-0 flex-col gap-2 p-3">
      <Show when={props.dictation.error()}>
        {(error) => (
          <p class="px-1 text-xs text-destructive" data-testid="assistant-voice-error" role="alert">
            {errorText(error())}
          </p>
        )}
      </Show>
      <MentionLimit full={props.draft.full} />
      <ImageNotices source={props.images} />
      <Show when={props.mentions}>
        {(source) => (
          <Show when={parts().field}>
            {(element) => (
              <MentionMenu
                anchor={parts().box!}
                controller={menu}
                field={element()}
                known={props.draft.known}
                onPick={props.onMention}
                source={source()}
              />
            )}
          </Show>
        )}
      </Show>
      {/* O grupo do Solid UI esmaece quando QUALQUER controle dentro dele está
          desabilitado; aqui só o campo travado esmaece, e por conta própria. */}
      <InputGroup
        class={cn(
          "h-auto flex-col items-stretch rounded-xl has-disabled:bg-muted has-disabled:opacity-100 dark:has-disabled:bg-muted",
          ASKING_SURFACE,
          drop.over() && "border-ring ring-3 ring-ring/50",
        )}
        ref={(box: HTMLDivElement) => {
          setParts((all) => ({ ...all, box }));
        }}
        {...drop.handlers}
      >
        <DraftImages class="px-3 pt-3" disabled={!props.canType} field={() => field} source={props.images} />
        <MentionBackdrop
          class={FIELD_INSET}
          field={parts().field}
          placed={props.mentions ? props.draft.placed : []}
          text={props.draft.text}
        >
          <InputGroupTextarea
            aria-label={t(() => m.assistant_placeholder())}
            class={cn(
              "relative max-h-40 min-h-10 flex-none overflow-y-auto [scrollbar-width:none] placeholder:text-foreground/60 md:max-h-34",
              FIELD_INSET,
            )}
            disabled={!props.canType}
            placeholder={t(() => m.assistant_placeholder())}
            ref={(element) => {
              field = element;
              setParts((all) => ({ ...all, field: element }));
              props.fieldRef(element);
            }}
            value={props.draft.text}
            onInput={(event) => {
              props.dictation.clearError();
              props.onDraft(event.currentTarget.value, event.currentTarget.selectionEnd);
            }}
            onPaste={(event) => pasteImages(event, props.images)}
            onKeyDown={(event) => {
              // O menu de menções já usou a tecla: Enter não envia, Esc não fecha mais nada.
              if (event.defaultPrevented) {
                event.stopPropagation();
                return;
              }
              // Enter envia; Shift+Enter e IME mantêm o comportamento nativo.
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.isComposing &&
                event.keyCode !== 229
              ) {
                event.preventDefault();
                // Enter preso num botão da barra chega aqui repetido, com o texto
                // ditado ainda sem revisão.
                if (!event.repeat) props.onSubmit();
              }
            }}
          />
        </MentionBackdrop>
        <div
          class="flex items-center gap-2 p-1.5"
          ref={(element) => {
            actions = element;
            props.actionsRef(element);
          }}
        >
          <Show
            fallback={
              <DictationBar
                cancelRef={(element) => {
                  cancelButton = element;
                }}
                dictation={props.dictation}
                maxSeconds={props.voiceSeconds ?? 0}
                stopRef={(element) => {
                  stopButton = element;
                }}
              />
            }
            when={!props.dictation.active()}
          >
            <Show when={props.voiceSeconds !== null}>
              <IconAction
                class="rounded-full text-muted-foreground"
                disabled={!props.canType}
                label={t(() => m.assistant_voice_start())}
                onClick={props.dictation.start}
                quiet={props.mentions?.open}
              >
                <Mic size={16} />
              </IconAction>
            </Show>
            <Show when={props.mentions}>
              <IconAction
                class="rounded-full text-muted-foreground"
                disabled={!props.canType}
                label={t(() => m.assistant_mention_add())}
                onClick={() => field && openMentions(field, menu)}
                quiet={props.mentions?.open}
              >
                <AtSign size={16} />
              </IconAction>
            </Show>
            <Show when={props.images}>
              {(source) => (
                <ImagePicker disabled={!props.canType} quiet={props.mentions?.open} source={source()} />
              )}
            </Show>
            <IconAction
              class="ml-auto rounded-full"
              disabled={!props.answering && !props.canSubmit}
              label={props.answering ? t(() => m.assistant_stop()) : t(() => m.assistant_send())}
              onClick={() => (props.answering ? props.onStop() : props.onSubmit())}
              primary
              quiet={props.mentions?.open}
            >
              <Show fallback={<ArrowUp size={16} />} when={props.answering}>
                <Square size={16} />
              </Show>
            </IconAction>
          </Show>
        </div>
      </InputGroup>
    </div>
  );
}
