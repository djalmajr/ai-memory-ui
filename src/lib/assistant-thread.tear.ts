// Modelo da conversa do assistente sob qualquer ordem de eventos. Corre no
// processo do teste, com o módulo real; só a rede (`fetch`) é simulada, e ela
// obedece ao cancelamento como o navegador. Alcance, mutantes e comandos em
// `src/components/assistant-tear.md`.
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import { flush } from "solid-js";

import { ApiError } from "~/lib/api";
import {
  canRedo,
  clearAssistant,
  confirmSession,
  useAssistantThread,
  type AnyThreadProposal,
  type PageThreadProposal,
} from "~/lib/assistant-thread";
import { applyServerIdentity, authMe, type AuthMe } from "~/lib/auth";
import { exclusive } from "~/lib/exclusive";
import { confirmPageProposal } from "~/lib/management-api";

type Person = "ana" | "bob";
type Piece = "step" | "text" | "blank" | "proposal" | "answer" | "error" | "done";

type Act =
  | { op: "ask" }
  | { op: "ask-while-busy" }
  | { op: "ask-again"; late?: Piece }
  | { op: "edit" }
  | { op: "redo" }
  | { op: "stop"; late?: Piece }
  | { op: "clear"; late?: Piece }
  | { op: "confirm"; id: string }
  | { op: "discard"; id: string }
  | { op: "session"; person: Person | "nobody" }
  | { op: "refresh" }
  | { op: "auth"; at: number; ok: boolean }
  | { op: "open"; turn: number; status: 200 | 401 | 503 }
  | { op: "event"; turn: number; pieces: Piece[] }
  | { op: "drop"; turn: number; how: "error" | "close" }
  | { op: "write"; at: number; status: 0 | 200 | 409 | 500 };

interface Turn {
  id: number;
  /** Texto da pergunta que o pedido levou. */
  question: string;
  /** Textos da pessoa que foram no pedido, e quem o cookie dizia ser. */
  asked: string[];
  cookie: string;
  phase: "waiting" | "streaming" | "over";
  /** Depois de uma resposta completa ou de um erro o engine só fecha. */
  closing: boolean;
}

interface Write {
  id: string;
  status: number | null;
  /** O que a pessoa já tinha feito quando o pedido saiu. */
  discarded: boolean;
  cleared: boolean;
}

interface Line {
  role: "user" | "assistant";
  text: string;
  body: string;
  error: string;
  sources: number;
  cards: { id: string; status: string; retry: boolean }[];
}

interface Snap {
  auths: number;
  lines: Line[];
  redo: boolean;
  shown: string;
  streaming: boolean;
  session: string;
  turns: Turn[];
  writes: Write[];
  /** Marca do último pedaço entregue neste passo, se o turno seguia aberto. */
  arrived: string | null;
  /** A pessoa apagou a conversa com uma confirmação ainda na conferência. */
  interrupted: boolean;
  /** Marcas entregues depois de a pessoa parar ou apagar. */
  late: string[];
  askers: Record<string, string>;
}

/** O que pode chegar atrasado: um de cada formato que a tela mostra. */
const LATE: Piece[] = ["step", "text", "proposal", "answer", "error"];
const SCOPE = { project: "scratch", workspace: "default" };
const encoder = new TextEncoder();
const thread = useAssistantThread();

function person(name: Person): AuthMe {
  return {
    capabilities: { admin: false, normal_read: true, normal_write: true, user_management: false },
    must_change_password: false,
    name,
    role: "user",
    username: name,
    via: "session",
  };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

/** O servidor e a rede: guarda cada pedido até o modelo decidir a resposta. */
class Conversation {
  session: Person | "nobody" = "ana";
  auths: { fail: () => void; reply: () => void }[] = [];
  turns: (Turn & {
    answer?: (response: Response) => void;
    refuse?: (error: Error) => void;
    stream?: ReadableStreamDefaultController<Uint8Array>;
  })[] = [];
  writes: (Write & { answer: (status: number) => void })[] = [];
  arrived: string | null = null;
  late: string[] = [];
  askers: Record<string, string> = {};
  discarded = new Set<string>();
  /** Cartões que existiam quando a conversa foi apagada. */
  cleared = new Set<string>();
  /** Turnos que a pessoa parou ou apagou. */
  left = new Set<number>();
  interrupted = false;
  questions = 0;
  marks = 0;
  cards = new Map<string, () => unknown>();
  private readonly realFetch = globalThis.fetch;

  constructor() {
    globalThis.fetch = ((input: string, init?: RequestInit) =>
      this.fetch(String(input), init)) as typeof fetch;
    clearAssistant();
    applyServerIdentity(person("ana"));
    flush();
  }

  close(): void {
    clearAssistant();
    applyServerIdentity(null);
    flush();
    globalThis.fetch = this.realFetch;
  }

  private fetch(url: string, init?: RequestInit): Promise<Response> {
    if (url.endsWith("/auth/me")) {
      return new Promise((resolve, reject) => {
        this.auths.push({
          fail: () => reject(new TypeError("Failed to fetch")),
          // Quem responde é a sessão do momento da resposta.
          reply: () =>
            resolve(
              this.session === "nobody"
                ? json({ error: "unauthorized" }, 401)
                : json(person(this.session)),
            ),
        });
      });
    }
    if (url.endsWith("/assistant/turn")) return this.openTurn(init!);
    if (url.includes("/management/v1/pages/")) {
      const { path: id } = JSON.parse(String(init!.body)) as { path: string };
      return new Promise((resolve, reject) => {
        const write = {
          answer: (status: number) => {
            write.status = status;
            if (status === 0) reject(new TypeError("Failed to fetch"));
            else resolve(status === 200 ? json({ page_id: id }) : json({ error: "refused" }, status));
          },
          cleared: this.cleared.has(id),
          discarded: this.discarded.has(id),
          id,
          status: null as number | null,
        };
        this.writes.push(write);
      });
    }
    return Promise.reject(new Error(`unexpected request: ${url}`));
  }

  private openTurn(init: RequestInit): Promise<Response> {
    const { messages } = JSON.parse(String(init.body)) as {
      messages: { role: string; text: string }[];
    };
    // O texto da pessoa vem depois do estado das propostas, quando há um.
    const asked = messages
      .filter((message) => message.role === "user")
      .map((message) => message.text.split("\n\n").at(-1)!);
    const turn: Conversation["turns"][number] = {
      asked,
      closing: false,
      cookie: this.session,
      id: this.turns.length + 1,
      phase: "waiting",
      question: asked.at(-1)!,
    };
    this.turns.push(turn);
    return new Promise((resolve, reject) => {
      turn.answer = resolve;
      turn.refuse = reject;
      init.signal!.addEventListener("abort", () => {
        turn.phase = "over";
        const aborted = new DOMException("aborted", "AbortError");
        reject(aborted);
        try {
          turn.stream?.error(aborted);
        } catch {
          // o stream já tinha fechado
        }
      });
    });
  }

  open(id: number, status: number): void {
    const turn = this.turns[id - 1]!;
    if (status !== 200) {
      turn.phase = "over";
      turn.answer!(json({ error: `t${id}.0` }, status));
      return;
    }
    turn.phase = "streaming";
    turn.answer!(
      new Response(new ReadableStream<Uint8Array>({ start: (stream) => void (turn.stream = stream) })),
    );
  }

  /** Um pedaço da rede, com um ou mais eventos. Cada um leva a marca `t<turno>.<n>`. */
  push(id: number, pieces: Piece[]): void {
    const turn = this.turns[id - 1]!;
    let chunk = "";
    for (const piece of pieces) {
      const mark = `t${id}.${++this.marks}`;
      const [event, data] = this.wire(piece, mark);
      chunk += `event: ${event}\n${data ? `data: ${JSON.stringify(data)}\n` : ""}\n`;
      if (piece === "answer" || piece === "error") turn.closing = true;
      if (piece === "done") turn.phase = "over";
      if (piece === "blank" || piece === "done") continue;
      if (this.left.has(id)) this.late.push(mark);
      else if (!pieces.includes("done")) this.arrived = mark;
    }
    turn.stream!.enqueue(encoder.encode(chunk));
  }

  private wire(piece: Piece, mark: string): [string, unknown?] {
    switch (piece) {
      case "step":
        return ["step", { summary: mark, tool: "search" }];
      case "text":
        return ["delta", { text: `${mark} ` }];
      case "blank":
        return ["delta", { text: "\n" }];
      case "answer":
        return [
          "answer",
          { citations: [{ ...SCOPE, path: mark, title: mark }], text: `${mark} final` },
        ];
      case "error":
        return ["error", { code: "llm", message: mark }];
      case "proposal":
        return [
          "proposal",
          { ...SCOPE, action: "write_page", body: { path: mark }, id: mark, path: mark, summary: mark },
        ];
      case "done":
        return ["done"];
    }
  }

  drop(id: number, how: "error" | "close"): void {
    const turn = this.turns[id - 1]!;
    turn.phase = "over";
    if (how === "close") turn.stream!.close();
    else turn.stream!.error(new TypeError(`t${id}.0`));
  }

  ask(text: string): boolean {
    this.askers[text] = authMe()?.username ?? "nobody";
    return thread.send(text, SCOPE);
  }

  /** A pessoa sai do turno. `late` já estava em trânsito: chega ao leitor no mesmo
   * tick do cancelamento, e o cancelamento não o alcança mais. */
  leaveTurns(late?: Piece): void {
    for (const turn of this.turns) {
      if (turn.phase === "over") continue;
      this.left.add(turn.id);
      if (late && turn.phase === "streaming") this.push(turn.id, [late]);
    }
  }

  find(id: string): AnyThreadProposal | undefined {
    return thread
      .messages()
      .flatMap((message) => message.proposals ?? [])
      .find((proposal) => proposal.id === id);
  }

  /** O que o cartão faz ao confirmar (`run`, em `assistant-proposal.tsx`), sem a
   * tela: as mesmas chamadas, na mesma ordem, com a mesma trava. */
  confirm(id: string): void {
    if (!this.cards.has(id)) {
      this.cards.set(
        id,
        exclusive(async () => {
          const card = this.find(id) as PageThreadProposal;
          thread.setProposalStatus(id, "running");
          if (!(await confirmSession())) {
            thread.setProposalStatus(id, card.status, card.error);
            return;
          }
          try {
            await confirmPageProposal(card);
          } catch (error) {
            const status = error instanceof ApiError ? error.status : 0;
            thread.setProposalStatus(id, "failed", { status });
            return;
          }
          thread.setProposalStatus(id, "done");
        }),
      );
    }
    this.cards.get(id)!();
  }
}

/** Tarefas inteiras, para o leitor do stream e os `await` do módulo terminarem. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    flush();
  }
}

const conversation = host<Conversation, Act, boolean | null, Snap>({
  act(app, a) {
    app.arrived = null;
    switch (a.op) {
      case "ask":
      case "ask-while-busy":
        return app.ask(`q${++app.questions}`);
      case "ask-again": {
        // `askAgain` do painel: para e pergunta no mesmo tick.
        app.leaveTurns(a.late);
        thread.stop();
        return app.ask(`q${++app.questions}`);
      }
      case "edit": {
        const last = thread.messages().findLast((message) => message.role === "user")!;
        return app.ask(`${last.text}+`);
      }
      case "redo":
        return thread.redo();
      case "stop":
        app.leaveTurns(a.late);
        thread.stop();
        return null;
      case "clear":
        app.leaveTurns(a.late);
        for (const message of thread.messages()) {
          for (const proposal of message.proposals ?? []) {
            app.cleared.add(proposal.id);
            app.interrupted ||=
              proposal.status === "running" && !app.writes.some((write) => write.id === proposal.id);
          }
        }
        thread.clear();
        return null;
      case "confirm":
        app.confirm(a.id);
        return null;
      case "discard":
        app.discarded.add(a.id);
        thread.dismissProposal(a.id);
        return null;
      case "session":
        app.session = a.person;
        return null;
      case "refresh":
        applyServerIdentity(app.session === "nobody" ? null : person(app.session));
        return null;
      case "auth": {
        const [auth] = app.auths.splice(a.at, 1);
        if (a.ok) auth!.reply();
        else auth!.fail();
        return null;
      }
      case "open":
        app.open(a.turn, a.status);
        return null;
      case "event":
        app.push(a.turn, a.pieces);
        return null;
      case "drop":
        app.drop(a.turn, a.how);
        return null;
      case "write":
        app.writes.filter((write) => write.status === null)[a.at]!.answer(a.status);
        return null;
    }
  },
  close: (app) => app.close(),
  observe: (app) => ({
    arrived: app.arrived,
    askers: { ...app.askers },
    auths: app.auths.length,
    interrupted: app.interrupted,
    late: [...app.late],
    lines: thread.messages().map((message) => ({
      body: JSON.stringify([message.text, message.steps, message.citations, message.proposals]),
      cards: (message.proposals ?? []).map((proposal) => ({
        id: proposal.id,
        retry: proposal.error?.status === 0 || proposal.error?.status === 500,
        status: proposal.status,
      })),
      error: message.error ?? "",
      role: message.role,
      sources: message.citations?.length ?? 0,
      text: message.text,
    })),
    redo: canRedo(thread.messages()),
    session: app.session,
    shown: authMe()?.username ?? "nobody",
    streaming: thread.streaming(),
    turns: app.turns.map(({ asked, closing, cookie, id, phase, question }) => ({
      asked,
      closing,
      cookie,
      id,
      phase,
      question,
    })),
    writes: app.writes.map(({ cleared, discarded, id, status }) => ({
      cleared,
      discarded,
      id,
      status,
    })),
  }),
  open: () => new Conversation(),
  settle,
});

const turnsIn = (text: string) => [
  ...new Set([...text.matchAll(/t(\d+)\.\d+/g)].map((match) => Number(match[1]))),
];

export default test<Act, { ops: string[] }, { conversation: typeof conversation }>({
  id: "assistant-thread: any order of events keeps each answer, proposal and person in place",
  maxSteps: 40,
  hosts: { conversation },
  // Só o nome das ações do passo, para o relatório de alcance.
  state: () => ({ ops: [] }),
  // `cleared-with-confirmation-pending`, `late-piece` e `redone-with-sources` só
  // aparecem no relatório: um `cover: 0` exige ao menos uma vez.
  cover: {
    "answer-under-question": 40,
    "proposal-ran": 10,
    "session-changed": 10,
  },
  choices(w): Choice<Act>[] {
    const snap = w.snapshots.conversation;
    const out: Choice<Act>[] = [];
    const add = (action: Act, weight = 1) => out.push(choice<Act>(action, weight));
    const signedIn = snap.shown !== "nobody";
    const cards = snap.lines.flatMap((line) => line.cards);

    if (signedIn && !snap.streaming) {
      add({ op: "ask" }, 4);
      if (snap.lines.length > 0) add({ op: "edit" });
      if (snap.redo) add({ op: "redo" }, 8);
    }
    if (snap.streaming) {
      add({ op: "ask-while-busy" });
      add({ op: "stop" });
    }
    const refused = cards.some((card) => card.status === "failed" && !card.retry);
    if (refused) add({ op: "ask-again" }, 3);
    if (snap.lines.length > 0 || snap.streaming) add({ op: "clear" });
    if (snap.turns.some((turn) => turn.phase === "streaming" && !turn.closing)) {
      for (const late of LATE) {
        add({ late, op: "stop" });
        if (refused) add({ late, op: "ask-again" });
      }
      add({ late: "text", op: "clear" });
    }
    for (const card of cards) {
      const open = card.status === "pending" || card.status === "failed";
      if (card.status === "pending" || (card.status === "failed" && card.retry)) {
        add({ id: card.id, op: "confirm" }, 10);
      }
      if (open) add({ id: card.id, op: "discard" }, 2);
    }
    if (snap.session !== snap.shown) add({ op: "refresh" });
    // Outra aba: sai, entra outra pessoa, ou a mesma volta.
    if (snap.session === "nobody") {
      add({ op: "session", person: "ana" });
      add({ op: "session", person: "bob" });
    } else if (snap.session === snap.shown && cards.length > 0) {
      add({ op: "session", person: snap.session === "ana" ? "bob" : "nobody" });
    } else if (snap.session !== snap.shown && signedIn) {
      add({ op: "session", person: snap.shown as Person });
    }
    for (let at = 0; at < Math.min(snap.auths, 2); at += 1) {
      add({ at, ok: true, op: "auth" }, 8);
      add({ at, ok: false, op: "auth" });
    }
    for (const turn of snap.turns) {
      if (turn.phase === "waiting") {
        add({ op: "open", status: 200, turn: turn.id }, 10);
        add({ op: "open", status: 503, turn: turn.id });
        add({ op: "open", status: 401, turn: turn.id });
      }
      if (turn.phase !== "streaming") continue;
      const event = (pieces: Piece[], weight = 1) => add({ op: "event", pieces, turn: turn.id }, weight);
      if (!turn.closing) {
        event(["step"]);
        event(["text"], 2);
        event(["blank"], 2);
        event(["proposal"], 4);
        // Refazer repete a pergunta: aí interessa a resposta inteira, com fontes.
        const redone = snap.turns[turn.id - 2]?.question === turn.question;
        event(["answer"], redone ? 16 : 2);
        event(["error"]);
        event(["proposal", "answer", "done"], 2);
      }
      event(["done"], turn.closing ? 6 : 1);
      add({ how: "error", op: "drop", turn: turn.id });
      add({ how: "close", op: "drop", turn: turn.id });
    }
    snap.writes
      .filter((write) => write.status === null)
      .slice(0, 2)
      .forEach((_write, at) => {
        add({ at, op: "write", status: 200 }, 4);
        add({ at, op: "write", status: 0 });
        add({ at, op: "write", status: 409 }, 2);
        add({ at, op: "write", status: 500 });
      });
    return out;
  },
  act(w, a) {
    w.state.ops =
      a.op === "event"
        ? a.pieces.map((piece) => `event ${piece}`)
        : "late" in a && a.late ? [a.op, `late ${a.late}`] : [a.op];
    w.hosts.conversation.send(a);
  },
  reply(_w, sent, accepted) {
    const { op } = sent.action;
    if (op === "ask" || op === "edit" || op === "redo" || op === "ask-again") {
      assert(accepted === true, "can-ask-again", `${op} was refused`);
    }
    if (op === "ask-while-busy") {
      assert(accepted === false, "can-ask-again", "a second question entered while one is running");
    }
  },
  check(w) {
    const { arrived, askers, auths, interrupted, late, lines, session, shown, streaming, turns, writes } =
      w.snapshots.conversation;
    for (const op of w.state.ops) w.collect(op, "actions");

    // 1. Uma proposta roda no máximo uma vez, e nunca depois de descartada ou apagada.
    const visible = lines.flatMap((line) => line.cards);
    writes.forEach((write, index) => {
      assert(!write.discarded, "proposal-runs-once", `${write.id} ran after it was discarded`);
      assert(!write.cleared, "proposal-runs-once", `${write.id} ran after the conversation was cleared`);
      // Repetir só depois de uma falha: nunca com outra em curso ou já aplicada.
      const before = writes.slice(0, index).filter((other) => other.id === write.id);
      assert(
        before.every((other) => other.status === 0 || other.status === 500),
        "proposal-runs-once",
        `${write.id} ran twice`,
      );
      if (write.status === 200) w.collect("proposal-ran");
    });
    // Uma ação que pode ter acontecido não some: sem o cartão, a pessoa a pediria de novo.
    if (!w.state.ops.some((op) => op === "clear") && lines.length > 0) {
      const asked = new Set(lines.map((line) => line.text));
      for (const write of writes) {
        const turn = turns[turnsIn(write.id)[0]! - 1]!;
        if (write.status === 409 || !asked.has(turn.question)) continue;
        assert(
          visible.some((card) => card.id === write.id),
          "proposal-runs-once",
          `${write.id} may have run and its card is gone`,
        );
      }
    }

    // 2. Cada texto, etapa, fonte e cartão é da pergunta acima dele, feita por quem está na tela.
    let question = "";
    for (const [at, line] of lines.entries()) {
      if (line.role === "user") {
        question = line.text;
        assert(
          askers[question] === shown,
          "answer-under-its-question",
          `${shown} sees "${question}", asked by ${askers[question]}`,
        );
        continue;
      }
      const from = turnsIn(line.body);
      assert(from.length <= 1, "answer-under-its-question", `one answer mixes turns ${from.join()}`);
      // Refazendo, a resposta antiga sai quando a nova tem texto.
      assert(
        lines[at - 1]?.role !== "assistant" || line.text.trim() === "",
        "answer-under-its-question",
        "the replaced answer stayed above a new one with text",
      );
      for (const id of [...from, ...turnsIn(line.error)]) {
        assert(
          turns[id - 1]!.question === question,
          "answer-under-its-question",
          `turn ${id} answered "${turns[id - 1]!.question}" and shows under "${question}"`,
        );
      }
      if (from.length > 0 && line.text !== "") w.collect("answer-under-question");
      const redone = from.some((id) => turns[id - 2]?.question === turns[id - 1]!.question);
      if (redone && line.sources > 0) w.collect("redone-with-sources");
    }
    const shownText = JSON.stringify(lines);
    for (const mark of late) {
      // A marca inteira, em qualquer formato: `t1.2` não é `t1.23`.
      assert(!new RegExp(`${mark}(?!\\d)`).test(shownText), "answer-under-its-question", `${mark} arrived after stop`);
    }
    if (late.length > 0) w.collect("late-piece");
    if (arrived) {
      assert(shownText.includes(arrived), "answer-under-its-question", `${arrived} arrived and is missing`);
    }
    for (const turn of turns) {
      for (const text of turn.asked) {
        assert(
          askers[text] === turn.cookie,
          "answer-under-its-question",
          `"${text}" of ${askers[text]} was sent in the session of ${turn.cookie}`,
        );
      }
    }

    // 3. Sem nada pendente na rede, a pessoa pode perguntar de novo.
    if (auths === 0 && turns.every((turn) => turn.phase === "over")) {
      assert(!streaming, "can-ask-again", "still answering with no request open");
    }

    if (shown !== "ana" || session !== shown) w.collect("session-changed");
    if (interrupted) w.collect("cleared-with-confirmation-pending");
  },
});
