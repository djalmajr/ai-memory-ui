// A trava contra o clique que cai em outra coisa: o cartão abriu, chegou, saiu ou
// mudou debaixo do ponteiro, e a pessoa ainda clicava no que estava ali antes. A
// regra está em `DESIGN.md`, "Cartão de ação do assistente".

/** Tempo em que os botões que decidem não aceitam o ponteiro depois de mudar. */
export const SETTLE_MS = 500;

const FOOTER = '[data-testid="assistant-action-footer"]';
const SHOWN_FOOTER = `[data-proposal-id]:not([hidden]) ${FOOTER}`;

export interface ClickGuard {
  /** Liga a trava; devolve como desligar. */
  start: () => () => void;
  /** O lugar das ações acabou de aparecer: chegou um cartão. */
  watch: (dock: HTMLElement) => void;
}

function changesDecision(dock: HTMLElement, { attributeName, target, type }: MutationRecord): boolean {
  if (target === dock) return type === "childList";
  const element = target instanceof Element ? target : target.parentElement;
  if (!element) return false;
  if (attributeName === "hidden") return element.matches("[data-proposal-id], [data-proposal-id] > *");
  return element.closest(FOOTER) !== null && element.closest('[role="status"]') === null;
}

const isRelease = (attribute: string | null): boolean => attribute === "disabled" || attribute === "aria-disabled";

export function createClickGuard(): ClickGuard {
  let dock: HTMLElement | undefined;
  let changedAt = Number.NEGATIVE_INFINITY;
  let clickedAt = Number.NEGATIVE_INFINITY;
  let pressedAt: number | undefined;
  let place: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let typing = false;

  const mark = () => {
    changedAt = performance.now();
    const element = dock;
    element?.setAttribute("data-settling", "");
    clearTimeout(timer);
    timer = setTimeout(() => element?.removeAttribute("data-settling"), SETTLE_MS);
  };

  const mutations = new MutationObserver((changes) => {
    const element = dock;
    // Quem libera o botão digitando o nome já olha para ele: não é mudança que a
    // pessoa não viu, e o clique logo depois é o que ela quer.
    const seen = typing ? changes.filter(({ attributeName }) => !isRelease(attributeName)) : changes;
    if (element && seen.some((change) => changesDecision(element, change))) mark();
  });
  // Um anexo que sai ou a janela que muda também levam os botões a outro ponto.
  const sizes =
    typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(() => {
          const box = dock?.querySelector(SHOWN_FOOTER)?.getBoundingClientRect();
          const now = box && box.height > 0 ? [box.x, box.y, box.width, box.height].map(Math.round).join() : undefined;
          if (now !== undefined && place !== undefined && now !== place) mark();
          place = now;
        });

  const watch = (element: HTMLElement) => {
    dock = element;
    place = undefined;
    mutations.disconnect();
    mutations.observe(element, {
      attributeFilter: ["aria-disabled", "disabled", "hidden"],
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    mark();
    queueMicrotask(() => {
      sizes?.disconnect();
      for (const one of element.parentElement?.children ?? []) sizes?.observe(one);
    });
  };

  const press = () => {
    pressedAt = performance.now();
  };
  const click = (event: MouseEvent) => {
    // Teclado: a pessoa escolheu o botão pelo foco, não pelo lugar.
    if (event.detail === 0) return;
    const now = performance.now();
    const target = event.target as Element;
    const whilePressed = pressedAt !== undefined && changedAt >= pressedAt;
    const second = event.detail > 1 && changedAt >= clickedAt;
    clickedAt = now;
    pressedAt = undefined;
    const decides = target.closest(FOOTER) !== null && dock?.contains(target) === true;
    const stray = decides
      ? now - changedAt < SETTLE_MS || whilePressed || second
      : // Fora dos botões, só o segundo de um duplo: o cartão saiu e deixou outra
        // coisa ali. As setas do "1/2" não andam, e clicar rápido nelas é o uso.
        second && target.closest("#assistant-panel") !== null && target.closest("[data-action-step]") === null;
    if (!stray) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const type = (event: Event) => {
    if (!dock?.contains(event.target as Node)) return;
    typing = true;
    setTimeout(() => {
      typing = false;
    });
  };
  /** A tecla presa repetiria a decisão no que tomou o lugar. */
  const hold = (event: KeyboardEvent) => {
    if (!event.repeat || event.key !== "Enter" || !dock?.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  return {
    start: () => {
      document.addEventListener("pointerdown", press, true);
      document.addEventListener("click", click, true);
      document.addEventListener("keydown", hold, true);
      document.addEventListener("input", type, true);
      return () => {
        document.removeEventListener("pointerdown", press, true);
        document.removeEventListener("click", click, true);
        document.removeEventListener("keydown", hold, true);
        document.removeEventListener("input", type, true);
        mutations.disconnect();
        sizes?.disconnect();
        clearTimeout(timer);
      };
    },
    watch,
  };
}
