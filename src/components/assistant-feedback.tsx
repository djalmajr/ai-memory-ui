// O que vem embaixo das ações de uma resposta avaliada: o campo do comentário e o que
// aconteceu com o voto. Os dois botões ficam nas ações da mensagem.

import { Show, onCleanup, onSettled } from "solid-js";

import { useGrowingField } from "~/components/assistant-growing-field";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import {
  COMMENT_MAX_CHARS,
  canSendComment,
  closeComment,
  countChars,
  sendComment,
  typeComment,
  voteOf,
  type VoteFailure,
  type VoteOutcome,
} from "~/lib/assistant-feedback";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

/** A contagem só aparece perto do limite. */
const COUNT_FROM = COMMENT_MAX_CHARS - 100;

/** O teclado ainda compõe: as teclas são dele. O Safari só avisa pelo 229. */
export const composing = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;

export function voteFailureText({ on, unsure, why }: VoteFailure): string {
  return t(() => {
    if (why === "gone") return m.assistant_rate_gone();
    if (unsure) {
      if (why === "day_full") return m.assistant_day_full_unsure();
      return on === "comment" ? m.assistant_comment_unsure() : m.assistant_rate_unsure();
    }
    if (why === "day_full") return on === "comment" ? m.assistant_comment_day_full() : m.assistant_rate_day_full();
    return on === "comment" ? m.assistant_comment_failed() : m.assistant_rate_failed();
  });
}

/** O que o leitor de tela diz quando o servidor responde. */
export function voteOutcomeText(outcome: VoteOutcome): string {
  if (typeof outcome === "object") return voteFailureText(outcome);
  return t(() => {
    switch (outcome) {
      case "bad":
        return m.assistant_rated_bad();
      case "good":
        return m.assistant_rated_good();
      case "comment_kept":
        return m.assistant_comment_kept();
      case "comment_not_kept":
        return m.assistant_comment_not_kept();
    }
  });
}

/** O campo abriu fora da vista, com as ações à vista: a conversa anda só o que falta. Quem
 * já foi para outro ponto dela não se move. */
function reveal(form: HTMLElement): void {
  const log = form.closest<HTMLElement>('[role="log"]');
  const actions = form.closest("[data-role]")?.querySelector('[data-action="bad"]');
  if (!log || !actions) return;
  const view = log.getBoundingClientRect();
  const row = actions.getBoundingClientRect();
  if (row.bottom > view.bottom || row.top < view.top) return;
  const below = form.getBoundingClientRect().bottom - view.bottom;
  if (below > 0) log.scrollTop += Math.min(below, row.top - view.top);
}

function CommentField(props: {
  onLeave: () => void;
  onOutcome: (outcome: VoteOutcome | null) => void;
  turnId: string;
}) {
  let field: HTMLTextAreaElement | undefined;
  let form: HTMLDivElement | undefined;
  const vote = () => voteOf(props.turnId);
  const count = () => countChars(vote().text.trim());
  const over = () => count() > COMMENT_MAX_CHARS;
  useGrowingField(() => field, () => vote().text);
  onSettled(() => {
    // No quadro seguinte a conversa que estava no fim já o acompanhou.
    const frame = requestAnimationFrame(() => {
      if (form?.isConnected) reveal(form);
    });
    return () => cancelAnimationFrame(frame);
  });
  // Seja qual for o pedido que o fechou, o campo só devolve o foco que ainda estava nele.
  const { onLeave } = props;
  onCleanup(() => {
    if (form?.contains(document.activeElement)) onLeave();
  });
  const leave = () => closeComment(props.turnId);
  const send = () => {
    if (!canSendComment(vote())) return;
    void sendComment(props.turnId).then(props.onOutcome);
  };
  const labelId = () => `comment-${props.turnId}`;
  return (
    <div
      class="flex w-full flex-col gap-2"
      data-testid="assistant-comment"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || composing(event)) return;
        // Na folha, o Esc é só do campo: não fecha o painel.
        event.preventDefault();
        event.stopPropagation();
        leave();
      }}
      ref={(element) => {
        form = element;
      }}
    >
      <label class="text-sm" for={labelId()}>
        {t(() => m.assistant_comment_label())}
      </label>
      <Textarea
        aria-describedby={`${labelId()}-note`}
        aria-invalid={over() ? "true" : undefined}
        class="max-h-40 min-h-10 resize-none"
        id={labelId()}
        onInput={(event) => typeComment(props.turnId, event.currentTarget.value)}
        onKeyDown={(event) => {
          // As teclas são as do campo de pergunta.
          if (event.key !== "Enter" || event.shiftKey || composing(event)) return;
          event.preventDefault();
          if (!event.repeat) send();
        }}
        readonly={vote().sending}
        ref={(element: HTMLTextAreaElement) => {
          field = element;
        }}
        value={vote().text}
      />
      <Show when={count() >= COUNT_FROM}>
        <p
          class={cn("text-xs tabular-nums", over() ? "text-destructive" : "text-muted-foreground")}
          data-testid="assistant-comment-count"
        >
          {t(() => m.assistant_comment_count({ count: count(), max: COMMENT_MAX_CHARS }))}
        </p>
      </Show>
      <p class="text-xs text-muted-foreground" id={`${labelId()}-note`}>
        {t(() => m.assistant_comment_note())}
      </p>
      <Show when={vote().failure}>
        {(failure) => (
          <p class="text-xs text-destructive" data-testid="assistant-vote-line">
            {voteFailureText(failure())}
          </p>
        )}
      </Show>
      <div class="flex justify-end gap-2">
        <Button aria-label={t(() => m.assistant_comment_close())} onClick={leave} size="sm" type="button" variant="outline">
          {t(() => m.assistant_close())}
        </Button>
        <Button
          aria-label={t(() => m.assistant_comment_send())}
          disabled={!canSendComment(vote())}
          focusableWhenDisabled
          onClick={send}
          size="sm"
          type="button"
        >
          {t(() => m.assistant_send())}
        </Button>
      </div>
    </div>
  );
}

/** O aviso de "Resposta ruim": o que o clique guarda. */
export const rateNoteId = (turnId: string) => `rate-note-${turnId}`;

export function AnswerFeedback(props: {
  /** O campo saiu com o foco dentro. */
  onLeave: () => void;
  onOutcome: (outcome: VoteOutcome | null) => void;
  turnId: string;
}) {
  const vote = () => voteOf(props.turnId);
  /** Sem poder enviar, o campo só continua para o texto escrito não se perder. */
  const asking = () =>
    vote().open && vote().rating === "bad" && (vote().failure?.why !== "gone" || vote().text.trim() !== "");
  const line = () => {
    const { comment, failure, rating } = vote();
    if (failure !== null) return voteFailureText(failure);
    if (rating !== "bad" || comment === null) return null;
    return voteOutcomeText(comment === "kept" ? "comment_kept" : "comment_not_kept");
  };
  return (
    <>
      {/* O botão o descreve ao leitor de tela, e a dica o mostra ao ponteiro. O toque não abre
          dica: numa tela de toque ele fica à vista até a resposta ser marcada como ruim. */}
      <Show when={vote().failure?.why !== "gone"}>
        <p
          class={cn("hidden text-xs text-muted-foreground", vote().rating !== "bad" && "[@media(any-pointer:coarse)]:block")}
          data-testid="assistant-rate-note"
          id={rateNoteId(props.turnId)}
        >
          {t(() => m.assistant_rate_bad_note())}
        </p>
      </Show>
      <Show
        fallback={
          <Show when={line()}>
            {(text) => (
              <p
                class={cn("text-xs", vote().failure ? "text-destructive" : "text-muted-foreground")}
                data-testid="assistant-vote-line"
              >
                {text()}
              </p>
            )}
          </Show>
        }
        when={asking()}
      >
        <CommentField onLeave={props.onLeave} onOutcome={props.onOutcome} turnId={props.turnId} />
      </Show>
    </>
  );
}
