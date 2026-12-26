import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  closeComment,
  forgetVotes,
  rateAnswer,
  sendComment,
  typeComment,
  voteOf,
} from "~/lib/assistant-feedback";
import { queryClient } from "~/lib/query-client";

// O voto com a rede sob controle: cada pedido espera a resposta do teste.

interface Sent {
  answer: (status: number, body?: unknown) => Promise<void>;
  body: { comment?: string; rating: string };
  drop: () => Promise<void>;
  url: string;
}
let sent: Sent[] = [];

const tick = async () => {
  for (let index = 0; index < 6; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    flush();
  }
};

beforeEach(() => {
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/me")) return Promise.reject(new TypeError("offline"));
      return new Promise<Response>((resolve, reject) => {
        const body = JSON.parse(String(init!.body)) as Sent["body"];
        sent.push({
          answer: (status, answer) => {
            const kept = { case_id: null, comment_kept: body.comment !== undefined, rating: body.rating };
            resolve(new Response(JSON.stringify(answer ?? kept), { status }));
            return tick();
          },
          body,
          drop: () => {
            reject(new TypeError("Failed to fetch"));
            return tick();
          },
          url,
        });
      });
    }),
  );
});

afterEach(() => {
  forgetVotes();
  flush();
  vi.unstubAllGlobals();
});

const marked = (turn = "t1") => {
  flush();
  return voteOf(turn).rating;
};
/** Vota e o servidor guarda. */
async function voted(rating: "bad" | "good", turn = "t1"): Promise<void> {
  void rateAnswer(turn, rating);
  await sent.at(-1)!.answer(200);
  expect(marked(turn)).toBe(rating);
}

describe("a vote", () => {
  it("is marked at once, goes to the turn it is about, and a click on the marked button asks nothing", async () => {
    const outcome = rateAnswer("t/1", "good");
    expect(marked("t/1")).toBe("good");
    expect(sent.map(({ body, url }) => [url.split("/assistant/")[1], body])).toEqual([
      ["turns/t%2F1/feedback", { rating: "good" }],
    ]);
    await sent[0]!.answer(200);
    expect(await outcome).toBe("good");
    expect(await rateAnswer("t/1", "good")).toBeNull();
    expect(sent).toHaveLength(1);
    expect(marked("t2")).toBeNull();
  });

  it("changed twice in a row ends in the last one, one request at a time", async () => {
    void rateAnswer("t1", "good");
    void rateAnswer("t1", "bad");
    expect(marked()).toBe("bad");
    expect(sent).toHaveLength(1);
    await sent[0]!.answer(200);
    expect(sent.map(({ body }) => body.rating)).toEqual(["good", "bad"]);
    expect([marked(), voteOf("t1").open]).toEqual(["bad", false]);
    await sent[1]!.answer(200);
    expect([marked(), voteOf("t1").open]).toEqual(["bad", true]);
    expect(sent).toHaveLength(2);
  });

  it("back to the first before the answer sends nothing more", async () => {
    void rateAnswer("t1", "good");
    void rateAnswer("t1", "bad");
    void rateAnswer("t1", "good");
    await sent[0]!.answer(200);
    expect([marked(), sent.length]).toEqual(["good", 1]);
  });

  it.each([
    ["503", (one: Sent) => one.answer(503, { code: "unavailable", error: "busy" })],
    ["no connection", (one: Sent) => one.drop()],
    ["an answer out of contract", (one: Sent) => one.answer(200, { ok: true })],
  ])("after %s goes back to what was there, and can be tried again", async (_name, fail) => {
    await voted("good");
    const outcome = rateAnswer("t1", "bad");
    await fail(sent[1]!);
    expect(await outcome).toEqual({ on: "bad", unsure: true, why: "failed" });
    expect([marked(), voteOf("t1").open, voteOf("t1").failure?.why]).toEqual(["good", false, "failed"]);
    void rateAnswer("t1", "bad");
    flush();
    expect(voteOf("t1").failure).toBeNull();
    await sent[2]!.answer(200);
    expect([marked(), voteOf("t1").failure]).toEqual(["bad", null]);
  });

  it("the marked button asks nothing either after a refusal that gave the mark back to it", async () => {
    await voted("good");
    void rateAnswer("t1", "bad");
    await sent[1]!.answer(400, { error: "refused" });
    expect(await rateAnswer("t1", "good")).toBeNull();
    flush();
    expect(sent).toHaveLength(2);
    expect(voteOf("t1")).toMatchObject({ failure: { on: "bad", unsure: false, why: "failed" }, rating: "good" });
  });

  it.each(["good", "bad"] as const)("in doubt, a click on %s asks again, and only a kept answer ends the doubt", async (again) => {
    await voted("good");
    void rateAnswer("t1", "bad");
    await sent[1]!.drop();
    void rateAnswer("t1", again);
    expect(sent.map(({ body }) => body.rating)).toEqual(["good", "bad", again]);
    // Uma recusa não diz o que o pedido perdido deixou.
    await sent[2]!.answer(429, { code: "day_full", error: "full" });
    expect(voteOf("t1")).toMatchObject({ failure: { unsure: true, why: "day_full" }, rating: "good" });
    void rateAnswer("t1", again);
    await sent[3]!.answer(200);
    expect(voteOf("t1")).toMatchObject({ failure: null, rating: again });
    expect(await rateAnswer("t1", again)).toBeNull();
    expect(sent).toHaveLength(4);
  });

  it("the first vote in doubt marks nothing, and closing the field does not hide a doubt", async () => {
    void rateAnswer("t1", "good");
    await sent[0]!.drop();
    expect(voteOf("t1")).toMatchObject({ failure: { on: "good", unsure: true }, rating: null });
    await voted("bad");
    void rateAnswer("t1", "good");
    await sent[2]!.drop();
    closeComment("t1");
    flush();
    expect(voteOf("t1")).toMatchObject({ failure: { on: "good", unsure: true }, open: false, rating: "bad" });
  });

  it("without knowing what the server kept, going back asks again", async () => {
    await voted("good");
    void rateAnswer("t1", "bad");
    void rateAnswer("t1", "good");
    await sent[1]!.drop();
    expect(sent.map(({ body }) => body.rating)).toEqual(["good", "bad", "good"]);
    await sent[2]!.answer(200);
    expect([marked(), voteOf("t1").failure]).toEqual(["good", null]);
  });

  it("a refusal does not tell what an unanswered request left: going back still asks again", async () => {
    await voted("good");
    void rateAnswer("t1", "bad");
    await sent[1]!.drop();
    void rateAnswer("t1", "bad");
    void rateAnswer("t1", "good");
    await sent[2]!.answer(429, { code: "day_full", error: "full" });
    expect(sent.map(({ body }) => body.rating)).toEqual(["good", "bad", "bad", "good"]);
  });

  it("day_full keeps the mark that was there", async () => {
    await voted("good");
    void rateAnswer("t1", "bad");
    expect(marked()).toBe("bad");
    await sent[1]!.answer(429, { code: "day_full", error: "full" });
    expect(voteOf("t1")).toMatchObject({ failure: { on: "bad", why: "day_full" }, open: false, rating: "good" });
  });

  it("a kept vote changes the cases: the screens that show them read again, and a refused one does not", async () => {
    queryClient.setQueryData(["assistant-cases", "list", ""], { cases: [] });
    const old = () => queryClient.getQueryState(["assistant-cases", "list", ""])!.isInvalidated;
    void rateAnswer("t1", "bad");
    await sent[0]!.answer(429, { code: "day_full", error: "full" });
    expect(old()).toBe(false);
    void rateAnswer("t1", "bad");
    await sent[1]!.answer(200);
    expect(old()).toBe(true);
    queryClient.clear();
  });

  it("turn_gone ends the rating of that answer only", async () => {
    void rateAnswer("t1", "good");
    await sent[0]!.answer(404, { code: "turn_gone", error: "gone" });
    expect([marked(), voteOf("t1").failure?.why]).toEqual([null, "gone"]);
    await rateAnswer("t1", "bad");
    expect(sent).toHaveLength(1);
    await voted("bad", "t2");
  });

  it("a late answer marks nothing after the conversation is gone", async () => {
    const outcome = rateAnswer("t1", "bad");
    void rateAnswer("t2", "good");
    forgetVotes();
    await sent[0]!.answer(200);
    await sent[1]!.answer(503, { code: "unavailable", error: "busy" });
    expect(await outcome).toBeNull();
    for (const turn of ["t1", "t2"]) {
      expect(voteOf(turn)).toMatchObject({ failure: null, open: false, rating: null });
    }
    expect(sent).toHaveLength(2);
  });
});

describe("a comment that may have been kept", () => {
  /** O servidor guardou, ou não: a resposta dele se perdeu. */
  async function lost(text = "the date"): Promise<void> {
    await voted("bad");
    typeComment("t1", text);
    void sendComment("t1");
    await sent[1]!.drop();
  }
  const last = () => sent.at(-1)!;

  it.each([["open", false], ["closed", true]])("goes with the bad button again, with the field %s", async (_name, closed) => {
    await lost();
    if (closed) closeComment("t1");
    const outcome = rateAnswer("t1", "bad");
    expect(last().body).toEqual({ comment: "the date", rating: "bad" });
    await last().answer(200);
    expect(await outcome).toBe("comment_kept");
    expect(voteOf("t1")).toMatchObject({ comment: "kept", failure: null, open: false, text: "" });
    expect(await rateAnswer("t1", "bad")).toBeNull();
  });

  it("goes in every try until the server answers, and a refusal does not end that", async () => {
    await lost();
    void rateAnswer("t1", "bad");
    await last().answer(503, { code: "unavailable", error: "busy" });
    void rateAnswer("t1", "bad");
    await last().answer(429, { code: "day_full", error: "full" });
    void rateAnswer("t1", "bad");
    expect(sent.slice(1).map(({ body }) => body.comment)).toEqual(Array(4).fill("the date"));
  });

  it.each([["open", false], ["closed", true]])("edited after the failure: the button takes the sent text, the edited one waits (field %s)", async (_name, closed) => {
    await lost();
    typeComment("t1", "the date and the place");
    if (closed) closeComment("t1");
    void rateAnswer("t1", "bad");
    expect(last().body.comment).toBe("the date");
    await last().answer(200);
    expect(voteOf("t1")).toMatchObject({ comment: "kept", open: true, sending: false, text: "the date and the place" });
    void sendComment("t1");
    await last().answer(200);
    expect(last().body.comment).toBe("the date and the place");
    expect(voteOf("t1")).toMatchObject({ comment: "kept", open: false, text: "" });
  });

  it("the edited text sent while the button's request travels goes next", async () => {
    await lost();
    void rateAnswer("t1", "bad");
    typeComment("t1", "the place");
    void sendComment("t1");
    await sent[2]!.answer(200);
    expect(voteOf("t1")).toMatchObject({ sending: true, text: "the place" });
    expect(sent[3]!.body).toEqual({ comment: "the place", rating: "bad" });
    await sent[3]!.answer(200);
    expect(voteOf("t1")).toMatchObject({ open: false, sending: false, text: "" });
  });

  it("the same text sent while the button's request travels does not go twice", async () => {
    await lost();
    void rateAnswer("t1", "bad");
    void sendComment("t1");
    await sent[2]!.answer(200);
    expect(sent).toHaveLength(3);
    expect(voteOf("t1")).toMatchObject({ comment: "kept", failure: null, open: false, sending: false, text: "" });
  });

  it("good in between, without an answer, does not drop it; a kept good erases it", async () => {
    await lost();
    void rateAnswer("t1", "good");
    expect(last().body).toEqual({ rating: "good" });
    await last().drop();
    void rateAnswer("t1", "bad");
    expect(last().body).toEqual({ comment: "the date", rating: "bad" });
    await last().drop();
    void rateAnswer("t1", "good");
    void rateAnswer("t1", "bad");
    await last().answer(200);
    expect(last().body).toEqual({ comment: "the date", rating: "bad" });
    await last().answer(200);
    await voted("good");
    await voted("bad");
    expect(last().body).toEqual({ rating: "bad" });
  });

  it("a kept good ends the wait of one that never got an answer", async () => {
    await lost();
    await voted("good");
    await voted("bad");
    expect(last().body).toEqual({ rating: "bad" });
    expect(voteOf("t1")).toMatchObject({ open: true, text: "the date" });
  });

  it.each([
    ["one in doubt", () => sent[1]!.drop(), 2],
    ["one that was kept", () => sent[1]!.answer(200), 2],
  ])("good, bad and good at once, with the bad one refused, ends the wait of %s", async (_, settle, first) => {
    await voted("bad");
    typeComment("t1", "the date");
    void sendComment("t1");
    await settle();
    void rateAnswer("t1", "good");
    void rateAnswer("t1", "bad");
    await sent[first]!.answer(200);
    void rateAnswer("t1", "good");
    await sent[first + 1]!.answer(429, { code: "day_full", error: "full" });
    expect(voteOf("t1")).toMatchObject({ comment: null, failure: null, rating: "good" });
    void rateAnswer("t1", "bad");
    expect(last().body).toEqual({ rating: "bad" });
  });

  it("lost after a quick good and bad, which took the mark back to good: bad takes it again", async () => {
    await voted("bad");
    typeComment("t1", "the date");
    void sendComment("t1");
    await last().answer(200);
    void rateAnswer("t1", "good");
    void rateAnswer("t1", "bad");
    await sent[2]!.answer(200);
    await sent[3]!.drop();
    expect(marked()).toBe("good");
    void rateAnswer("t1", "bad");
    expect(last().body).toEqual({ comment: "the date", rating: "bad" });
  });

  it("the server answered another one: the lost one does not come back in its place", async () => {
    await lost();
    typeComment("t1", "the place");
    void sendComment("t1");
    await last().answer(200);
    void rateAnswer("t1", "good");
    void rateAnswer("t1", "bad");
    await last().answer(200);
    expect(last().body).toEqual({ comment: "the place", rating: "bad" });
  });

  it("refused without doubt, it goes only when the person sends it again", async () => {
    await voted("bad");
    typeComment("t1", "the date");
    void sendComment("t1");
    await last().answer(429, { code: "day_full", error: "full" });
    void rateAnswer("t1", "good");
    void rateAnswer("t1", "bad");
    await last().answer(200);
    expect(last().body).toEqual({ rating: "bad" });
    await last().answer(200);
    expect(voteOf("t1")).toMatchObject({ open: true, text: "the date" });
  });

  it("a case already analyzed, or an answer that is gone, ends it", async () => {
    await lost();
    const outcome = rateAnswer("t1", "bad");
    await last().answer(200, { case_id: "c1", comment_kept: false, rating: "bad" });
    expect([await outcome, voteOf("t1").comment]).toEqual(["comment_not_kept", "not_kept"]);
    expect(await rateAnswer("t1", "bad")).toBeNull();
    forgetVotes();
    sent = [];
    await lost();
    void rateAnswer("t1", "bad");
    await last().answer(404, { code: "turn_gone", error: "gone" });
    expect(voteOf("t1")).toMatchObject({ failure: { why: "gone" }, text: "the date" });
    expect(await rateAnswer("t1", "bad")).toBeNull();
  });
});

describe("the comment", () => {
  it("goes with the bad vote, closes the field and is not lost by a later request", async () => {
    await voted("bad");
    typeComment("t1", "  It moved in March.  ");
    const outcome = sendComment("t1");
    flush();
    expect([sent[1]!.body, voteOf("t1").sending]).toEqual([{ comment: "It moved in March.", rating: "bad" }, true]);
    await sent[1]!.answer(200);
    expect(await outcome).toBe("comment_kept");
    expect(voteOf("t1")).toMatchObject({ comment: "kept", open: false, sending: false, text: "" });
    // "Boa" ficou sem resposta, e a pessoa voltou: o servidor recebe o comentário de novo.
    void rateAnswer("t1", "good");
    void rateAnswer("t1", "bad");
    await sent[2]!.drop();
    expect(sent[3]!.body).toEqual({ comment: "It moved in March.", rating: "bad" });
  });

  it("good and back to bad in a row: the server erased it with the good vote, and gets it again", async () => {
    await voted("bad");
    typeComment("t1", "the date");
    void sendComment("t1");
    await sent[1]!.answer(200);
    void rateAnswer("t1", "good");
    void rateAnswer("t1", "bad");
    await sent[2]!.answer(200);
    expect(sent[3]!.body).toEqual({ comment: "the date", rating: "bad" });
    await sent[3]!.answer(200);
    expect(voteOf("t1")).toMatchObject({ comment: "kept", open: false, rating: "bad" });
    // Com "boa" confirmada, o comentário já não existe para um "ruim" novo.
    await voted("good");
    await voted("bad");
    expect(sent.at(-1)!.body).toEqual({ rating: "bad" });
    expect(voteOf("t1")).toMatchObject({ comment: null, open: true });
  });

  it("stays written when sending fails, also with the field closed meanwhile", async () => {
    await voted("bad");
    typeComment("t1", "the date");
    void sendComment("t1");
    closeComment("t1");
    flush();
    expect(voteOf("t1").open).toBe(false);
    await sent[1]!.drop();
    expect(voteOf("t1")).toMatchObject({
      failure: { on: "comment", why: "failed" }, open: true, rating: "bad", sending: false, text: "the date",
    });
    void sendComment("t1");
    await sent[2]!.answer(200);
    expect([sent[2]!.body.comment, voteOf("t1").comment]).toEqual(["the date", "kept"]);
  });

  it("the answer can no longer be rated: the text stays, and nothing more is sent", async () => {
    await voted("bad");
    typeComment("t1", "the date");
    void sendComment("t1");
    await sent[1]!.answer(404, { code: "turn_gone", error: "gone" });
    expect(voteOf("t1")).toMatchObject({ failure: { on: "comment", why: "gone" }, open: true, text: "the date" });
    expect(await sendComment("t1")).toBeNull();
    closeComment("t1");
    flush();
    expect(voteOf("t1").failure?.why).toBe("gone");
    expect(sent).toHaveLength(2);
  });

  it("changing to good hides the field; if that fails, it is back with the text", async () => {
    await voted("bad");
    typeComment("t1", "the date");
    void rateAnswer("t1", "good");
    expect(marked()).toBe("good");
    await sent[1]!.answer(503, { code: "unavailable", error: "busy" });
    expect(voteOf("t1")).toMatchObject({ open: true, rating: "bad", text: "the date" });
    void rateAnswer("t1", "good");
    await sent[2]!.answer(200);
    expect(voteOf("t1")).toMatchObject({ open: false, rating: "good" });
  });

  it("changed to good while it travels: the last word is good", async () => {
    await voted("bad");
    typeComment("t1", "the date");
    void sendComment("t1");
    void rateAnswer("t1", "good");
    await sent[1]!.answer(200);
    await sent[2]!.answer(200);
    expect(sent.map(({ body }) => body)).toEqual([
      { rating: "bad" },
      { comment: "the date", rating: "bad" },
      { rating: "good" },
    ]);
    expect(voteOf("t1")).toMatchObject({ comment: null, open: false, rating: "good" });
  });

  it("written while a vote travels still goes when that vote is refused", async () => {
    await voted("bad");
    void rateAnswer("t1", "good");
    void rateAnswer("t1", "bad");
    await sent[1]!.answer(200);
    typeComment("t1", "the date");
    void sendComment("t1");
    await sent[2]!.answer(429, { code: "day_full", error: "full" });
    expect(sent[3]!.body).toEqual({ comment: "the date", rating: "bad" });
    await sent[3]!.answer(200);
    expect(voteOf("t1")).toMatchObject({ comment: "kept", rating: "bad", sending: false });
  });

  it("a case already analyzed says that the comment was not kept", async () => {
    await voted("bad");
    typeComment("t1", "the date");
    const outcome = sendComment("t1");
    await sent[1]!.answer(200, { case_id: "c1", comment_kept: false, rating: "bad" });
    expect([await outcome, voteOf("t1").comment]).toEqual(["comment_not_kept", "not_kept"]);
  });

  it("counts as the server does: 1,000 characters go, one more does not, spaces around do not count", async () => {
    await voted("bad");
    typeComment("t1", "😀".repeat(1_001));
    expect(await sendComment("t1")).toBeNull();
    typeComment("t1", "   ");
    expect(await sendComment("t1")).toBeNull();
    expect(sent).toHaveLength(1);
    typeComment("t1", ` ${"😀".repeat(1_000)} `);
    void sendComment("t1");
    expect(sent[1]!.body.comment).toBe("😀".repeat(1_000));
  });
});
