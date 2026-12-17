// Corrida do debounce do cascader (candidata 4 do cartão C4): o termo velho
// aplicado depois da seleção/fechamento. `handleQuery` agenda um timer de
// 200 ms; `close()` limpa os sinais (`query`, `searchTerm`) mas não o timer —
// o timer disparado após o fechamento religa a visão de busca com o termo
// velho (input vazio + lista filtrada). Também cobre "dois filtros em voo":
// digitar dois termos dentro da janela só pode aplicar o último.
//
// Teste de componente (padrão da skill `tear`): o cascader real montado no
// Chromium do tear-browser, sem serviço externo (props de trabalho). A corrida
// fecha-dentro-da-janela é atômica por ação: `type-then-pick` digita e clica
// na mesma ação, antes de o relógio virtual avançar.
//
// Defeito plantado (prova de que o teste morde, em cópia `soho
// mutation-copy`): remover `setQuery("")` do `close()` em
// `src/components/workspace-cascader.tsx` — a invariante
// `reopen-input-cleared` falha (o input volta com o texto velho).
//
// Corrida confirmada no código real por este teste, corrigida em
// `src/components/workspace-cascader.tsx`: o `close()` cancela o timer do
// debounce junto com os sinais — o termo velho não religa mais a visão de
// busca ao reabrir. Contraexemplo mínimo encolhido (3 passos: `open`,
// `type-then-pick`, `open`) e token fixado — reprodução determinística; com
// a correção, o replay passa:
//   npx tear test src/components/workspace-cascader.tear.tsx \
//     --test cascader-debounce-race \
//     --replay tpbt1_VFBCVAEBNNJLzdUMPxgDAAABAAAAAAAEBQAAAAAAAAEAAAAAavkNmw
import { assert, choice, test, type Choice } from "@anomaly/tear/mbt";
import { browser, type Page } from "@anomaly/tear-browser";
import { render } from "@solidjs/web";

// O CSS real do app: sem ele o viewport do `ScrollArea` (`.h-80`) mede altura
// 0 e o virtualizer do cascader não renderiza linhas — o teste veria uma
// página sem layout, não o cascader.
import "~/index.css";

import { WorkspaceProjectCascader } from "~/components/workspace-cascader";
import type { ProjectKey, WorkspaceWithProjects } from "~/lib/types";

// Dados de trabalho do teste. As invariantes comparam a lista exibida com o
// que estes dados implicam (busca do cascader = `includes` do termo em
// `workspace_name`/`project_name`).
const WORKSPACES: WorkspaceWithProjects[] = [
  {
    current: true,
    last_updated: "2026-05-20T14:30:00Z",
    page_count: 15,
    project_count: 2,
    projects: [
      { last_updated: null, page_count: 9, project_name: "api", workspace_name: "apex" },
      { last_updated: null, page_count: 5, project_name: "web", workspace_name: "apex" },
    ],
    workspace_name: "apex",
  },
  {
    last_updated: null,
    page_count: 3,
    project_count: 1,
    projects: [{ last_updated: null, page_count: 3, project_name: "docs", workspace_name: "beta" }],
    workspace_name: "beta",
  },
];

// Hits que o termo produz nestes dados: o workspace próprio quando casa e os
// projetos que casam (ou todos do workspace que casa).
const expectedHits = (term: string): string[] => {
  const q = term.toLowerCase();
  const out: string[] = [];
  for (const ws of WORKSPACES) {
    const wsMatch = ws.workspace_name.toLowerCase().includes(q);
    if (wsMatch) out.push(ws.workspace_name);
    for (const p of ws.projects) {
      if (p.project_name.toLowerCase().includes(q) || wsMatch) {
        out.push(`${ws.workspace_name} / ${p.project_name}`);
      }
    }
  }
  return out;
};

type ActInner =
  | { op: "open" }
  | { op: "type"; text: string }
  | { op: "type-pair"; first: string; second: string }
  | { op: "type-then-pick"; text: string; workspace: string }
  | { op: "pick"; workspace: string };

type Act = { ui: ActInner };

type Snap = {
  expanded: boolean;
  panel: boolean;
  inputValue: string;
  hitsView: boolean;
  columnView: boolean;
  hitTexts: string[];
  picks: string[];
};

type State = {
  lastOp: ActInner["op"] | null;
  lastTerm: string | null;
  lastWorkspace: string | null;
  searched: boolean;
};

const TRIGGER = '[data-testid="workspace-switcher"]';
const CONTENT = '[data-testid="workspace-cascader-content"]';

// Desvio documentado (receita tear-races, "Exit animations under the virtual
// clock"): a seleção da linha é despachada no elemento (`el.click()`), sem
// hit-test nem movimento de mouse. O movimento real dispara `mouseenter` na
// linha, que muda `activeWorkspace` e a contagem do virtualizer de projetos —
// um transitório de contagem alheio a esta corrida (registrado como achado no
// relatório do cartão C4, com token de replay próprio).
const clickRow = (page: Page, workspace: string) =>
  page.evaluate((name) => {
    const content = document.querySelector('[data-testid="workspace-cascader-content"]');
    const button = Array.from(content?.querySelectorAll("button") ?? []).find((b) =>
      (b.textContent ?? "").includes(name),
    );
    button?.click();
  }, workspace);

export const ui = browser<void, ActInner, Snap>({
  build: "vite",
  act: (page, a: ActInner) => {
    switch (a.op) {
      case "open":
        return page.evaluate(
          (sel) => {
            document.querySelector<HTMLButtonElement>(sel)!.click();
          },
          TRIGGER,
        );
      case "type":
        // O input recebe foco no abrir (autofocus do popover).
        return page.keyboard.type(a.text);
      case "type-pair":
        // Dois toques dentro da mesma janela de debounce (o relógio virtual
        // não avança dentro da ação): o input termina com `first + second` e
        // só o último timer pode aplicar.
        return page.keyboard.type(a.first).then(() => page.keyboard.type(a.second));
      case "pick":
        return clickRow(page, a.workspace);
      case "type-then-pick":
        // A corrida: digita e seleciona dentro da janela de 200 ms, tudo na
        // mesma ação (o timer do debounce ainda não disparou).
        return page.keyboard.type(a.text).then(() => clickRow(page, a.workspace));
    }
  },
  observe: (page) =>
    page.evaluate(
      ([contentSel]) => {
        const trigger = document.querySelector('[data-testid="workspace-switcher"]');
        const content = document.querySelector(contentSel);
        const input = content?.querySelector<HTMLInputElement>('input[type="text"]');
        // Visão de colunas tem o grid de duas colunas; a de busca, a lista
        // plana de hits (cada linha um botão com o caminho no <span>).
        const columnView = content?.querySelector('[class*="grid-cols"]') != null;
        const hitTexts = content
          ? Array.from(content.querySelectorAll("button"))
              .map((b) => b.querySelector("span")?.textContent ?? "")
              .filter((text) => text.length > 0)
          : [];
        const picks = (window as unknown as { __cascaderPicks?: string[] }).__cascaderPicks ?? [];
        return {
          columnView: Boolean(columnView),
          expanded: trigger?.getAttribute("aria-expanded") === "true",
          hitsView: content != null && !columnView,
          hitTexts,
          inputValue: input?.value ?? "",
          panel: content !== null,
          picks,
        } satisfies Snap;
      },
      [CONTENT] as const,
    ),
});

export default test<Act, State, { ui: typeof ui }>({
  id: "cascader-debounce-race",
  maxSteps: 12,
  hosts: { ui },
  state: () => ({ lastOp: null, lastTerm: null, lastWorkspace: null, searched: false }),
  choices(w): Choice<Act>[] {
    // `w.snapshots.ui` tipado via cast: o `BrowserHost` não declara
    // `snapshotType` (ver o comentário no `popover.tear.tsx`).
    const { hitsView, inputValue, panel, hitTexts } = w.snapshots.ui as Snap;
    if (!panel) {
      // Só abrir: com o painel fechado não há o que digitar nem selecionar.
      return [choice<Act>({ ui: { op: "open" } }, 1)];
    }
    // Só oferece seleção sobre o que está na tela: na visão de colunas, as
    // linhas de workspace; na de busca, os workspaces dos hits. Uma seleção
    // sobre linha inexistente seria um no-op (e a invariante de alcance
    // pegaria o vazio).
    const pickTargets = hitsView
      ? Array.from(
          new Set(
            hitTexts
              .map((hit) => hit.split("/")[0]?.trim() ?? "")
              .filter((name) => WORKSPACES.some((ws) => ws.workspace_name === name)),
          ),
        )
      : WORKSPACES.map((ws) => ws.workspace_name);
    const out: Choice<Act>[] = pickTargets.map((workspace) =>
      choice<Act>({ ui: { op: "pick", workspace } }),
    );
    // Digitar só com o input vazio e a visão de colunas (a primeira
    // digitação da sessão): o termo aplicado pelo app é o valor inteiro do
    // input, e acumular texto entre ações tornaria o termo esperado
    // ambíguo. `type-then-pick` é a corrida: digita e seleciona dentro da
    // janela de debounce.
    if (inputValue === "" && !hitsView) {
      out.push(
        choice<Act>({ ui: { op: "type", text: "ap" } }, 2),
        choice<Act>({ ui: { op: "type-pair", first: "a", second: "p" } }),
        choice<Act>({ ui: { op: "type-then-pick", text: "ap", workspace: "beta" } }, 2),
      );
    }
    return out;
  },
  act(w, a) {
    const inner = (a as Act).ui ?? (a as unknown as ActInner);
    w.state.lastOp = inner.op;
    w.state.lastWorkspace =
      inner.op === "pick" || inner.op === "type-then-pick" ? inner.workspace : w.state.lastWorkspace;
    w.state.searched =
      inner.op === "open" ? false : inner.op === "type" || inner.op === "type-pair" || inner.op === "type-then-pick";
    w.state.lastTerm =
      inner.op === "type"
        ? inner.text
        : inner.op === "type-pair"
          ? inner.first + inner.second
          : inner.op === "type-then-pick"
            ? inner.text
            : w.state.lastTerm;
    w.hosts.ui.send(inner);
  },
  check(w) {
    const { columnView, expanded, hitTexts, hitsView, inputValue, panel, picks } =
      w.snapshots.ui as Snap;
    const { lastOp, lastTerm, lastWorkspace, searched } = w.state;
    assert(expanded === panel, "expanded-matches-panel", `expanded=${expanded} panel=${panel}`);
    if (!panel) return;

    if (lastOp === "pick" || lastOp === "type-then-pick") {
      // Alcance: a seleção registrada de fato (ação inalcançável passaria
      // vazia). O alvo é o da última ação de seleção.
      const target = lastWorkspace;
      assert(
        target !== null && picks.includes(target),
        "pick-reached",
        `target=${target} picks=${JSON.stringify(picks)}`,
      );
    }

    if (hitsView) {
      if (!searched) {
        // Visão de busca sem digitação nesta sessão de abertura: o termo
        // velho do timer sobrevivente ao `close()` religou a busca. O input
        // vazio é o que o `close()` real deixa (só o timer sobrevive); um
        // input não vazio aqui é o defeito plantado (`setQuery("")` removido
        // do `close()`), que falha de forma dura antes da corrida mascarada.
        assert(inputValue === "", "reopen-input-cleared", `inputValue="${inputValue}"`);
        // Corrida confirmada por este teste (token no cabeçalho), corrigida:
        // `close()` cancela o timer de debounce. Visão de busca sem digitação
        // nesta sessão de abertura só o timer velho sobrevivente explica —
        // não pode mais acontecer.
        assert(
          false,
          "stale-debounce-after-pick",
          `hitsView sem busca na sessão; hits=${JSON.stringify(hitTexts)}`,
        );
      }
      // Busca ativa e digitada nesta sessão: todo hit exibido casa com o
      // último termo aplicado — nunca um termo velho nem uma mistura dos
      // dois (`type-pair`).
      assert(
        lastTerm !== null && lastTerm.trim().length > 0,
        "hits-have-a-term",
        `hits=${JSON.stringify(hitTexts)} lastTerm=${JSON.stringify(lastTerm)}`,
      );
      const q = lastTerm!.toLowerCase();
      const normalized = hitTexts.map((hit) => {
        const parts = hit.split("/").map((part) => part.trim());
        return parts.length > 1 ? `${parts[0]} / ${parts[1]}` : parts[0]!;
      });
      for (const hit of normalized) {
        const [name, project] = hit.split(" / ");
        const matches =
          name!.toLowerCase().includes(q) ||
          (project !== undefined && project.toLowerCase().includes(q));
        assert(matches, "hit-matches-last-term", `hit="${hit}" term="${lastTerm}"`);
      }
      // A lista exibida é exatamente a que o termo produz nestes dados.
      const shown = [...normalized].sort();
      const expected = expectedHits(lastTerm!).sort();
      assert(
        JSON.stringify(shown) === JSON.stringify(expected),
        "hits-exact",
        `shown=${JSON.stringify(shown)} expected=${JSON.stringify(expected)} term="${lastTerm}"`,
      );
      return;
    }

    // Visão de colunas (busca inativa): o input tem de estar vazio — depois
    // de uma seleção, reabrir nunca traz o termo velho de volta.
    assert(inputValue === "", "reopen-input-cleared", `inputValue="${inputValue}"`);
    void columnView;
  },
});

export function mount(root: HTMLElement): void {
  const picks: string[] = [];
  (window as unknown as { __cascaderPicks?: string[] }).__cascaderPicks = picks;
  const onSelectProject = (key: ProjectKey): void => {
    picks.push(`${key.workspace} / ${key.project}`);
  };
  const onSelectWorkspace = (workspace: string): void => {
    picks.push(workspace);
  };
  render(
    () => (
      <WorkspaceProjectCascader
        currentProject={null}
        currentWorkspace="apex"
        onSelectProject={onSelectProject}
        onSelectWorkspace={onSelectWorkspace}
        workspaces={WORKSPACES}
      />
    ),
    root,
  );
}