// Corrida do popover (candidata 5 do cartão C4): pointer-down externo e Esc
// fechando enquanto o foco se move, com o foco de volta ao gatilho — a mesma
// classe de defeito que o commit 2f6fca2 corrigiu no popover do grafo
// (`src/screens/graph.tsx`): o mousedown num alvo não-focável joga o foco do
// painel para o `body` depois do pointerdown, e quem fecha o painel perde o
// foco para o body.
//
// Teste de componente (padrão da skill `tear`): o popover real montado no
// Chromium do tear-browser; as ações e a ordem vêm do agendador do tear.
//
// Defeito plantado (prova de que o teste morde, em cópia `soho
// mutation-copy`): remover o `anchor.focus()` do handler de Escape em
// `src/components/popover.tsx` — a invariante `escape-returns-focus` falha.
//
// Corrida confirmada no código real (não corrigida, por decisão do orquestrador):
// com o foco dentro do painel, pointer-down externo joga o foco para o `body`.
// Contraexemplo mínimo encolhido (2 passos: `open`, `pointerdown-body`) e
// token fixado — reprodução determinística:
//   npx tear test src/components/popover.tear.tsx --test popover-focus \
//     --replay tpbt1_VFBCVAEByf-69XcRWbACAAABAAAAAAACBQAAAACLIicZ
// (o token cai como `knownBug` mascarado até a correção; `--masks skip`
// mantém a busca explorando além dele.)
import { assert, choice, knownBug, test, type Choice } from "@anomaly/tear/mbt";
import { browser } from "@anomaly/tear-browser";
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";

import { Content, Portal, Root, Trigger } from "~/components/popover";

type ActInner =
  | { op: "open" }
  | { op: "escape" }
  | { op: "pointerdown-body" }
  | { op: "pointerdown-button" }
  | { op: "focus-panel" };

type Act = { ui: ActInner };

type Snap = {
  expanded: boolean;
  panel: boolean;
  focus: "trigger" | "panel-button" | "outside-button" | "body" | "other";
};

type State = { lastOp: ActInner["op"] | null };

export const ui = browser<void, ActInner, Snap>({
  build: "vite",
  act: (page, a: ActInner) => {
    switch (a.op) {
      case "open":
        return page.evaluate(() => {
          document.querySelector<HTMLButtonElement>('[data-testid="pop-trigger"]')!.click();
        });
      case "escape":
        return page.keyboard.press("Escape");
      case "pointerdown-body":
        // Mousedown real num alvo não-focável: o default action joga o foco
        // para o `body` depois do pointerdown (o coração da corrida).
        return page.mouse.click(600, 400);
      case "pointerdown-button":
        // Mousedown real num controle focável externo: o foco migra para ele.
        return page.locator('[data-testid="pop-outside"]').click();
      case "focus-panel":
        return page.evaluate(() => {
          document.querySelector<HTMLElement>('[data-testid="pop-inside"]')?.focus();
        });
    }
  },
  observe: (page) =>
    page.evaluate(() => {
      const active = document.activeElement;
      const testid = active instanceof HTMLElement ? active.getAttribute("data-testid") : null;
      return {
        expanded:
          document.querySelector('[data-testid="pop-trigger"]')?.getAttribute("aria-expanded") ===
          "true",
        panel: document.querySelector('[data-testid="pop-content"]') !== null,
        focus:
          testid === "pop-trigger"
            ? "trigger"
            : testid === "pop-inside"
              ? "panel-button"
              : testid === "pop-outside"
                ? "outside-button"
                : active === document.body
                  ? "body"
                  : "other",
      } satisfies Snap;
    }),
});

export default test<Act, State, { ui: typeof ui }>({
  id: "popover-focus",
  maxSteps: 10,
  hosts: { ui },
  state: () => ({ lastOp: null }),
  choices(w): Choice<Act>[] {
    // `w.snapshots.ui` tipado: o `BrowserHost` não declara `snapshotType`,
    // então `SnapshotsOf` cai em `unknown`; o cast nomeia o snapshot do nó.
    const { panel } = w.snapshots.ui as Snap;
    // Abre sempre; as ações do painel só com ele aberto (um controle fechado
    // não se opera — ação inalcançável passaria vazia). Ações roteadas pela
    // chave do nó (`{ ui: … }`).
    const out: Choice<Act>[] = [choice<Act>({ ui: { op: "open" } }, 2)];
    if (panel) {
      out.push(
        choice<Act>({ ui: { op: "escape" } }, 2),
        choice<Act>({ ui: { op: "pointerdown-body" } }, 2),
        choice<Act>({ ui: { op: "pointerdown-button" } }),
        choice<Act>({ ui: { op: "focus-panel" } }),
      );
    }
    return out;
  },
  act(w, a) {
    // O act customizado apenas registra o comando; o roteamento continua
    // pela chave do nó. `a` chega como o comando completo (`{ ui: … }`) ou
    // como a ação de dentro — os dois formas são aceitas.
    const inner = (a as Act).ui ?? (a as unknown as ActInner);
    w.state.lastOp = inner.op;
    w.hosts.ui.send(inner);
  },
  check(w) {
    const { expanded, panel, focus } = w.snapshots.ui as Snap;
    const { lastOp } = w.state;
    // aria-expanded e a presença do painel nunca divergem.
    assert(expanded === panel, "expanded-matches-panel", `expanded=${expanded} panel=${panel}`);
    if (panel) {
      // Aberto: o popover move o foco para dentro ao abrir.
      assert(focus !== "trigger", "open-moves-focus-in", `focus=${focus}`);
      return;
    }
    switch (lastOp) {
      case "escape":
        // Ciclo de vida documentado: fecha com Esc e devolve o foco ao gatilho.
        assert(focus === "trigger", "escape-returns-focus", `focus=${focus}`);
        break;
      case "pointerdown-body":
        // A classe de defeito do 2f6fca2: com o foco dentro do painel, o
        // pointer-down no body fecha e o mousedown joga o foco para o body.
        // A intenção do componente (cleanup: `panel.contains(activeElement)
        // && anchor.focus()`) é devolver o foco ao gatilho.
        if (focus !== "trigger") {
          // Corrida real, registrada e mascarada (token acima); o orquestrador
          // decide a correção (o fix do grafo 2f6fca2 é o padrão: capturar
          // `hadFocusInPanel` antes de fechar e devolver o foco se ele caiu
          // no body).
          knownBug("popover-outside-pointerdown-focus-lost", { issue: "C4" });
        }
        break;
      case "pointerdown-button":
        // Pointer-down num controle focável externo: o foco migra para ele e
        // não é roubado de volta (mesma regra do fix do grafo).
        assert(focus === "outside-button", "outside-focusable-keeps-focus", `focus=${focus}`);
        break;
      default:
        break;
    }
  },
});

export function mount(root: HTMLElement): void {
  const [open, setOpen] = createSignal(false);
  render(
    () => (
      <div class="flex flex-col gap-2 p-4">
        <Root gutter={4} onOpenChange={setOpen} open={open()}>
          <Trigger class="border px-2 py-1" data-testid="pop-trigger" type="button">
            Abrir
          </Trigger>
          <Portal>
            <Content class="w-64 p-4" data-testid="pop-content">
              <button autofocus data-testid="pop-inside" type="button">
                Dentro
              </button>
            </Content>
          </Portal>
        </Root>
        <button
          class="border px-2 py-1"
          data-testid="pop-outside"
          style={{ left: "400px", position: "absolute", top: "300px" }}
          type="button"
        >
          Fora
        </button>
      </div>
    ),
    root,
  );
}