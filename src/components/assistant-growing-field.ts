import { createEffect, onSettled } from "solid-js";

const sizesItself = () => globalThis.CSS?.supports?.("field-sizing", "content") === true;

function grow(field: HTMLTextAreaElement): void {
  field.style.height = "0px";
  field.style.height = `${field.scrollHeight}px`;
}

/** Navegador sem `field-sizing`: a altura do campo acompanha o texto e a
 * largura por medida. Chame no corpo do componente dono do campo. */
export function useGrowingField(field: () => HTMLTextAreaElement | undefined, text: () => string): void {
  createEffect(text, () => {
    const element = field();
    if (element && !sizesItself()) grow(element);
  });

  // Com o painel escondido a medida é zero, e outra largura quebra o texto em
  // outras linhas. Abrir também muda a largura: de zero para a do painel.
  onSettled(() => {
    const element = field();
    if (!element || sizesItself()) return;
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      if (width > 0) grow(element);
    });
    observer.observe(element);
    return () => observer.disconnect();
  });
}
