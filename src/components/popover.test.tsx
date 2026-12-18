import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

// Foco do popover no clique fora (correção de `66d2a32`, revisão F2): o
// mousedown num alvo não-focável joga o foco do painel para o `body` depois
// do pointerdown (default action), e o painel só desmonta no flush do Solid —
// o cleanup então não encontra mais o foco no painel. A correção captura
// `hadFocusInPanel` antes de fechar e devolve o foco à âncora num
// `setTimeout(0)` só se o foco caiu no `body` (corrida
// `popover-outside-pointerdown-focus-lost` do Tear, `popover.tear.tsx`).
//
// Este teste é a camada unit (`npm test`) da mesma garantia que o Tear
// provava só na camada tear (revisão F2): as duas asserções do review —
// foco volta à âncora quando cai no `body`; controle focável externo conserva
// o foco. Mutantes que estes testes pegam (rodados no review): M4 (sem
// refocus) derruba o caso (a); M5 (refocus incondicional) derruba o caso (b).
//
// O `blur()` simula o default action do mousedown que tira o foco do painel;
// o `pointerdown` é despachado como `Event` simples (jsdom não tem
// `PointerEvent`), que o listener de capture do documento recebe igual.

import {
  Content as PopoverContent,
  Portal as PopoverPortal,
  Root as PopoverRoot,
  Trigger as PopoverTrigger,
} from "./popover";

const tick = () => new Promise((r) => setTimeout(r, 0));

function mount() {
  const [open, setOpen] = createSignal(true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <div>
        <PopoverRoot gutter={4} onOpenChange={setOpen} open={open()}>
          <PopoverTrigger data-testid="anchor">âncora</PopoverTrigger>
          <PopoverPortal>
            <PopoverContent>
              <button data-testid="inside" type="button">
                dentro
              </button>
            </PopoverContent>
          </PopoverPortal>
        </PopoverRoot>
        <button data-testid="outside" type="button">
          fora
        </button>
      </div>
    ),
    host,
  );
  return { dispose, host };
}

function byTestId(testid: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  if (!el) throw new Error(`elemento ${testid} não encontrado`);
  return el;
}

// pointerdown fora do painel, como o browser o entrega: borbulha até o
// document (o listener de capture do `popover.tsx` ouve lá).
function pointerDownOutside(outside: HTMLElement) {
  outside.dispatchEvent(new Event("pointerdown", { bubbles: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Popover: foco no clique fora (jsdom)", () => {
  it("(a) foco que cai no body volta para a âncora", async () => {
    const { dispose } = mount();
    await tick();

    const anchor = byTestId("anchor");
    const inside = byTestId("inside");
    const outside = byTestId("outside");
    expect(document.body.contains(inside), "painel montado").toBe(true);

    // Foco dentro do painel; o pointerdown fora captura `hadFocusInPanel`
    // antes de fechar, e o `blur()` simula o default action do mousedown que
    // joga o foco para o `body` depois do pointerdown.
    inside.focus();
    pointerDownOutside(outside);
    inside.blur();
    expect(document.activeElement, "foco caiu no body").toBe(document.body);

    await tick(); // flush do Solid (painel desmonta) + setTimeout(0) do refocus
    await tick();

    expect(document.activeElement, "foco voltou à âncora").toBe(anchor);
    dispose();
  });

  it("(b) controle focável externo conserva o foco (sem refocus)", async () => {
    const { dispose } = mount();
    await tick();

    const inside = byTestId("inside");
    const outside = byTestId("outside");

    // O mousedown num botão externo move o foco para ele (default action):
    // o refocus da correção não pode roubar o foco de volta para a âncora.
    inside.focus();
    pointerDownOutside(outside);
    outside.focus();
    expect(document.activeElement, "foco no botão externo").toBe(outside);

    await tick();
    await tick();

    expect(document.activeElement, "o botão externo conserva o foco").toBe(outside);
    dispose();
  });
});