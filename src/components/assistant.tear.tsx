// O painel do assistente no Chromium, com o app real em volta (roteador, cache,
// `Shell`, `AssistantDock`): respostas, confirmações e ditado chegam enquanto a
// pessoa navega, fecha, reabre, para e refaz. O engine é um serviço simulado na
// borda da rede; o microfone também é simulado. Alcance, mutantes e comandos em
// `src/components/assistant-tear.md`. Sem a folha de estilo: nada aqui mede
// aparência, e as animações dobravam o tempo de cada rodada.
import {
  assert,
  choice,
  chunk,
  reply,
  test,
  type Choice,
  type ServicePart,
  type TestAction,
} from "@anomaly/tear/mbt";
import { browser } from "@anomaly/tear-browser";
import { render } from "@solidjs/web";
import { QueryClientProvider } from "@tanstack/solid-query";
import { RouterProvider, createMemoryHistory } from "@tanstack/solid-router";

import { applyServerIdentity, authMe, type AuthMe } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";
import { createAppRouter } from "~/router";

type Person = "ana" | "bob";
type CardClick = "confirm" | "discard";
type Piece = "step" | "text" | "blank" | "proposal" | "answer" | "error" | "done";

type Ui =
  | { op: "toggle" }
  | { op: "close" }
  | { op: "go"; to: string }
  | { op: "ask"; text: string }
  | { op: "press"; label: string }
  | { op: "card"; id: string; clicks: CardClick[] };
type EngineReply = { call: string; part: ServicePart };
type Act = { ui: Ui } | { engine: EngineReply } | TestAction;

interface TurnRequest {
  question: string;
}
interface WriteRequest {
  id: string;
  /** `null` em curso; `0` quando a rede caiu. */
  status: number | null;
}
interface Snap {
  answering: boolean;
  canType: boolean;
  cards: { buttons: string[]; id: string; status: string }[];
  dictation: string | null;
  draft: string;
  labels: string[];
  lines: {
    /** Só o balão da resposta, sem etapas, cartões, fontes e erro. */
    answer: string;
    /** Sem o erro do turno: refazer e falhar põe o erro novo na resposta antiga. */
    body: string;
    role: string;
    /** O número de cada botão de fontes ("2 sources"). */
    sources: number[];
    text: string;
  }[];
  open: boolean;
  path: string;
  shown: string;
  text: string;
  turns: TurnRequest[];
  writes: WriteRequest[];
}

interface State {
  arrived: string | null;
  /** Ações recebidas na resposta em curso: aparecem no fim dela. */
  expected: string[];
  /** A resposta em curso terminou neste passo. */
  over: boolean;
  /** Cartões descartados ou de uma conversa apagada, antes do passo atual. */
  gone: string[];
  marks: number;
  /** Respostas do assistente com o cabeçalho já enviado. */
  opened: string[];
  /** Nomes das ações do passo, para o relatório de alcance. */
  ops: string[];
  session: Person | "nobody";
  writesBefore: number;
}

/** Deixado na página pelo `mount`, para o `observe` e o `go`. */
interface TearWindow {
  tearApp: {
    go: (to: string) => void;
    path: () => string;
    shown: () => string;
    turns: TurnRequest[];
    writes: WriteRequest[];
  };
}

const ALPHA = "/s/default/scratch";
const SCREENS = ["/workspaces", ALPHA, "/help"];

function person(name: Person): AuthMe {
  return {
    capabilities: { admin: true, normal_read: true, normal_write: true, user_management: true },
    must_change_password: false,
    name,
    role: "root",
    username: name,
    via: "session",
  };
}

function wire(piece: Piece, mark: string): string {
  const scope = { project: "scratch", workspace: "default" };
  const event = (name: string, data?: unknown) =>
    `event: ${name}\n${data ? `data: ${JSON.stringify(data)}\n` : ""}\n`;
  switch (piece) {
    case "step":
      return event("step", { summary: mark, tool: "search" });
    case "text":
      return event("delta", { text: `${mark} ` });
    case "blank":
      return event("delta", { text: "\n" });
    case "proposal":
      return event("proposal", {
        ...scope,
        action: "write_page",
        body: { path: mark },
        id: mark,
        path: mark,
        summary: mark,
      });
    case "answer":
      return event("answer", {
        citations: [{ ...scope, path: mark, title: mark }],
        text: `${mark} final`,
      });
    case "error":
      return event("error", { code: "llm", message: mark });
    case "done":
      return event("done");
  }
}

export const ui = browser<void, Ui, Snap>({
  build: "vite",
  act: (page, a: Ui) =>
    page.evaluate(async (action) => {
      const panel = document.querySelector("#assistant-panel");
      const press = (label: string, root: ParentNode | null) =>
        [...(root?.querySelectorAll("button") ?? [])]
          .find((item) => (item.getAttribute("aria-label") ?? item.textContent)?.trim() === label)
          ?.click();
      switch (action.op) {
        case "toggle":
          return press("Open the assistant", document);
        case "close":
          return press("Close", panel);
        case "press":
          press(action.label, panel);
          if (action.label === "Edit question") {
            // Editar e enviar num passo só: o texto novo vai no campo da pergunta.
            await new Promise<void>((resolve) => {
              const next = new MessageChannel();
              next.port1.onmessage = () => resolve();
              next.port2.postMessage(0);
            });
            panel
              ?.querySelector('[data-testid="assistant-edit"] textarea')
              ?.dispatchEvent(
                new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" }),
              );
          }
          return;
        case "go":
          return (window as unknown as TearWindow).tearApp.go(action.to);
        case "ask": {
          const field = [...panel!.querySelectorAll("textarea")].at(-1)!;
          field.focus();
          field.value = `${field.value} ${action.text}`.trim();
          field.dispatchEvent(new InputEvent("input", { bubbles: true }));
          // Outra tarefa, como a tecla seguinte de uma pessoa.
          await new Promise<void>((resolve) => {
            const next = new MessageChannel();
            next.port1.onmessage = () => resolve();
            next.port2.postMessage(0);
          });
          field.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" }),
          );
          return;
        }
        case "card": {
          const tick = () =>
            new Promise<void>((resolve) => {
              const next = new MessageChannel();
              next.port1.onmessage = () => resolve();
              next.port2.postMessage(0);
            });
          const dock = () => panel!.querySelector('[data-testid="assistant-actions"]');
          // Como a pessoa: abre o cartão recolhido e anda com as setas até a ação.
          for (let tries = 0; tries < 12; tries += 1) {
            const cards = [...(dock()?.querySelectorAll<HTMLElement>("[data-proposal-id]") ?? [])];
            const at = cards.findIndex((one) => !one.hidden);
            const wanted = cards.findIndex((one) => one.dataset.proposalId === action.id);
            const row = cards[at]?.querySelector<HTMLElement>('[data-testid="assistant-action-expand"]');
            if (wanted < 0 || (at === wanted && !row)) break;
            if (row) row.click();
            else press(at < wanted ? "Next action" : "Previous action", cards[at]!);
            await tick();
          }
          for (const click of action.clicks) {
            const card = dock()?.querySelector(`[data-proposal-id="${action.id}"]`) ?? null;
            if (click === "discard") {
              press("Cancel", card);
              press("Close", card);
            }
            else if (card?.getAttribute("data-status") === "failed") press("Try again", card);
            else press("Confirm", card);
            await tick();
          }
        }
      }
    }, a),
  observe: (page) =>
    page.evaluate(() => {
      const app = (window as unknown as TearWindow).tearApp;
      const panel = document.querySelector<HTMLElement>("#assistant-panel");
      const field = [...(panel?.querySelectorAll("textarea") ?? [])].at(-1);
      const labels = [...(panel?.querySelectorAll("button") ?? [])]
        .filter((item) => !item.disabled && item.getAttribute("aria-disabled") !== "true")
        .map((item) => (item.getAttribute("aria-label") ?? item.textContent ?? "").trim());
      return {
        answering: labels.includes("Stop"),
        canType: field ? !field.disabled : false,
        cards: [...(panel?.querySelectorAll("[data-proposal-id]") ?? [])].map((card) => ({
          buttons: [...card.querySelectorAll("button")]
            .filter((item) => !item.disabled && item.getAttribute("aria-disabled") !== "true")
            .map((item) => (item.getAttribute("aria-label") ?? item.textContent ?? "").trim()),
          id: card.getAttribute("data-proposal-id")!,
          status: card.getAttribute("data-status")!,
        })),
        dictation:
          panel?.querySelector('[data-testid="assistant-dictation"]')?.getAttribute("data-state") ??
          null,
        draft: field?.value ?? "",
        labels,
        lines: [...(panel?.querySelectorAll("[data-role]") ?? [])].map((line) => ({
          answer:
            line.getAttribute("data-role") === "assistant"
              ? (line.querySelector('[data-slot="bubble-content"]')?.textContent ?? "").trim()
              : "",
          body: (() => {
            const copy = line.cloneNode(true) as HTMLElement;
            for (const alert of copy.querySelectorAll('[role="alert"]')) {
              if (!alert.closest("[data-proposal-id]")) alert.remove();
            }
            return copy.textContent ?? "";
          })(),
          sources: [...line.querySelectorAll("button")].flatMap((item) => {
            const count = /^(\d+) sources?$/.exec((item.textContent ?? "").trim());
            return count ? [Number(count[1])] : [];
          }),
          role: line.getAttribute("data-role")!,
          // Da pergunta, só o balão: o resto são o projeto e os botões.
          text: (
            (line.getAttribute("data-role") === "user"
              ? line.querySelector('[data-slot="bubble-content"]')
              : line
            )?.textContent ?? ""
          ).trim(),
        })),
        open: panel !== null && !panel.hidden,
        path: app.path(),
        shown: app.shown(),
        text: panel?.textContent ?? "",
        turns: app.turns.map((turn) => ({ ...turn })),
        writes: app.writes.map((write) => ({ ...write })),
      } satisfies Snap;
    }),
});

const turnsIn = (text: string) => [
  ...new Set([...text.matchAll(/t(\d+)\.\d+/g)].map((match) => Number(match[1]))),
];
const turnOf = (path: string) => Number(/[?&]turn=(\d+)/.exec(path)?.[1] ?? 0);
const isAuth = (call: { path: string }) => call.path.includes("/auth/me");
const isTurn = (call: { path: string }) => call.path.includes("/assistant/turn");
const isWrite = (call: { path: string }) => call.path.includes("/management/v1/pages/");
const isVoice = (call: { path: string }) => call.path.includes("/assistant/transcribe");

export default test<Act, State, { ui: typeof ui }>({
  id: "assistant-panel: answers and dictation arriving while the person moves around stay in place",
  maxSteps: 30,
  hosts: { ui },
  services: ["engine"],
  // `arrived-while-closed` e `redone-with-sources` só aparecem no relatório: um
  // `cover: 0` exige ao menos uma vez e reprova a semente que não chega lá.
  cover: { "answer-under-question": 40, "proposal-ran": 5 },
  state: () => ({ arrived: null, expected: [], gone: [], marks: 0, over: false, opened: [], ops: [], session: "ana", writesBefore: 0 }),
  choices(w): Choice<Act>[] {
    const snap = w.snapshots.ui as Snap;
    const { marks, opened, session } = w.state;
    const out: Choice<Act>[] = [];
    const act = (action: Ui, weight = 1) => out.push(choice<Act>({ ui: action }, weight));
    const answer = (call: string, part: ServicePart, weight = 1) =>
      out.push(choice<Act>({ engine: { call, part } }, weight));
    if (snap.shown === "nobody") return out;

    // Fechado, a resposta continua chegando: reabrir não pode ser a regra.
    if (!snap.open) act({ op: "toggle" }, snap.turns.length === 0 ? 20 : 4);
    act({ op: "go", to: SCREENS[(SCREENS.indexOf(snap.path) + 1) % SCREENS.length]! });
    if (snap.open) {
      act({ op: "close" });
      if (snap.canType && snap.dictation === null) {
        act({ op: "ask", text: `${snap.shown}-q${w.step}` }, 6);
      }
      const press: [string, number][] = [
        ["Stop", 1],
        ["Redo answer", 12],
        ["Edit question", 2],
        ["Previous version", 2],
        ["Clear conversation", 1],
        ["Dictate", 2],
        ["Stop and transcribe", 5],
        ["Cancel dictation", 1],
        ["Ask the assistant again", 8],
      ];
      for (const [label, weight] of press) {
        if (label === "Clear conversation" && snap.lines.length === 0) continue;
        if (snap.labels.includes(label)) act({ label, op: "press" }, weight);
      }
      const sources = snap.labels.find((label) => /^\d+ sources?$/.test(label));
      if (sources) act({ label: sources, op: "press" });
      for (const { buttons, id } of snap.cards) {
        const runs = buttons.includes("Confirm") || buttons.includes("Try again");
        if (runs) {
          act({ clicks: ["confirm"], id, op: "card" }, 4);
          act({ clicks: ["confirm", "confirm"], id, op: "card" }, 2);
          act({ clicks: ["confirm", "discard"], id, op: "card" }, 2);
          act({ clicks: ["discard", "confirm"], id, op: "card" });
        } else if (buttons.includes("Cancel") || buttons.includes("Close")) {
          act({ clicks: ["discard"], id, op: "card" });
        }
      }
    }

    for (const call of w.calls) {
      if (isAuth(call)) {
        // A sessão deste navegador, que outra aba pode ter trocado.
        const me = (name: State["session"]): ServicePart =>
          name === "nobody"
            ? { json: { error: "unauthorized" }, status: 401 }
            : { json: person(name), status: 200 };
        answer(call.id, me(session), 12);
        answer(call.id, me(snap.shown === "ana" ? "bob" : "ana"), 2);
        answer(call.id, me("nobody"));
        answer(call.id, reply.cut());
      } else if (isWrite(call)) {
        answer(call.id, { json: { page_id: "p" }, status: 200 }, 4);
        answer(call.id, { json: { error: "conflict" }, status: 409 }, 2);
        answer(call.id, { json: { error: "failed" }, status: 500 });
        answer(call.id, reply.cut());
      } else if (isVoice(call)) {
        answer(call.id, { json: { text: `${snap.shown}-voice${w.step}` }, status: 200 }, 4);
        answer(call.id, { json: { error: "busy" }, status: 503 });
      } else if (isTurn(call)) {
        if (!opened.includes(call.id)) {
          answer(call.id, reply.sseHead(), 10);
          answer(call.id, { json: { error: `t${turnOf(call.path)}.0` }, status: 503 });
          continue;
        }
        // Refazer repete a pergunta: aí interessa a resposta inteira, com fontes.
        const turn = turnOf(call.path);
        const redone = snap.turns[turn - 2]?.question === snap.turns[turn - 1]?.question;
        const event = (pieces: Piece[], weight = 1) =>
          answer(
            call.id,
            {
              kind: "send",
              text: chunk(
                pieces
                  .map((piece, index) => wire(piece, `t${turnOf(call.path)}.${marks + index + 1}`))
                  .join(""),
              ),
            },
            // Fechado, a resposta segue chegando antes de a pessoa reabrir.
            snap.open ? weight : weight * 2,
          );
        event(["step"]);
        event(["text"], 2);
        event(["blank"]);
        event(["proposal"], 3);
        event(["proposal", "answer", "done"], 8);
        event(["answer", "done"], redone ? 16 : 5);
        event(["error", "done"]);
        answer(call.id, reply.end());
        answer(call.id, reply.cut());
      }
    }
    return out;
  },
  act(w, a) {
    const snap = w.snapshots.ui as Snap;
    const state = w.state;
    state.arrived = null;
    if (state.over) state.expected = [];
    state.over = false;
    state.writesBefore = snap.writes.length;
    for (const card of snap.cards) {
      if (card.status === "dismissed" && !state.gone.includes(card.id)) state.gone.push(card.id);
    }
    if ("ui" in a) {
      const action = a.ui as Ui;
      state.ops =
        action.op === "press"
          ? [action.label]
          : action.op === "card"
            ? [action.clicks.join("+")]
            : [action.op];
      if (action.op === "press" && action.label === "Stop") state.over = true;
      if (action.op === "press" && action.label === "Clear conversation") {
        state.expected = [];
        state.gone.push(...snap.cards.map((card) => card.id));
      }
      w.hosts.ui.send(action);
      return;
    }
    const { call: id, part } = (a as { engine: EngineReply }).engine;
    const call = w.calls.find((item) => item.id === id)!;
    if (isAuth(call)) {
      const who = "json" in part ? ((part.json as Partial<AuthMe>).username ?? "nobody") : "failed";
      state.ops = [who === snap.shown ? "session same" : `session ${who === "failed" || who === "nobody" ? who : "other"}`];
      if (who === "ana" || who === "bob" || who === "nobody") state.session = who;
    } else if (isWrite(call)) {
      state.ops = [`write ${"status" in part ? part.status : "cut"}`];
    } else if (isVoice(call)) {
      state.ops = [`voice ${"status" in part ? part.status : "cut"}`];
    } else {
      if (!state.opened.includes(id)) state.opened.push(id);
      const text = "text" in part ? (part.text ?? "") : "";
      const events = [...text.matchAll(/^event: (\w+)/gm)].map((match) => `event ${match[1]}`);
      state.ops = events.length > 0 ? events : ["status" in part ? `turn ${part.status}` : `turn ${(part as { kind: string }).kind}`.replace("turn send", "turn 200")];
      state.marks += events.length;
      const offered = [...text.matchAll(/"id":"(t\d+\.\d+)"/g)].map((match) => match[1]!);
      state.expected.push(...offered);
      state.over = events.includes("event done") || ("kind" in part && (part.kind === "end" || part.kind === "cut"));
      const mark = /"text":"(t\d+\.\d+)/.exec(text)?.[1];
      if (mark) state.arrived = mark;
    }
    w.services.engine.reply(id, part);
  },
  check(w) {
    const snap = w.snapshots.ui as Snap;
    const { arrived, gone, ops, writesBefore } = w.state;
    const { cards, lines, shown, turns, writes } = snap;
    for (const op of ops) w.collect(op, "actions");

    // 1. Uma proposta roda no máximo uma vez, e nunca depois de descartada ou apagada.
    writes.forEach((write, index) => {
      const before = writes.slice(0, index).filter((other) => other.id === write.id);
      assert(
        before.every((other) => other.status === 0 || other.status === 500),
        "panel-proposal-runs-once",
        `${write.id} ran twice`,
      );
      if (write.status === 200) w.collect("proposal-ran");
      if (index < writesBefore) return;
      const now = cards.find((card) => card.id === write.id)?.status;
      assert(
        !gone.includes(write.id) && now !== "dismissed",
        "panel-proposal-runs-once",
        `${write.id} ran after it was discarded or cleared`,
      );
    });

    // 2. Cada texto, fonte e cartão é da pergunta acima dele, e nada é de outra pessoa.
    let question = "";
    for (const [at, line] of lines.entries()) {
      if (line.role === "user") {
        question = line.text;
        continue;
      }
      const from = turnsIn(line.text);
      const mixed = turnsIn(line.body);
      assert(
        mixed.length <= 1,
        "panel-answer-under-its-question",
        `one answer mixes turns ${mixed.join()}`,
      );
      // O engine manda uma fonte por resposta: duas são de dois turnos.
      assert(
        line.sources.every((count) => count === 1),
        "panel-answer-under-its-question",
        `one answer shows ${line.sources.join()} sources`,
      );
      // Refazendo, a resposta antiga sai no clique.
      assert(
        lines[at - 1]?.role !== "assistant" || line.answer === "",
        "panel-answer-under-its-question",
        "the replaced answer stayed above a new one with text",
      );
      for (const id of from) {
        assert(
          question.endsWith(turns[id - 1]!.question),
          "panel-answer-under-its-question",
          `turn ${id} answered "${turns[id - 1]!.question}" and shows under "${question}"`,
        );
      }
      if (from.length > 0) w.collect("answer-under-question");
      const redone = from.some((id) => turns[id - 2]?.question === turns[id - 1]!.question);
      if (redone && line.sources.length > 0) w.collect("redone-with-sources");
    }
    const other = shown === "ana" ? "bob-" : "ana-";
    assert(
      !`${snap.text} ${snap.draft}`.includes(other) && (shown !== "nobody" || lines.length === 0),
      "panel-answer-under-its-question",
      `${shown} sees something of ${other}`,
    );
    if (arrived) {
      assert(
        snap.text.includes(arrived),
        "panel-answer-under-its-question",
        `${arrived} arrived and is missing`,
      );
      if (!snap.open) w.collect("arrived-while-closed");
    }

    // Uma ação recebida não se perde, seja como for que a resposta acabe.
    if (w.state.over && shown !== "nobody" && lines.length > 0) {
      for (const id of w.state.expected) {
        assert(cards.some((card) => card.id === id), "panel-proposal-shows", `${id} arrived and never showed`);
        w.collect("proposal-shown");
      }
    }

    // 3. Sem conferência nem resposta em curso, a pessoa pode perguntar de novo.
    const busy = w.calls.some((call) => isAuth(call) || isTurn(call));
    if (snap.open && !busy) {
      assert(
        snap.canType && !snap.answering,
        "panel-can-ask-again",
        `typing=${snap.canType} answering=${snap.answering} with no request open`,
      );
    }
    if (ops[0] === "ask") assert(busy, "panel-can-ask-again", "the question went nowhere");
  },
});

export function mount(root: HTMLElement, ctx: { urls: Readonly<Record<string, string>> }): void {
  // Sem a folha de estilo a página cresce além da janela e rola quando o foco muda
  // ou o painel fecha. O `scroll` sai num quadro do Chromium, que no macOS segue o
  // relógio real: sob carga caía dentro do `observe` (`settle-did-work`). O app de
  // verdade não rola o documento.
  document.documentElement.style.overflow = "hidden";
  document.body.style.cssText = "position: fixed; inset: 0; margin: 0; overflow: clip";

  const engine = ctx.urls.engine ?? "";
  const realFetch = window.fetch.bind(window);
  const turns: TurnRequest[] = [];
  const writes: WriteRequest[] = [];
  const json = (value: unknown) => Promise.resolve(new Response(JSON.stringify(value)));

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/assistant/status")) {
      return json({
        available: true,
        reason: "ok",
        transcription: { available: true, max_bytes: 1_000_000, max_seconds: 120 },
      });
    }
    if (url.endsWith("/assistant/turn")) {
      const body = JSON.parse(String(init!.body)) as { messages: { text: string }[] };
      turns.push({ question: body.messages.at(-1)!.text.split("\n\n").at(-1)! });
      return realFetch(`${engine}${url}?turn=${turns.length}`, init);
    }
    if (url.includes("/management/v1/pages/")) {
      const { path: id } = JSON.parse(String(init!.body)) as { path: string };
      const write: WriteRequest = { id, status: null };
      writes.push(write);
      try {
        const response = await realFetch(`${engine}${url}`, init);
        write.status = response.status;
        return response;
      } catch (error) {
        write.status = 0;
        throw error;
      }
    }
    if (url.endsWith("/auth/me") || url.endsWith("/assistant/transcribe")) {
      return realFetch(`${engine}${url}`, init);
    }
    // As telas em volta usam os dados de exemplo; o que sobra responde vazio.
    if (url.startsWith("/")) return json([]);
    return realFetch(input, init);
  };

  // O Chromium sem tela não tem microfone.
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop: () => undefined }] }) },
  });
  Object.assign(window, {
    AudioContext: undefined,
    MediaRecorder: class {
      static isTypeSupported(): boolean {
        return true;
      }
      mimeType = "audio/webm";
      state = "inactive";
      ondataavailable?: (event: { data: Blob }) => void;
      onstop?: () => void;
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        setTimeout(() => {
          this.ondataavailable?.({ data: new Blob(["voice"]) });
          this.onstop?.();
        }, 0);
      }
    },
  });

  // Como na produção, a conferência da sessão vai à rede mesmo com exemplos.
  localStorage.setItem("ai-memory-ui.fixture-auth-network", "1");
  applyServerIdentity(person("ana"));
  const router = createAppRouter({
    history: createMemoryHistory({ initialEntries: ["/workspaces"] }),
  });
  Object.assign(window, {
    tearApp: {
      go: (to: string) => void router.navigate({ to }),
      path: () => router.state.location.pathname,
      shown: () => authMe()?.username ?? "nobody",
      turns,
      writes,
    } satisfies TearWindow["tearApp"],
  });
  render(
    () => (
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    ),
    root,
  );
}
