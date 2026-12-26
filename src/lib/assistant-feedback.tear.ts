// Modelo dos votos sob qualquer ordem de respostas: voto, troca, comentário, Limpar e
// outra pessoa. A conversa, os votos e a sessão são os módulos reais; só a rede é
// simulada, e o servidor dela guarda o que recebe, como o engine. Alcance e comandos em
// `src/components/assistant-tear.md`.
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import { flush } from "solid-js";

import type { Rating } from "~/lib/assistant-api";
import { closeComment, rateAnswer, sendComment, typeComment, voteOf } from "~/lib/assistant-feedback";
import { clearAssistant, useAssistantThread } from "~/lib/assistant-thread";
import { applyServerIdentity, authMe, type AuthMe } from "~/lib/auth";

type Person = "ana" | "bob";
/** `lost-kept`: o servidor guardou, e a resposta dele se perdeu. */
type Reply = "ok" | "day_full" | "gone" | "unavailable" | "lost" | "lost-kept";

type Act =
  | { op: "ask" }
  | { op: "vote"; rating: Rating; turn: string }
  /** O botão marcado de novo, na dúvida. */
  | { op: "again"; rating: Rating; turn: string }
  | { op: "swap"; rating: Rating; turn: string }
  | { op: "type"; turn: string }
  /** Mudou o texto depois de uma falha. */
  | { op: "edit"; text: string; turn: string }
  | { op: "send"; turn: string }
  | { op: "close"; turn: string }
  | { op: "clear" }
  | { op: "session" }
  | { op: "refresh" }
  | { op: "reply"; at: number; how: Reply };

interface Request {
  body: { comment?: string; rating: Rating };
  cookie: Person;
  turn: string;
}
interface Row {
  comment: string | null;
  failure: string | null;
  id: string;
  open: boolean;
  rating: Rating | null;
  sending: boolean;
  text: string;
  unsure: boolean;
}
interface Snap {
  left: Row[];
  /** Quem o cookie dizia ser em cada pergunta. */
  owner: Record<string, Person>;
  pending: Request[];
  rows: Row[];
  session: Person;
  shown: string;
}

interface State {
  /** O último botão que a pessoa clicou, por resposta. */
  clicked: Record<string, Rating>;
  ops: string[];
  /** A resposta que este passo mandou de novo. */
  again: string | null;
  /** A resposta em que um "ruim" sem comentário apagou o que o servidor tinha. */
  erased: string | null;
  /** O que este passo teve de interesse, para o relatório de alcance. */
  seen: string[];
  /** O que o servidor tem. */
  server: Record<string, { comment: string | null; rating: Rating }>;
  /** O último pedido ficou sem resposta que preste. */
  unsure: Record<string, boolean>;
  /** Respostas em que a pessoa já votou, mesmo sem dar certo. */
  voted: string[];
  written: Record<string, string>;
}

const SCOPE = { project: "scratch", workspace: "default" };
const thread = useAssistantThread();
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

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

class Votes {
  session: Person = "ana";
  turns = 0;
  left: string[] = [];
  owner: Record<string, Person> = {};
  pending: (Request & { fail: () => void; reply: (response: Response) => void })[] = [];
  private readonly realFetch = globalThis.fetch;

  constructor() {
    globalThis.fetch = ((input: string, init?: RequestInit) => this.fetch(String(input), init)) as typeof fetch;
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
    if (url.endsWith("/auth/me")) return Promise.resolve(json(person(this.session)));
    if (url.endsWith("/assistant/turn")) {
      const id = `t${++this.turns}`;
      this.owner[id] = this.session;
      const events = [
        `event: answer\ndata: ${JSON.stringify({ citations: [], text: id })}\n\n`,
        `event: done\ndata: ${JSON.stringify({ turn_id: id })}\n\n`,
      ];
      return Promise.resolve(new Response(events.join("")));
    }
    const turn = /\/assistant\/turns\/([^/]+)\/feedback$/.exec(url)?.[1];
    if (turn === undefined) return Promise.reject(new Error(`unexpected request: ${url}`));
    return new Promise((resolve, reject) => {
      this.pending.push({
        body: JSON.parse(String(init!.body)) as Request["body"],
        cookie: this.session,
        fail: () => reject(new TypeError("Failed to fetch")),
        reply: resolve,
        turn,
      });
    });
  }

  ids(): string[] {
    return thread.messages().flatMap(({ turnId }) => turnId ?? []);
  }

  /** O que sai da tela com a conversa. */
  leave(): void {
    this.left.push(...this.ids());
  }

  reply(at: number, how: Reply): void {
    const [{ body, fail, reply }] = this.pending.splice(at, 1);
    if (how === "lost" || how === "lost-kept") return fail();
    if (how === "ok") {
      return reply(json({ case_id: null, comment_kept: body.comment !== undefined, rating: body.rating }));
    }
    if (how === "day_full") return reply(json({ code: "day_full", error: "full" }, 429));
    if (how === "gone") return reply(json({ code: "turn_gone", error: "gone" }, 404));
    reply(json({ code: "unavailable", error: "busy" }, 503));
  }
}

const row = (id: string): Row => {
  const { comment, failure, open, rating, sending, text } = voteOf(id);
  return { comment, failure: failure?.why ?? null, id, open, rating, sending, text, unsure: failure?.unsure ?? false };
};

const votes = host<Votes, Act, null, Snap>({
  act(app, a) {
    switch (a.op) {
      case "ask":
        // A conferência de sessão do envio descobre a outra pessoa, e a conversa sai.
        if (app.session !== authMe()?.username) app.leave();
        thread.send("a question", SCOPE);
        return null;
      case "again":
      case "vote":
        void rateAnswer(a.turn, a.rating);
        return null;
      case "swap":
        // Dois cliques antes de qualquer resposta.
        void rateAnswer(a.turn, a.rating);
        void rateAnswer(a.turn, a.rating === "good" ? "bad" : "good");
        return null;
      case "type":
        typeComment(a.turn, `about ${a.turn}`);
        return null;
      case "edit":
        typeComment(a.turn, a.text);
        return null;
      case "send":
        void sendComment(a.turn);
        return null;
      case "close":
        closeComment(a.turn);
        return null;
      case "clear":
        app.leave();
        thread.clear();
        return null;
      case "session":
        app.session = app.session === "ana" ? "bob" : "ana";
        return null;
      case "refresh":
        app.leave();
        applyServerIdentity(person(app.session));
        return null;
      case "reply":
        // Uma recusa pode contar que a sessão é de outra pessoa: a conversa sai junto.
        if (a.how === "gone" && app.session !== authMe()?.username) app.leave();
        app.reply(a.at, a.how);
        return null;
    }
  },
  close: (app) => app.close(),
  observe: (app) => ({
    left: app.left.map(row),
    owner: { ...app.owner },
    pending: app.pending.map(({ body, cookie, turn }) => ({ body, cookie, turn })),
    rows: app.ids().map(row),
    session: app.session,
    shown: authMe()?.username ?? "nobody",
  }),
  open: () => new Votes(),
  async settle() {
    for (let turn = 0; turn < 6; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
    }
  },
});

export default test<Act, State, { votes: typeof votes }>({
  id: "assistant-feedback: any order of answers keeps each vote, comment and person in place",
  maxSteps: 30,
  hosts: { votes },
  state: () => ({ again: null, clicked: {}, erased: null, ops: [], seen: [], server: {}, unsure: {}, voted: [], written: {} }),
  cover: { "comment-kept": 10, "late-reply": 10, "marked-again": 5, "session-changed": 5, "vote-changed": 15 },
  choices(w): Choice<Act>[] {
    const { owner, pending, rows, session, shown } = w.snapshots.votes;
    const out: Choice<Act>[] = [];
    const add = (action: Act, weight = 1) => out.push(choice<Act>(action, weight));
    if (rows.length < 2) add({ op: "ask" }, 8);
    for (const { failure, id, open, rating, sending, text, unsure } of rows) {
      if (failure !== "gone") {
        if (rating !== null && unsure) add({ op: "again", rating, turn: id }, 4);
        if (rating !== "good") add({ op: "vote", rating: "good", turn: id }, 3);
        if (rating !== "bad") add({ op: "vote", rating: "bad", turn: id }, 4);
        if (rating === null) add({ op: "swap", rating: "good", turn: id }, 2);
      }
      if (rating !== "bad" || !open) continue;
      if (!sending && text === "") add({ op: "type", turn: id }, 6);
      if (!sending && text !== "" && failure !== "gone") add({ op: "send", turn: id }, 6);
      if (!sending && failure !== null && text !== "" && text.length < 14) add({ op: "edit", text: `${text}!`, turn: id }, 10);
      add({ op: "close", turn: id });
    }
    if (rows.length > 0) {
      add({ op: "clear" });
      add({ op: "session" });
    }
    if (session !== shown) add({ op: "refresh" }, 4);
    pending.slice(0, 3).forEach(({ body, cookie, turn }, at) => {
      // O engine não aceita o voto de quem não perguntou.
      if (cookie !== owner[turn]) return add({ at, how: "gone", op: "reply" }, 6);
      add({ at, how: "ok", op: "reply" }, 10);
      add({ at, how: "unavailable", op: "reply" });
      add({ at, how: "lost", op: "reply" });
      add({ at, how: "lost-kept", op: "reply" });
      add({ at, how: "gone", op: "reply" });
      if (body.rating === "bad") add({ at, how: "day_full", op: "reply" }, 2);
    });
    return out;
  },
  act(w, a) {
    const { state } = w;
    state.ops = [a.op === "reply" ? `reply ${a.how}` : a.op];
    state.seen = [];
    state.again = a.op === "again" ? a.turn : null;
    // Depois de uma falha o botão voltou atrás: é dali que a pessoa parte.
    for (const { failure, id, rating } of w.snapshots.votes.rows) {
      if (failure === null || w.snapshots.votes.pending.some(({ turn }) => turn === id)) continue;
      if (rating === null) delete state.clicked[id];
      else state.clicked[id] = rating;
    }
    if (a.op === "vote" || a.op === "again" || a.op === "swap") state.voted.push(a.turn);
    if (a.op === "vote" || a.op === "again") state.clicked[a.turn] = a.rating;
    if (a.op === "swap") state.clicked[a.turn] = a.rating === "good" ? "bad" : "good";
    if (a.op === "type") state.written[a.turn] = `about ${a.turn}`;
    if (a.op === "edit") state.written[a.turn] = a.text;
    if (a.op === "reply") {
      const { body, turn } = w.snapshots.votes.pending[a.at]!;
      if (a.how === "ok" || a.how === "lost-kept") {
        if (state.server[turn] && state.server[turn].rating !== body.rating) state.seen.push("vote-changed");
        if (body.rating === "bad" && body.comment === undefined && state.server[turn]?.comment) state.erased = turn;
        state.server[turn] = { comment: body.rating === "bad" ? (body.comment ?? null) : null, rating: body.rating };
        if (a.how === "ok" && body.comment !== undefined) {
          if (state.written[turn] === body.comment) delete state.written[turn];
          else if (state.written[turn] !== undefined) state.seen.push("edited-text-stays");
          state.seen.push("comment-kept");
        }
      }
      // Só o que foi guardado tira a dúvida: uma recusa não diz o que o servidor tem.
      if (a.how === "ok") state.unsure[turn] = false;
      else if (["lost", "lost-kept", "unavailable"].includes(a.how)) state.unsure[turn] = true;
      if (w.snapshots.votes.left.some(({ id }) => id === turn)) state.seen.push("late-reply");
    }
    w.hosts.votes.send(a);
  },
  check(w) {
    const { left, owner, pending, rows, shown } = w.snapshots.votes;
    const { again, clicked, erased, ops, seen, server, unsure, voted, written } = w.state;
    for (const op of ops) w.collect(op, "actions");
    for (const one of seen) w.collect(one);

    const waiting = pending.map(({ turn }) => turn);
    assert(new Set(waiting).size === waiting.length, "one-request-at-a-time", `requests for ${waiting.join()}`);

    if (again !== null) {
      w.collect("marked-again");
      assert(waiting.includes(again), "doubt-asks-again", `${again} is in doubt and the click sent nothing`);
    }

    assert(erased === null, "bad-erases-no-comment", `a bad vote erased the comment of ${erased}`);

    for (const one of rows) {
      const { failure, id, rating, sending, text } = one;
      assert(owner[id] === shown, "vote-of-this-conversation", `${shown} sees ${id}, asked by ${owner[id]}`);
      if (!voted.includes(id)) {
        const clean = rating === null && failure === null && !one.open && one.comment === null && text === "";
        assert(clean, "vote-of-this-conversation", `${id} was never rated and shows ${JSON.stringify(one)}`);
        continue;
      }
      // O que a pessoa escreveu só sai do campo quando o servidor o recebe.
      assert(text === (written[id] ?? ""), "text-is-not-lost", `${id} has "${text}", written "${written[id] ?? ""}"`);
      if (waiting.includes(id)) {
        assert(rating === clicked[id], "mark-is-the-last-click", `${id} shows ${rating}, clicked ${clicked[id]}`);
        continue;
      }
      assert(!sending, "nothing-left-sending", `${id} is still sending with no request open`);
      if (failure === null) {
        assert(rating === (clicked[id] ?? null), "mark-is-the-last-click", `${id} shows ${rating}, clicked ${clicked[id]}`);
      }
      // A tela admite a dúvida enquanto ela existe, e só então.
      if (failure !== "gone") {
        assert(one.unsure === (unsure[id] ?? false), "doubt-is-shown", `${id} shows ${one.unsure}, in doubt: ${unsure[id]}`);
      }
      if (unsure[id]) continue;
      assert(rating === (server[id]?.rating ?? null), "mark-is-what-the-server-has", `${id} shows ${rating}, server has ${server[id]?.rating}`);
      if (one.comment === "kept") {
        assert(server[id]?.comment !== null, "comment-is-not-erased", `${id} says the comment was sent and the server has none`);
      }
    }
    // Nada do que chega depois volta a uma conversa apagada.
    for (const { comment, failure, id, open, rating, text } of left) {
      const clean = rating === null && failure === null && comment === null && !open && text === "";
      assert(clean, "late-reply-marks-nothing", `${id} left the screen and still has a vote`);
    }
    if (shown !== "ana") w.collect("session-changed");
  },
});
