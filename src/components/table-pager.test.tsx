import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OffsetPager } from "~/components/table-pager";

// jsdom não tem ResizeObserver, que a ScrollArea do rodapé usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("OffsetPager", () => {
  let dispose: (() => void) | undefined;
  afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
  });

  const mount = (props: { canNext: boolean; canPrev: boolean; page: number }) => {
    const onNext = vi.fn();
    const onPrev = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <OffsetPager
          canNext={props.canNext}
          canPrev={props.canPrev}
          nextLabel="Next"
          page={props.page}
          prevLabel="Previous"
          onNext={onNext}
          onPrev={onPrev}
        />
      ),
      host,
    );
    const prev = host.querySelector<HTMLButtonElement>('button[aria-label="Previous"]')!;
    const next = host.querySelector<HTMLButtonElement>('button[aria-label="Next"]')!;
    return { host, next, onNext, onPrev, prev };
  };

  it("disables both arrows at a single page and keeps the disabled token", async () => {
    const { host, next, prev } = mount({ canNext: false, canPrev: false, page: 1 });
    await tick();
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(true);
    expect(prev.className).toContain("disabled:text-muted-foreground");
    expect(next.className).toContain("disabled:text-muted-foreground");
    expect(host.textContent).toContain("1");
  });

  it("enables the arrows it is told to and calls back on click", async () => {
    const { host, next, onNext, onPrev, prev } = mount({ canNext: true, canPrev: true, page: 3 });
    await tick();
    expect(prev.disabled).toBe(false);
    expect(next.disabled).toBe(false);
    prev.click();
    next.click();
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
    // Mesmo estilo do status do TablePager: texto normal, ao lado dos botões.
    const status = [...host.querySelectorAll("div")].find((d) => d.children.length === 0 && /3/.test(d.textContent ?? ""))!;
    expect(status.className).toBe("text-sm font-medium");
    expect(status.nextElementSibling?.querySelector('button[aria-label="Previous"]')).toBe(prev);
  });

  it("only one side enabled at the first page", async () => {
    const { next, prev } = mount({ canNext: true, canPrev: false, page: 1 });
    await tick();
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);
  });
});
