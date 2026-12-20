// Corrida do delete + refetch da tela Access (candidata 2 do cartão C4):
// `confirmDelete` em `src/screens/access.tsx` guarda o duplo clique só pelo
// signal `deletePending` — e no Solid 2 escrita de signal só é visível
// depois do flush (AGENTS.md). Dois cliques no mesmo tick dos dois
// `confirm`s podem passar pela guarda e disparar dois revokes; e o refetch
// da lista precisa devolver a lista PÓS-escrita (a chave excluída some).
//
// A montagem é o bootstrap real do app em miniatura: `QueryClientProvider` +
// `RouterProvider` com a árvore de rotas gerada, guard de auth do `__root`
// (`ensureTier` → `GET /auth/me`) e a tela de acesso em `/access`. O engine
// é um serviço substituto na borda de rede (o `fetch` é reescrito no mount
// para a URL do serviço — receita tear-races para API na mesma origem).
//
// Defeito plantado (prova de que o teste morde, em cópia `soho
// mutation-copy`): em `src/screens/access.tsx`, mover `void credsQ.refetch()`
// para antes do `await excludeMyCredential(...)` — o refetch cruza a escrita
// e a invariante `list-reflects-delete` falha (a chave continua na lista).
//
// Corrida confirmada no código real por este teste, corrigida em
// `src/screens/access.tsx`: a guarda do duplo clique agora é a trava
// compartilhada `exclusive` (`src/lib/exclusive.ts`), ligada antes do
// primeiro `await` — a escrita escalonada do Solid 2 não deixa mais o sinal
// `deletePending` passar batido. Dois cliques no confirm no MESMO tick
// disparam UM revoke;
// cliques em tasks separadas continuavam protegidos (o flush acontece entre
// eles). Contraexemplo encolhido (creds → `open-delete` → `double-confirm`,
// revokes=2) e token fixado — reprodução determinística; com a correção, o
// replay passa (o build de teste usa
// `NODE_ENV=development VITE_FIXTURES=1`):
//   NODE_ENV=development VITE_FIXTURES=1 npx tear test src/screens/access.tear.tsx \
//     --test access-delete-race \
//     --replay tpbt1_VFBCVAEBZ5Yb-zNh5B8DAAABAAAAAAAAAQAAAAAAAAIAAAAA7zeJ0Q
import { assert, choice, test, type Choice, type TestAction } from "@anomaly/tear/mbt";
import { browser } from "@anomaly/tear-browser";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { RouterProvider, createRouter } from "@tanstack/solid-router";
import { render } from "@solidjs/web";

import { ensureTier, setFixtureAuthMe } from "~/lib/auth";

import "~/index.css";

import { routeTree } from "~/routeTree.gen";

const CRED_1 = {
  created_at: 1_700_000_000_000_000,
  id: "cred-1",
  label: "deploy-key",
  last_used_at: null,
  preview: "…1234",
  revoked_at: null,
  user_id: "u-1",
};
const CRED_2 = {
  created_at: 1_700_100_000_000_000,
  id: "cred-2",
  label: "ci-key",
  last_used_at: null,
  preview: "…5678",
  revoked_at: null,
  user_id: "u-1",
};

// Auth síncrono de fixtures (o build de testes roda com `NODE_ENV=development`
// + `VITE_FIXTURES=1`): `fetchAuthMe` devolve o override abaixo sem rede — o
// guard de rota resolve na mesma cadeia de tarefas do boot, sem fetch em voo
// cruzando a observação do settle (`settle-did-work`). O engine continua
// serviço substituto para as rotas de management.
const FIXTURE_USER = {
  capabilities: {
    admin: false,
    normal_read: true,
    normal_write: true,
    user_management: false,
  },
  must_change_password: false,
  name: null,
  role: "user",
  username: "alice",
  via: "session",
} as const;

type ActInner =
  | { op: "open-delete" }
  | { op: "confirm" }
  | { op: "double-confirm" }
  | { op: "open-rename" }
  | { op: "type-rename" }
  | { op: "save-rename" }
  | { op: "double-save-rename" };
type EngineReply = { call: string; part: { json?: unknown; status: number } };
type Act = { ui: ActInner } | { engine: EngineReply } | TestAction;

type Snap = {
  bodyText: string;
  credLabels: string[];
  dialog: boolean;
  grid: boolean;
};

type State = {
  confirmSent: boolean;
  credsReplies: number;
  dialogOpened: boolean;
  renameOpened: boolean;
  renameReplied: boolean;
  renameSent: boolean;
  renameTyped: boolean;
  revokeReplied: boolean;
};

const isRevoke = (c: { method: string; path: string }) =>
  c.method === "POST" && c.path.includes("/revoke");
const isCredsGet = (c: { method: string; path: string }) =>
  c.method === "GET" && c.path.includes("/credentials") && !c.path.includes("/revoke");
const isRenamePatch = (c: { method: string; path: string }) =>
  c.method === "PATCH" && c.path.includes("/credentials/");

export const ui = browser<void, ActInner, Snap>({
  build: "vite",
  spa: true,
  url: "/access",
  act: (page, a: ActInner) => {
    if (a.op === "open-delete") {
      return page.evaluate(() => {
        const row = Array.from(document.querySelectorAll("button")).find(
          (b) => b.getAttribute("aria-label") === "Delete",
        );
        row?.click();
      });
    }
    if (a.op === "open-rename") {
      return page.evaluate(() => {
        const row = Array.from(document.querySelectorAll("tbody tr")).find((tr) =>
          tr.textContent?.includes("deploy-key"),
        );
        const button = Array.from(row?.querySelectorAll("button") ?? []).find(
          (b) => b.getAttribute("aria-label") === "Rename",
        );
        button?.click();
      });
    }
    if (a.op === "type-rename") {
      return page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        const input = dialog?.querySelector<HTMLInputElement>("input");
        if (input) {
          input.value = "renamed-key";
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
      });
    }
    if (a.op === "save-rename" || a.op === "double-save-rename") {
      return page.evaluate((isDouble) => {
        const dialog = document.querySelector('[role="dialog"]');
        const buttons = Array.from(dialog?.querySelectorAll("button") ?? []).filter(
          (b) => (b.textContent ?? "").trim() === "Save",
        );
        buttons[0]?.click();
        if (isDouble) buttons[0]?.click();
      }, a.op === "double-save-rename");
    }
    if (a.op === "confirm") {
      // Um clique só: o fluxo normal — a guarda vale para cliques em tasks
      // separadas (o flush das escritas acontece entre eles).
      return page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        const buttons = Array.from(dialog?.querySelectorAll("button") ?? []).filter(
          (b) => (b.textContent ?? "").trim() === "Delete",
        );
        buttons[0]?.click();
      });
    }
    // Os dois cliques no MESMO tick — antes do flush das escritas de signal
    // (a guarda `deletePending` só é visível depois do microtask).
    return page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      const buttons = Array.from(dialog?.querySelectorAll("button") ?? []).filter(
        (b) => (b.textContent ?? "").trim() === "Delete",
      );
      buttons[0]?.click();
      buttons[0]?.click();
    });
  },
  observe: (page) =>
    page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      // Rótulos das linhas da grade (a primeira célula de cada linha).
      const rows = Array.from(document.querySelectorAll("tbody tr"));
      const credLabels = rows
        .map((tr) => tr.querySelector("td")?.textContent?.trim() ?? "")
        .filter((text) => text.length > 0);
      return {
        bodyText: document.body.textContent ?? "",
        credLabels,
        dialog: dialog !== null,
        grid: document.querySelector("table") !== null,
      } satisfies Snap;
    }),
});

export default test<Act, State, { ui: typeof ui }>({
  id: "access-delete-race",
  maxSteps: 24,
  cover: { rename: 0 },
  hosts: { ui },
  services: ["engine"],
  state: () => ({
    confirmSent: false,
    credsReplies: 0,
    dialogOpened: false,
    renameOpened: false,
    renameReplied: false,
    renameSent: false,
    renameTyped: false,
    revokeReplied: false,
  }),
  choices(w): Choice<Act>[] {
    // `w.snapshots.ui` tipado via cast: o `BrowserHost` não declara
    // `snapshotType` (ver o comentário no `popover.tear.tsx`).
    const { dialog, grid } = w.snapshots.ui as Snap;
    const { confirmSent, credsReplies, dialogOpened, renameOpened, renameReplied, renameSent, renameTyped, revokeReplied } = w.state;
    const calls = w.calls;
    const out: Choice<Act>[] = [];

    const credsCall = calls.find(isCredsGet);
    if (credsCall && credsReplies === 0) {
      out.push(
        choice<Act>(
          { engine: { call: credsCall.id, part: { json: { credentials: [CRED_1, CRED_2] }, status: 200 } } },
          4,
        ),
      );
    }
    if (credsReplies > 0 && grid && !dialogOpened && !renameOpened && !dialog) {
      out.push(
        choice<Act>({ ui: { op: "open-delete" } }, 3),
        choice<Act>({ ui: { op: "open-rename" } }, 2),
      );
    }
    if (dialog && renameOpened && !renameTyped) {
      out.push(choice<Act>({ ui: { op: "type-rename" } }, 4));
    }
    if (dialog && renameTyped && !renameSent) {
      out.push(
        choice<Act>({ ui: { op: "save-rename" } }, 4),
        choice<Act>({ ui: { op: "double-save-rename" } }, 1),
      );
    }
    if (dialog && dialogOpened) {
      // Os dois caminhos de confirmação: o duplo-clique no mesmo tick (a
      // corrida confirmada) e o clique simples (o fluxo normal, que leva a
      // invariante do refetch). O peso maior do simples dá à busca mais
      // rodadas pela invariante — a corrida mascarada encerra a rodada cedo.
      out.push(
        choice<Act>({ ui: { op: "double-confirm" } }, 2),
        choice<Act>({ ui: { op: "confirm" } }, 4),
      );
    }
    // Responde os revokes abertos (um ou dois — a corrida decide).
    for (const call of calls.filter(isRevoke)) {
      out.push(choice<Act>({ engine: { call: call.id, part: { status: 204 } } }, 2));
    }
    if (!renameReplied) {
      for (const call of calls.filter(isRenamePatch)) {
        out.push(
          choice<Act>(
            { engine: { call: call.id, part: { json: { id: "cred-1", label: "renamed-key" }, status: 200 } } },
            3,
          ),
        );
      }
    }
    // O refetch da lista responde o que o serviço sabe no momento da
    // resposta: antes da escrita resolvida, a lista pré-escrita; depois, a
    // pós-escrita. Com o código real o refetch só abre depois da escrita.
    const refetch = calls.find(isCredsGet);
    if (refetch && (confirmSent || renameSent) && credsReplies >= 1) {
      out.push(
        choice<Act>(
          {
            engine: {
              call: refetch.id,
              part: {
                json: {
                  credentials: renameSent
                    ? renameReplied
                      ? [{ ...CRED_1, label: "renamed-key" }, CRED_2]
                      : [CRED_1, CRED_2]
                    : revokeReplied
                      ? [CRED_2]
                      : [CRED_1, CRED_2],
                },
                status: 200,
              },
            },
          },
          3,
        ),
      );
    }
    return out;
  },
  act(w, a) {
    const whole = a as { engine?: EngineReply; ui?: ActInner };
    if (whole.ui) {
      const inner = whole.ui;
      if (inner.op === "open-delete") w.state.dialogOpened = true;
      if (inner.op === "open-rename") w.state.renameOpened = true;
      if (inner.op === "type-rename") w.state.renameTyped = true;
      if (inner.op === "save-rename" || inner.op === "double-save-rename") w.state.renameSent = true;
      if (inner.op === "confirm" || inner.op === "double-confirm") w.state.confirmSent = true;
      w.hosts.ui.send(inner);
      return;
    }
    if (whole.engine) {
      const reply = whole.engine;
      const json = reply.part.json as
        | { credentials?: unknown[]; username?: string; label?: string }
        | undefined;
      if (reply.part.status === 200 && Array.isArray(json?.credentials)) {
        w.state.credsReplies += 1;
      }
      if (reply.part.status === 204) w.state.revokeReplied = true;
      if (reply.part.status === 200 && json?.label === "renamed-key") w.state.renameReplied = true;
      w.services.engine.reply(reply.call, reply.part);
    }
  },
  check(w) {
    const { credLabels, dialog, grid } = w.snapshots.ui as Snap;
    const { confirmSent, credsReplies, dialogOpened, renameOpened, renameReplied, renameSent } = w.state;
    const calls = w.calls;
    // Alcance: o fluxo até o dialog de delete de fato aconteceu (ação
    // inalcançável passaria vazia).
    if (dialogOpened) {
      assert(
        credsReplies > 0 && grid,
        "flow-reached-grid",
        `creds=${credsReplies} grid=${grid}`,
      );
    }
    if (renameOpened) {
      assert(credsReplies > 0 && grid, "rename-flow-reached-grid", `creds=${credsReplies} grid=${grid}`);
    }
    if (renameSent) {
      w.collect("rename");
      if (dialog) {
        const patches = calls.filter(isRenamePatch);
        assert(patches.length <= 1, "double-rename-same-tick", `patches=${patches.length}`);
        return;
      }
      assert(renameReplied, "rename-request-replied", `replied=${renameReplied}`);
      assert(credsReplies >= 2, "rename-refetch-happened", `creds=${credsReplies}`);
      assert(credLabels.includes("renamed-key"), "list-reflects-rename", `labels=${JSON.stringify(credLabels)}`);
      return;
    }
    if (!confirmSent) return;

    // A corrida, no instante imediato aos cliques (o dialog só fecha depois
    // do revoke resolver): os revokes abertos. Com a guarda `deletePending`
    // valendo para cliques no mesmo tick, um; vencida pela escrita
    // escalonada do Solid 2, dois.
    if (dialog) {
      const revokes = calls.filter(isRevoke);
      // Corrida confirmada por este teste (token no cabeçalho), corrigida:
      // guarda síncrona em `confirmDelete` — dois cliques no mesmo tick
      // emitem um revoke só.
      assert(revokes.length <= 1, "double-revoke-same-tick", `revokes=${revokes.length}`);
      return;
    }

    // Depois das respostas e do refetch: a lista reflete a escrita — a chave
    // excluída saiu da grade (o refetch devolveu a lista pós-escrita).
    if (credsReplies >= 2) {
      assert(
        !credLabels.includes("deploy-key"),
        "list-reflects-delete",
        `labels=${JSON.stringify(credLabels)}`,
      );
    }
  },
});

export function mount(root: HTMLElement, ctx: { urls: Readonly<Record<string, string>> }): void {
  const engineUrl = ctx.urls.engine ?? "";
  const realFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === "string" && /^\/(admin|auth|management|api\/v1)(\/|\?|#|$)/.test(input)) {
      return realFetch(`${engineUrl}${input}`, init);
    }
    return realFetch(input, init);
  };
  // Auth síncrono de fixtures: o guard de rota resolve sem rede na cadeia de
  // tarefas do boot (tier `user` → `MyKeysBody`).
  setFixtureAuthMe(FIXTURE_USER);
  // Pré-aquece o guard de auth para a cadeia do boot já nascer resolvida.
  void ensureTier();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: 5 * 60_000, retry: 0, staleTime: 15_000 } },
  });
  const router = createRouter({ routeTree });
  render(
    () => (
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    ),
    root,
  );
}