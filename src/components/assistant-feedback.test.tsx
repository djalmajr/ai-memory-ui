import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { A, B, ask, bob, button, go, json, key, net, open, panel, settle, setUpApp, start, tearDownApp, toggle } from "~/components/assistant-app.testkit";
import { installViewport } from "~/lib/assistant-viewport.testkit";
import { applyServerIdentity } from "~/lib/auth";
import { switchLocale } from "~/lib/i18n";

// Os botões de boa e má resposta e o campo do comentário, no app real.

interface Vote {
  answer: (status?: number, body?: unknown) => Promise<void>;
  body: { comment?: string; rating: string };
  turn: string;
}
let votes: Vote[] = [];

beforeEach(() => {
  setUpApp();
  votes = [];
  net.route = (url, init) => {
    const turn = /\/assistant\/turns\/([^/]+)\/feedback$/.exec(url)?.[1];
    if (turn === undefined) return undefined;
    return new Promise((resolve) => {
      const body = JSON.parse(String(init!.body)) as Vote["body"];
      votes.push({
        answer: (status = 200, answer?: unknown) => {
          resolve(json(answer ?? { case_id: null, comment_kept: body.comment !== undefined, rating: body.rating }, status));
          return settle();
        },
        body,
        turn,
      });
    });
  };
});
afterEach(async () => {
  switchLocale("en");
  await tearDownApp();
});

async function answered(turnId: string | undefined, text = "an answer", question = "a question") {
  const turn = await ask(question);
  turn.push("answer", { citations: [], text });
  turn.push("done", turnId === undefined ? undefined : { turn_id: turnId });
  await settle();
}
const answers = () => [...panel()!.querySelectorAll<HTMLElement>('[data-role="assistant"]')];
const last = () => answers().at(-1)!;
const vote = (name: "bad" | "good", scope: ParentNode = last()) =>
  scope.querySelector<HTMLButtonElement>(`[data-action="${name}"]`);
const pressed = (scope: ParentNode = last()) =>
  (["good", "bad"] as const).map((name) => vote(name, scope)?.getAttribute("aria-pressed"));
const form = (scope: ParentNode = last()) => scope.querySelector<HTMLElement>('[data-testid="assistant-comment"]');
const field = () => form()!.querySelector("textarea")!;
const line = () => last().querySelector('[data-testid="assistant-vote-line"]')?.textContent;
const announced = () => panel()!.querySelector('[data-testid="assistant-announcement"]')!.textContent;
const press = (element: HTMLElement) => {
  element.focus();
  element.click();
  flush();
};
function write(text: string): void {
  field().value = text;
  field().dispatchEvent(new Event("input", { bubbles: true }));
  flush();
}
async function saidBad(): Promise<void> {
  press(vote("bad")!);
  await votes.at(-1)!.answer();
  expect(form()).not.toBeNull();
}

describe("where the buttons are", () => {
  it("right after Copy, with the time last, and only under an answer", async () => {
    await start(A);
    await open();
    await answered("t1");
    const names = [...last().querySelectorAll('[data-testid="assistant-message-actions"] :is(button, time)')].map(
      (one) => one.getAttribute("aria-label") ?? one.tagName,
    );
    expect(names).toEqual(["Copy message", "Good answer", "Bad answer", "Redo answer", "TIME"]);
    expect(pressed()).toEqual(["false", "false"]);
    expect(panel()!.querySelector('[data-role="user"] [data-action="good"]')).toBeNull();
  });

  it("an older server, an answer in error and one that was stopped have none, nor an empty place", async () => {
    await start(A);
    await open();
    const plain = () => {
      expect([vote("good"), vote("bad"), last().querySelector('[data-testid="assistant-vote-gone"]')]).toEqual([null, null, null]);
    };
    await answered(undefined);
    plain();
    const failed = await ask("again");
    failed.push("delta", { text: "half" });
    failed.push("error", { code: "provider_error", message: "no" });
    failed.push("done", { turn_id: "t-error" });
    await settle();
    plain();
    const stopped = await ask("and again");
    stopped.push("delta", { text: "half" });
    await settle();
    button("Stop")!.click();
    await settle();
    plain();
    // Um id que não serve termina o turno do mesmo jeito.
    const odd = await ask("odd");
    odd.push("answer", { citations: [], text: "fine" });
    odd.push("done", { turn_id: 7 });
    await settle();
    plain();
    expect(button("Send")).toBeDefined();
  });
});

describe("a vote", () => {
  it("is marked at the click, filled, said when kept, and the other button changes it", async () => {
    await start(A);
    await open();
    await answered("t1");
    press(vote("good")!);
    expect(pressed()).toEqual(["true", "false"]);
    expect(vote("good")!.querySelector("svg")!.getAttribute("fill")).toBe("currentColor");
    expect(vote("bad")!.querySelector("svg")!.getAttribute("fill")).toBe("none");
    await votes[0]!.answer();
    expect(announced()).toBe("Rating kept: good answer.");
    press(vote("good")!);
    await settle();
    expect(votes).toHaveLength(1);
    await saidBad();
    expect(pressed()).toEqual(["false", "true"]);
    expect(votes.map(({ body, turn }) => [turn, body])).toEqual([
      ["t1", { rating: "good" }],
      ["t1", { rating: "bad" }],
    ]);
    // O foco continua onde a pessoa clicou; o campo é a parada seguinte do Tab.
    expect(document.activeElement).toBe(vote("bad"));
    expect(announced()).toContain("bad answer");
  });

  it("day_full says so, in the hint too, and the vote that was there stays marked", async () => {
    await start(A);
    await open();
    await answered("t1");
    press(vote("good")!);
    await votes[0]!.answer();
    press(vote("bad")!);
    await votes[1]!.answer(429, { code: "day_full", error: "full" });
    expect(pressed()).toEqual(["true", "false"]);
    const said = "Today's limit was reached, and this rating was not kept.";
    expect([line(), announced(), form()]).toEqual([said, said, null]);
  });

  it("503 goes back, says so, and trying again works", async () => {
    await start(A);
    await open();
    await answered("t1");
    press(vote("good")!);
    await votes[0]!.answer(503, { code: "unavailable", error: "busy" });
    expect(pressed()).toEqual(["false", "false"]);
    expect([line(), announced()]).toEqual(Array(2).fill("The rating could not be kept. Try again."));
    press(vote("good")!);
    expect([announced(), line()]).toEqual(["", undefined]);
    await votes[1]!.answer();
    expect(pressed()).toEqual(["true", "false"]);
  });

  it("turn_gone takes the buttons of that answer out, keeps the neighbors in place and says why", async () => {
    await start(A);
    await open();
    await answered("t1");
    await answered("t2", "another", "another question");
    press(vote("bad")!);
    await votes[0]!.answer(404, { code: "turn_gone", error: "gone" });
    expect([vote("good"), vote("bad")]).toEqual([null, null]);
    expect(last().querySelector('[data-testid="assistant-vote-gone"]')).not.toBeNull();
    expect([line(), announced()]).toEqual(Array(2).fill("This answer can no longer be rated."));
    expect(document.activeElement).toBe(last().querySelector('[data-action="copy"]'));
    expect(pressed(answers()[0]!)).toEqual(["false", "false"]);
  });

  it("each version of an answer has its own", async () => {
    await start(A);
    await open();
    await answered("t1", "first");
    press(vote("good")!);
    await votes[0]!.answer();
    press(panel()!.querySelector<HTMLElement>('[data-action="edit"]')!);
    await settle();
    const editor = panel()!.querySelector<HTMLTextAreaElement>('[data-testid="assistant-edit"] textarea')!;
    key(editor, "Enter");
    await settle();
    net.turns.at(-1)!.push("answer", { citations: [], text: "second" });
    net.turns.at(-1)!.push("done", { turn_id: "t2" });
    await settle();
    expect(last().textContent).toContain("second");
    expect(pressed()).toEqual(["false", "false"]);
    await saidBad();
    write("the date");
    press(button("Previous version")!);
    await settle();
    expect(last().textContent).toContain("first");
    expect([pressed(), form()]).toEqual([["true", "false"], null]);
    press(button("Next version")!);
    await settle();
    expect([pressed(), field().value]).toEqual([["false", "true"], "the date"]);
  });
});

describe("the comment", () => {
  it("opens under a bad answer, is sent by Enter and gives way to a line", async () => {
    await start(A);
    await open();
    await answered("t1");
    await saidBad();
    expect(field().labels![0]!.textContent).toBe("What was missing? (optional)");
    expect(document.getElementById(field().getAttribute("aria-describedby")!)!.textContent).toContain("kept for a limited time");
    // Embaixo das ações: elas não saem do lugar.
    expect(vote("bad")!.compareDocumentPosition(form()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(button("Send comment")!.getAttribute("aria-disabled")).toBe("true");
    field().focus();
    write("It moved in March.");
    key(field(), "Enter");
    await settle();
    expect(votes[1]!.body).toEqual({ comment: "It moved in March.", rating: "bad" });
    expect(field().readOnly).toBe(true);
    await votes[1]!.answer();
    expect([form(), line(), announced()]).toEqual([null, "Comment sent.", "Comment sent."]);
    expect(document.activeElement).toBe(vote("bad"));
    expect(net.turns).toHaveLength(1);
  });

  it("a failure keeps the text, says why and lets it be sent again", async () => {
    await start(A);
    await open();
    await answered("t1");
    await saidBad();
    write("the date");
    press(button("Send comment")!);
    await votes[1]!.answer(503, { code: "unavailable", error: "busy" });
    expect([field().value, line(), pressed()]).toEqual(["the date", "The comment could not be sent. Try again.", ["false", "true"]]);
    press(button("Send comment")!);
    await votes[2]!.answer();
    expect(line()).toBe("Comment sent.");
  });

  it("Esc closes only the field in the sheet, with the focus back on the button; Close and good close it too", async () => {
    installViewport(390);
    await start(A);
    await open();
    await answered("t1");
    await saidBad();
    field().focus();
    key(field(), "Escape");
    await settle();
    expect([form(), panel()!.hidden, document.activeElement === vote("bad")]).toEqual([null, false, true]);
    press(vote("good")!);
    await votes.at(-1)!.answer();
    await saidBad();
    press(button("Close comment")!);
    await settle();
    expect(form()).toBeNull();
    press(vote("good")!);
    await votes.at(-1)!.answer();
    await saidBad();
    press(vote("good")!);
    expect(form()).toBeNull();
  });

  it("counts near the limit and does not send over it", async () => {
    await start(A);
    await open();
    await answered("t1");
    await saidBad();
    const count = () => form()!.querySelector('[data-testid="assistant-comment-count"]')?.textContent;
    write("a".repeat(899));
    expect(count()).toBeUndefined();
    write("a".repeat(1_001));
    expect([count(), button("Send comment")!.getAttribute("aria-disabled")]).toEqual(["1001 of 1000 characters", "true"]);
    expect(field().getAttribute("aria-invalid")).toBe("true");
    key(field(), "Enter");
    await settle();
    expect(votes).toHaveLength(1);
  });

  it("stays, with the text, through a new answer, another screen and the panel closed and open again", async () => {
    await start(A);
    await open();
    await answered("t1");
    await saidBad();
    write("the date");
    // O campo de pergunta é o último; o do comentário vem antes dele.
    const question = [...panel()!.querySelectorAll("textarea")].at(-1)!;
    question.value = "another question";
    question.dispatchEvent(new Event("input", { bubbles: true }));
    flush();
    key(question, "Enter");
    await settle();
    const turn = net.turns.at(-1)!;
    turn.push("delta", { text: "more" });
    await settle();
    const first = () => form(answers()[0]!)!.querySelector("textarea")!;
    expect(first().value).toBe("the date");
    // Votar não espera a resposta em curso.
    press(vote("good", answers()[0]!)!);
    expect(votes).toHaveLength(2);
    await votes[1]!.answer(503, { code: "unavailable", error: "busy" });
    turn.push("answer", { citations: [], text: "more" });
    turn.push("done", { turn_id: "t2" });
    await settle();
    await go(B);
    panel()!.querySelector<HTMLElement>('button[aria-label="Close"]')!.click();
    await settle();
    expect(panel()!.hidden).toBe(true);
    toggle()!.click();
    await settle();
    expect(first().value).toBe("the date");
  });
});

describe("a conversation that is gone", () => {
  it("cleared: a late answer marks and says nothing in the new one", async () => {
    await start(A);
    await open();
    await answered("t1");
    press(vote("bad")!);
    button("Clear conversation")!.click();
    await settle();
    await answered("t2", "new answer", "new question");
    const before = announced();
    await votes[0]!.answer();
    expect([pressed(), form(), line(), announced()]).toEqual([["false", "false"], null, undefined, before]);
  });

  it("another person signed in: the same, and their vote is only theirs", async () => {
    await start(A);
    await open();
    await answered("t1");
    press(vote("bad")!);
    net.me = bob;
    applyServerIdentity(bob);
    await settle();
    await open();
    await answered("t2", "for bob", "bob asks");
    const before = announced();
    await votes[0]!.answer(429, { code: "day_full", error: "full" });
    expect([answers().length, pressed(), line(), announced()]).toEqual([1, ["false", "false"], undefined, before]);
  });

  it("refused because the session is of somebody else now: the conversation leaves the screen", async () => {
    await start(A);
    await open();
    await answered("t1");
    net.me = bob;
    press(vote("good")!);
    await votes[0]!.answer(404, { code: "turn_gone", error: "gone" });
    await settle();
    expect(panel()?.querySelector('[data-role="assistant"]') ?? null).toBeNull();
  });
});

it("speaks the three languages", async () => {
  await start(A);
  await open();
  await answered("t1");
  await saidBad();
  switchLocale("pt-BR");
  await settle();
  expect([vote("good")!.getAttribute("aria-label"), field().labels![0]!.textContent]).toEqual([
    "Boa resposta",
    "O que faltou? (opcional)",
  ]);
  switchLocale("es");
  await settle();
  expect([vote("bad")!.getAttribute("aria-label"), field().labels![0]!.textContent]).toEqual([
    "Mala respuesta",
    "¿Qué faltó? (opcional)",
  ]);
});
