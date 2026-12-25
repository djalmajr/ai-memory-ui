// A trava contra o clique que cai em outra coisa: o cartão abriu, chegou, saiu ou
// mudou debaixo do ponteiro, e a pessoa ainda clicava no que estava ali antes. A
// regra está em `DESIGN.md`, "Cartão de ação do assistente".

/** Tempo em que os botões que decidem não aceitam o ponteiro depois de mudar. */
export const SETTLE_MS = 500;

const FOOTER = '[data-testid="assistant-action-footer"]';
/** As setas do "1/2" e as das versões da pergunta. */
const STEPS = "[data-action-step], [data-version-step]";
const SHOWN_FOOTER = `[data-proposal-id]:not([hidden]) ${FOOTER}`;

export interface ClickGuard {
  /** Liga a trava; devolve como desligar. */
  start: () => () => void;
  /** O lugar das ações acabou de aparecer: chegou um cartão. */
  watch: (dock: HTMLElement) => void;
}

/** O cartão chegou, saiu, abriu, recolheu ou deu lugar a outro. */
function changesCard(dock: HTMLElement, { attributeName, target, type }: MutationRecord): boolean {
  if (target === dock) return type === "childList";
  return attributeName === "hidden" && (target as Element).matches("[data-proposal-id], [data-proposal-id] > *");
}

/** O que a pessoa mirou num botão: o rótulo, se ele aceita clique e onde está. O
 * giro não entra: não tem texto e não muda a largura. */
interface Aim {
  off: boolean;
  place: string;
  text: string;
}

function aimOf(button: HTMLButtonElement): Aim {
  const { height, width, x, y } = button.getBoundingClientRect();
  return {
    off: button.disabled || button.getAttribute("aria-disabled") === "true",
    place: [x, y, width, height].map(Math.round).join(),
    text: button.textContent ?? "",
  };
}

/** Uma tecla e o texto que ela põe no campo chegam quase juntos. */
const KEY_MS = 200;
/** Entram sem ninguém digitar, mesmo com uma tecla logo antes. */
const NOT_TYPED = ["insertFromDrop", "insertReplacementText"];

export function createClickGuard(): ClickGuard {
  let dock: HTMLElement | undefined;
  /** A última mudança do cartão inteiro, e a de cada botão do rodapé. */
  let cardAt = Number.NEGATIVE_INFINITY;
  let buttonAt = new WeakMap<Element, number>();
  let anyAt = Number.NEGATIVE_INFINITY;
  let aims = new Map<HTMLButtonElement, Aim>();
  let clickedAt = Number.NEGATIVE_INFINITY;
  let pressedAt: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let key: { at: number; target: EventTarget | null } | undefined;
  let typing = false;

  const mark = (button?: Element) => {
    anyAt = performance.now();
    if (button) buttonAt.set(button, anyAt);
    else cardAt = anyAt;
    const element = dock;
    element?.setAttribute("data-settling", "");
    clearTimeout(timer);
    timer = setTimeout(() => element?.removeAttribute("data-settling"), SETTLE_MS);
  };

  /** Compara cada botão à vista com o que ele era. */
  const check = () => {
    const now = new Map<HTMLButtonElement, Aim>();
    for (const button of dock?.querySelectorAll<HTMLButtonElement>(`${SHOWN_FOOTER} button`) ?? []) {
      const aim = aimOf(button);
      const before = aims.get(button);
      now.set(button, aim);
      const moved = before === undefined || before.place !== aim.place || before.text !== aim.text;
      // Quem libera o botão digitando o nome já olha para ele: não é mudança que a
      // pessoa não viu, e o clique logo depois é o que ela quer.
      if (moved || (before.off !== aim.off && !typing)) mark(button);
    }
    aims = now;
  };

  const mutations = new MutationObserver((changes) => {
    const element = dock;
    if (element && changes.some((change) => changesCard(element, change))) mark();
    check();
  });
  // Um anexo que sai ou a janela que muda também levam os botões a outro ponto.
  const sizes = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(check);

  const watch = (element: HTMLElement) => {
    dock = element;
    aims = new Map();
    buttonAt = new WeakMap();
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
    const decides = target.closest(FOOTER) !== null && dock?.contains(target) === true;
    const button = target.closest("button");
    /** Só conta o que mudou no botão clicado, ou no cartão inteiro. */
    const changedAt = decides ? Math.max(cardAt, (button && buttonAt.get(button)) ?? cardAt) : anyAt;
    const whilePressed = pressedAt !== undefined && changedAt >= pressedAt;
    const second = event.detail > 1 && changedAt >= clickedAt;
    clickedAt = now;
    pressedAt = undefined;
    const stray = decides
      ? now - changedAt < SETTLE_MS || whilePressed || second
      : // Fora dos botões, só o segundo de um duplo: o cartão saiu e deixou outra
        // coisa ali. As setas não andam, e clicar rápido nelas é o uso.
        second && target.closest("#assistant-panel") !== null && target.closest(STEPS) === null;
    if (!stray) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const keyed = (event: KeyboardEvent) => {
    key = { at: performance.now(), target: event.target };
  };
  /** Colar pelo menu, soltar texto e correção automática não vêm de tecla: ali a
   * pessoa usava o ponteiro, e o clique seguinte pode não ser para o botão. */
  const type = (event: Event) => {
    if (!dock?.contains(event.target as Node)) return;
    const { inputType = "", isComposing = false } = event as Partial<InputEvent>;
    const composed = isComposing || inputType === "insertFromComposition" || inputType === "insertCompositionText";
    const pressed = key?.target === event.target && performance.now() - key.at < KEY_MS;
    if (!composed && (!pressed || NOT_TYPED.includes(inputType))) return;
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
      document.addEventListener("keydown", keyed, true);
      document.addEventListener("input", type, true);
      return () => {
        document.removeEventListener("pointerdown", press, true);
        document.removeEventListener("click", click, true);
        document.removeEventListener("keydown", hold, true);
        document.removeEventListener("keydown", keyed, true);
        document.removeEventListener("input", type, true);
        mutations.disconnect();
        sizes?.disconnect();
        clearTimeout(timer);
      };
    },
    watch,
  };
}
