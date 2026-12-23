import { createSignal } from "solid-js";

import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

const STEP = 16;

/**
 * Divisória entre a tela e o painel do assistente. O valor é a largura do
 * painel em pixels. O `resizable` do Solid UI trabalha em porcentagem da
 * janela; aqui a largura é fixa e só ela é guardada.
 */
export function AssistantResizeHandle(props: {
  controls: string;
  max: number;
  min: number;
  value: number;
  /** `save` só no fim do gesto; o arrasto muda a largura a cada movimento. */
  onResize: (width: number, options: { save: boolean }) => void;
}) {
  const [dragging, setDragging] = createSignal(false);
  let start: { resized: boolean; width: number; x: number } | undefined;

  const clamp = (width: number) => Math.min(Math.max(width, props.min), props.max);

  // A largura à vista pode ser menor que a guardada (janela estreita). Um gesto
  // que não a muda não é uma escolha: não toca na guardada.
  const drag = (event: PointerEvent, save: boolean) => {
    if (!start) return;
    const width = clamp(start.width + start.x - event.clientX);
    start.resized ||= width !== start.width;
    if (start.resized) props.onResize(width, { save });
  };
  const finish = () => {
    start = undefined;
    setDragging(false);
  };

  return (
    <div
      aria-controls={props.controls}
      aria-label={t(() => m.assistant_resize())}
      aria-orientation="vertical"
      aria-valuemax={props.max}
      aria-valuemin={props.min}
      aria-valuenow={props.value}
      class={cn(
        "group/resize fixed top-13 bottom-0 z-30 flex w-px cursor-col-resize touch-none items-center justify-center bg-hairline outline-none select-none",
        "after:absolute after:inset-y-0 after:left-1/2 after:w-3 after:-translate-x-1/2",
        "hover:bg-ring focus-visible:bg-ring focus-visible:ring-1 focus-visible:ring-ring",
        dragging() && "bg-ring",
      )}
      data-dragging={dragging() ? "true" : undefined}
      onKeyDown={(event) => {
        const next = {
          ArrowLeft: props.value + STEP,
          ArrowRight: props.value - STEP,
          End: props.max,
          Home: props.min,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        const width = clamp(next);
        if (width !== props.value) props.onResize(width, { save: true });
      }}
      onPointerCancel={finish}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // Sem isto o arrasto seleciona o texto da tela.
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        start = { resized: false, width: props.value, x: event.clientX };
        setDragging(true);
      }}
      onPointerMove={(event) => drag(event, false)}
      onPointerUp={(event) => {
        drag(event, true);
        finish();
      }}
      role="separator"
      style={{ right: `${props.value}px` }}
      tabindex="0"
    >
      <div
        aria-hidden="true"
        class="z-10 h-6 w-1 shrink-0 rounded-lg bg-border group-hover/resize:bg-ring group-focus-visible/resize:bg-ring"
      />
    </div>
  );
}
