// Teste de modelo do popover de ordenação do DataGrid (cartão #25): a grade
// de workspaces (build de fixtures, `VITE_FIXTURES=1`) conduzida pelo
// `browser()` do tear-browser sobre a SPA servida como arquivos.
//
// O modelo cobre o ciclo de vida dos critérios — adicionar, remover,
// reordenar (teclado na alça) e alternar a direção — com a ordem de
// prioridade de cima para baixo, como o popover os mantém. O oráculo é a
// lista de critérios que a própria tape de ações produz (a UI tem de ser
// exatamente essa lista, topo a baixo); o comparador em si não é
// reimplementado — a ordem das linhas é provada só no caso hand-computável
// de um único critério `pages` (valores distintos das fixtures:
// centralit 15, run2biz 41, zomme 214), e o comparador completo já tem
// propriedades em `src/lib/sort.test.ts`.
//
// O build de fixtures é produzida pelo script `npm run test:tear`
// (`vite build --mode development` + `VITE_FIXTURES=1`, saida
// `.tmp/tear/spa-dist`) antes do `tear test`.
//
// Defeitos plantados (prova de que o teste morde, em cópia `soho
// mutation-copy`):
// - `src/components/data-grid.tsx`: `addCriterion` passing o critério novo
//   no COMEÇO da lista (`[criterion, ...sort()]`) — `row-0-column` falha;
//   token do defeito plantado (controle negativo; reproduz a falha só com
//   o defeito plantado, gerado pela corrida do mutante — log:
//   `.tmp/tear/mut-m6-datagrid-addorder.log`):
//   `npx tear test src/components/data-grid.system.ts --test data-grid-sort-model --replay tpbt1_VFBCVAEBuZ_BvOBXct0DAAAFAAAAAAABAgAAAAAAAQUAAAAACLAGxQ`
// - `src/lib/sort.ts`: `sortRows` ignorando `desc` (sempre ascendente) —
//   `pages-order` falha no critério único descendente; token do defeito
//   plantado (log: `.tmp/tear/mut-m7-sort-desc.log`):
//   `npx tear test src/components/data-grid.system.ts --test data-grid-sort-model --replay tpbt1_VFBCVAEBqgarYNsGQZECAAMFAAAAAAADBQAAAACvHAlO`
//
// Observação de execução: em uma rodada de 200 sob pressão de memória da
// máquina (a que antecedeu o reboot de 17/12 14:45), um trial falhou com
// `settle-did-work:ui` (a atividade da página mudou durante a observação do
// settle — intermitência do harness com os observadores do floating-ui do
// popover de ordenação, ~0,3% dos trials). O token daquele trial reproduz
// PASS (a tape não é a causa) e a reexecução inteira (200 rodadas, a mesma
// tape determinística) passou limpa: `.tmp/tear/test-tear-run1-fail.log`
// (falha), `.tmp/tear/grid-fail-replay.log` (replay verde),
// `.tmp/tear/test-tear.log` (reexecução 6/6). Não é bug de produção nem do
// modelo; se recair, reproduzir com o log e reexecutar antes de investigar.
import { assert, choice, test, type Choice } from "@anomaly/tear/mbt";
import { browser } from "@anomaly/tear-browser";

// A SPA de fixtures servida como arquivos estáticos (`spa: true` entrega o
// index.html nos caminhos sem extensão). O `dir` aceita URL; o caminho é
// relativo à pasta do teste (o `tear test` roda com cwd = pasta do arquivo).
const SPA_DIST = new URL("../../.tmp/tear/spa-dist", import.meta.url);

// Colunas ordenáveis da grade de workspaces, na ordem em que o DataGrid as
// oferece (`addCriterion` pega a primeira não usada; a ordem é a de
// `props.columns` da tela).
const COLUMNS = ["name", "projects", "pages", "updated"] as const;
const COLUMN_LABEL: Record<string, string> = {
  name: "Name",
  projects: "Projects",
  pages: "Pages",
  updated: "Updated",
};

type ActInner =
  | { op: "open-sort" }
  | { op: "close-sort" }
  | { op: "add" }
  | { op: "toggle-dir"; target: "Ascending" | "Descending" }
  | { op: "move-up" }
  | { op: "move-down" }
  | { op: "remove-first" }
  | { op: "clear" }
  | { op: "header-click"; column: (typeof COLUMNS)[number] };

type Act = { ui: ActInner };

type Criterion = { column: string; desc: boolean };

type Snap = {
  badge: number;
  heading: string | null;
  pageValues: number[];
  rows: Criterion[];
  sortOpen: boolean;
};

type State = { crit: Criterion[] };

export const ui = browser<void, ActInner, Snap>({
  dir: SPA_DIST,
  spa: true,
  url: "/workspaces",
  observe: (page) =>
    page.evaluate(() => {
      const trigger = Array.from(document.querySelectorAll("button")).find((b) =>
        (b.textContent ?? "").startsWith("Sort"),
      );
      const triggerText = trigger?.textContent ?? "";
      const badgeMatch = triggerText.match(/Sort(\d+)/);
      const sortContent = document.querySelector('[data-sort-list]')?.closest(
        '[data-slot="popover-content"]',
      );
      const rows = Array.from(document.querySelectorAll("[data-sort-row]")).map((row) => {
        const buttons = row.querySelectorAll("button");
        const columnLabel = (buttons[1]?.textContent ?? "").trim();
        const dirLabel = (buttons[2]?.textContent ?? "").trim();
        return {
          column: columnLabel,
          desc: dirLabel === "Descending",
        };
      });
      const heading = sortContent?.querySelector("h4")?.textContent?.trim() ?? null;
      const pageValues = Array.from(document.querySelectorAll("tbody tr")).map(
        (tr) => Number(tr.querySelectorAll("td")[2]?.textContent?.trim() ?? "NaN"),
      );
      return {
        badge: badgeMatch ? Number(badgeMatch[1]) : 0,
        heading,
        pageValues,
        rows,
        // `?.closest` devolve `undefined` sem match: a comparação solta é a
        // que responde "há conteúdo de ordenação no DOM".
        sortOpen: sortContent != null,
      } satisfies Snap;
    }),
  act: (page, a: ActInner) => {
    switch (a.op) {
      case "open-sort":
      case "close-sort":
        return page.evaluate(() => {
          const trigger = Array.from(document.querySelectorAll("button")).find((b) =>
            (b.textContent ?? "").startsWith("Sort"),
          );
          trigger?.click();
        });
      case "add":
        return page.evaluate(() => {
          const content = document
            .querySelector('[data-sort-list]')
            ?.closest('[data-slot="popover-content"]');
          const add = Array.from(content?.querySelectorAll("button") ?? []).find(
            (b) => (b.textContent ?? "").trim() === "Add",
          );
          add?.click();
        });
      case "toggle-dir": {
        const target = a.target;
        return page
          .evaluate(() => {
            const row = document.querySelector("[data-sort-row]");
            const buttons = row?.querySelectorAll("button") ?? [];
            (buttons[2] as HTMLButtonElement | undefined)?.click();
          })
          .then(() => page.waitForSelector('[role="option"]'))
          .then(() =>
            page.evaluate((optionText) => {
              const option = Array.from(document.querySelectorAll('[role="option"]')).find(
                (o) => (o.textContent ?? "").trim() === optionText,
              ) as HTMLButtonElement | undefined;
              option?.click();
            }, target),
          );
      }
      case "move-up":
        return page.evaluate(() => {
          const rows = document.querySelectorAll("[data-sort-row]");
          const last = rows[rows.length - 1];
          const handle = last?.querySelectorAll("button")[0];
          handle?.focus();
          handle?.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "ArrowUp" }),
          );
        });
      case "move-down":
        return page.evaluate(() => {
          const row = document.querySelector("[data-sort-row]");
          const handle = row?.querySelectorAll("button")[0];
          handle?.focus();
          handle?.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "ArrowDown" }),
          );
        });
      case "remove-first":
        return page.evaluate(() => {
          const row = document.querySelector("[data-sort-row]");
          const remove = Array.from(row?.querySelectorAll("button") ?? []).find((b) =>
            (b.getAttribute("aria-label") ?? "").startsWith("Remove sort by"),
          ) as HTMLButtonElement | undefined;
          remove?.click();
        });
      case "clear":
        return page.evaluate(() => {
          const content = document
            .querySelector('[data-sort-list]')
            ?.closest('[data-slot="popover-content"]');
          const clear = Array.from(content?.querySelectorAll("button") ?? []).find(
            (b) => (b.textContent ?? "").trim() === "Clear",
          );
          clear?.click();
        });
      case "header-click":
        // Clique real (pointerdown): fora do painel, fecha o popover de
        // ordenação — o comportamento fiel do usuário.
        return page.locator(`th button[title="${COLUMN_LABEL[a.column]}"]`).first().click();
    }
  },
});

export default test<Act, State, { ui: typeof ui }>({
  id: "data-grid-sort-model",
  maxSteps: 14,
  hosts: { ui },
  // A busca só prova o modelo se o popover de fato foi aberto em alguma
  // rodada; o caso `pages` exige um caminho até o critério único.
  cover: { "sort-open-step": 10, "pages-order-checked": 5 },
  state: () => ({ crit: [] }),
  choices(w): Choice<Act>[] {
    // `w.snapshots.ui` tipado via cast: o `BrowserHost` não declara
    // `snapshotType` (ver o comentário no `popover.tear.tsx`).
    const { sortOpen } = w.snapshots.ui as Snap;
    const { crit } = w.state;
    const out: Choice<Act>[] = [];
    if (!sortOpen) {
      out.push(choice<Act>({ ui: { op: "open-sort" } }, 2));
      // O clique no cabeçalho funciona com o popover fechado (e troca a
      // ordenação para só esta coluna). `pages` com peso maior: o caminho
      // mais curto ao critério único que a invariante de ordem exercita.
      for (const column of COLUMNS) {
        out.push(choice<Act>({ ui: { op: "header-click", column } }, column === "pages" ? 2 : 1));
      }
    } else {
      out.push(choice<Act>({ ui: { op: "close-sort" } }));
      if (crit.length < COLUMNS.length) {
        out.push(choice<Act>({ ui: { op: "add" } }, 2));
      }
      if (crit.length >= 1) {
        out.push(
          choice<Act>(
            { ui: { op: "toggle-dir", target: crit[0]!.desc ? "Ascending" : "Descending" } },
            2,
          ),
          choice<Act>({ ui: { op: "remove-first" } }),
          choice<Act>({ ui: { op: "clear" } }),
        );
      }
      if (crit.length >= 2) {
        out.push(
          choice<Act>({ ui: { op: "move-up" } }),
          choice<Act>({ ui: { op: "move-down" } }),
        );
      }
    }
    return out;
  },
  act(w, a) {
    const inner = (a as Act).ui ?? (a as unknown as ActInner);
    const crit = w.state.crit;
    switch (inner.op) {
      case "add": {
        // `addCriterion`: a primeira coluna ordenável não usada, no fim.
        const next = COLUMNS.find((column) => !crit.some((c) => c.column === column));
        if (next) w.state.crit = [...crit, { column: next, desc: false }];
        break;
      }
      case "toggle-dir":
        // `changeCriterionDirection` na primeira linha.
        if (crit.length > 0) {
          w.state.crit = crit.map((c, index) => (index === 0 ? { ...c, desc: !c.desc } : c));
        }
        break;
      case "move-up": {
        // A última linha sobe uma posição (`moveCriterionByKeyboard` →
        // `moveCriterion(len-1, len-2)`): remove do fim e reinere em `to`
        // (coordenada original — remover do fim não desloca os índices
        // anteriores, então `to` é o índice no array encolhido: len-2 =
        // (len-1)-1).
        if (crit.length >= 2) {
          const next = crit.slice();
          const [moved] = next.splice(next.length - 1, 1);
          next.splice(next.length - 1, 0, moved!);
          w.state.crit = next;
        }
        break;
      }
      case "move-down": {
        // A primeira linha desce uma posição.
        if (crit.length >= 2) {
          const next = crit.slice();
          const [moved] = next.splice(0, 1);
          next.splice(1, 0, moved!);
          w.state.crit = next;
        }
        break;
      }
      case "remove-first":
        w.state.crit = crit.slice(1);
        break;
      case "clear":
        w.state.crit = [];
        break;
      case "header-click": {
        // `cycleColumnSort`: critério único da coluna → cicla desc/sem;
        // qualquer outro estado → só esta coluna, ascendente.
        const column = inner.column;
        if (crit.length === 1 && crit[0]!.column === column) {
          w.state.crit = crit[0]!.desc ? [] : [{ column, desc: true }];
        } else {
          w.state.crit = [{ column, desc: false }];
        }
        break;
      }
      default:
        break; // open-sort / close-sort: não tocam os critérios
    }
    w.hosts.ui.send(inner);
  },
  check(w) {
    const { badge, heading, pageValues, rows, sortOpen } = w.snapshots.ui as Snap;
    const { crit } = w.state;
    // O badge do gatilho conta os critérios, aberto ou fechado.
    assert(badge === crit.length, "badge-count", `badge=${badge} crit=${crit.length}`);
    // Caso hand-computável: critério único `pages` ordena as fixtures
    // (15/41/214) na ordem esperada — sem reimplementar o comparador.
    // Independente do popover: vale em qualquer passo com o critério único.
    if (crit.length === 1 && crit[0]!.column === "pages") {
      w.collect("pages-order-checked");
      const expected = crit[0]!.desc ? [214, 41, 15] : [15, 41, 214];
      assert(
        JSON.stringify(pageValues) === JSON.stringify(expected),
        "pages-order",
        `shown=${JSON.stringify(pageValues)} expected=${JSON.stringify(expected)}`,
      );
    }
    if (!sortOpen) return;
    w.collect("sort-open-step");
    // A lista de critérios é exatamente a que a tape produziu, de cima para
    // baixo (coluna e direção, linha a linha).
    assert(rows.length === crit.length, "row-count", `rows=${rows.length} crit=${crit.length}`);
    rows.forEach((row, index) => {
      const expected = crit[index]!;
      const expectedLabel = COLUMN_LABEL[expected.column] ?? expected.column;
      assert(
        row.column === expectedLabel,
        `row-${index}-column`,
        `shown="${row.column}" expected="${expectedLabel}"`,
      );
      assert(
        row.desc === expected.desc,
        `row-${index}-direction`,
        `shown=${row.desc} expected=${expected.desc}`,
      );
    });
    assert(
      heading === (crit.length > 0 ? "Sort by" : "No sorting applied"),
      "heading",
      `heading="${heading}" crit=${crit.length}`,
    );
  },
});