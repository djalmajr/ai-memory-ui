import { createRoot, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { A, B, ask, bob, button, card, commit, composer, draft, go, host, json, key, net, open, panel, root, router, settle, setUpApp, shown, start, tearDownApp, toggle, writeInAlpha } from "~/components/assistant-app.testkit";
import { voiceClock } from "~/components/assistant-composer";
import { installViewport } from "~/lib/assistant-viewport.testkit";
import { applyServerIdentity, signOut } from "~/lib/auth";
import { useAssistantThread } from "~/lib/assistant-thread";
import { createDictation, voiceLevel, type DictationLimits } from "~/lib/dictation";
import { switchLocale } from "~/lib/i18n";
import { queryClient } from "~/lib/query-client";

// Conversa, composer e ditado no app real, com microfone, gravador e serviço
// falsos.

class FakeTrack {
  live = true;
  stop() {
    this.live = false;
  }
}

const mic = {
  error: undefined as string | undefined,
  gate: undefined as Promise<void> | undefined,
  tracks: [] as FakeTrack[],
};
const live = () => mic.tracks.filter((track) => track.live).length;

class FakeRecorder {
  static isTypeSupported = (type: string) => type.startsWith("audio/webm");
  static all: FakeRecorder[] = [];
  static data = "sound";
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onerror: (() => void) | null = null;
  onstop: (() => void) | null = null;
  state = "inactive";
  constructor(_stream: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? "";
    FakeRecorder.all.push(this);
  }
  start() {
    this.state = "recording";
  }
  emit(data: string) {
    this.ondataavailable?.({ data: new Blob([data]) });
  }
  stop() {
    this.state = "inactive";
    // Como no navegador: os dados e o `stop` chegam depois, em outra tarefa.
    setTimeout(() => {
      this.emit(FakeRecorder.data);
      this.onstop?.();
    }, 0);
  }
}

const action = (label: string, scope: ParentNode = panel()!) =>
  scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const bar = () => panel()!.querySelector<HTMLElement>('[data-testid="assistant-dictation"]');
const voiceError = () => panel()!.querySelector('[data-testid="assistant-voice-error"]')?.textContent;
const announced = () => panel()!.querySelector('[data-testid="assistant-announcement"]')!.textContent;
const messages = (role: string) => [...panel()!.querySelectorAll<HTMLElement>(`[data-role="${role}"]`)];
const isDisabled = (element: Element | null) => element?.getAttribute("aria-disabled") === "true";

/** Como no navegador: o clique também leva o foco ao botão. */
function press(label: string): void {
  action(label)!.focus();
  action(label)!.click();
}

/** Clique de ponteiro: ao contrário de `click()`, conta em `detail`. */
function pointerClick(target: Element): void {
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
}

/** O servidor mudou de resposta e a aba voltou a perguntar. */
async function refetchStatus(): Promise<void> {
  void queryClient.invalidateQueries({ queryKey: ["assistant", "status"] });
  await settle(30);
}

const statusAnswers = (status: number) => {
  net.route = (url) => {
    if (url.endsWith("/assistant/status")) return json({}, status);
    return status === 401 && url.endsWith("/auth/me") ? json({}, 401) : undefined;
  };
};

async function record(): Promise<void> {
  press("Dictate");
  await settle();
  expect(bar()?.dataset.state).toBe("recording");
  expect(live()).toBe(1);
}

async function stopRecording(): Promise<(typeof net.uploads)[number]> {
  const before = net.uploads.length;
  action("Stop and transcribe")!.click();
  await settle();
  expect(net.uploads).toHaveLength(before + 1);
  return net.uploads.at(-1)!;
}

async function answered(text = "an answer", question = "a question") {
  const turn = await ask(question);
  turn.push("answer", { citations: [], text });
  turn.push("done");
  await settle();
  return turn;
}

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  setUpApp();
  net.status = {
    available: true,
    reason: "ok",
    transcription: { available: true, max_bytes: 1_000, max_seconds: 120 },
  };
  Object.assign(mic, { error: undefined, gate: undefined, tracks: [] });
  FakeRecorder.all = [];
  FakeRecorder.data = "sound";
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => {
        await mic.gate;
        if (mic.error) throw new DOMException("no", mic.error);
        const track = new FakeTrack();
        mic.tracks.push(track);
        return { getTracks: () => [track] };
      },
    },
  });
});
afterEach(async () => {
  switchLocale("en");
  await tearDownApp();
  expect(live(), "no test may leave the microphone on").toBe(0);
});

describe("[C1] composer", () => {
  it("has icon buttons with accessible names; an empty one is not dimmed", async () => {
    await start(A);
    await open();
    const send = action("Send")!;
    expect(send.textContent).toBe("");
    expect(send.className).toContain("rounded-full");
    expect(isDisabled(send)).toBe(true);
    expect(composer().disabled).toBe(false);
    expect(panel()!.querySelector("[data-slot=input-group] :disabled")).toBeNull();
    draft("hi");
    await settle(2);
    expect(isDisabled(send)).toBe(false);
    send.click();
    await settle();
    expect(net.turns).toHaveLength(1);
  });

  it("a stop button takes the place of send while an answer runs", async () => {
    await start(A);
    await open();
    await ask("hi");
    expect(action("Send")).toBeNull();
    action("Stop")!.click();
    await settle();
    expect(action("Stop")).toBeNull();
    expect(action("Send")).not.toBeNull();
    expect(document.activeElement).toBe(composer());
  });
});

describe("a stopped answer says so", () => {
  const notice = () => messages("assistant").map((one) => one.textContent!.includes("Answer stopped"));

  it("with no text and with part of it, until it is asked for again", async () => {
    await start(A);
    await open();
    await ask("one");
    net.turns.at(-1)!.push("step", { summary: "looked", tool: "search" });
    await settle();
    expect(notice()).toEqual([false]);
    action("Stop")!.click();
    await settle();
    expect(notice()).toEqual([true]);
    const boxes = (answer: Element) => [...answer.querySelectorAll('[data-slot="bubble-content"]')];
    const [stopped] = messages("assistant");
    expect(boxes(stopped!).map((one) => one.textContent), "without text, in the box").toEqual(["Answer stopped"]);
    expect(panel()!.querySelector('[role="alert"]'), "the person chose it").toBeNull();
    expect(boxes(stopped!)[0]!.querySelector('[data-status="error"]')).toBeNull();
    expect(boxes(stopped!)[0]!.contains(action("Redo answer"))).toBe(false);
    await ask("two");
    net.turns.at(-1)!.push("delta", { text: "half of the" });
    await settle();
    action("Stop")!.click();
    await settle();
    expect(panel()!.textContent).toContain("half of the");
    expect(notice()).toEqual([true, true]);
    const partial = messages("assistant")[1]!;
    expect(boxes(partial).map((one) => one.textContent!.trim()), "with text, under the box").toEqual(["half of the"]);
    expect(boxes(partial)[0]!.className).toBe(boxes(stopped!)[0]!.className);
    action("Redo answer")!.click();
    await settle();
    net.turns.at(-1)!.push("answer", { citations: [], text: "whole" });
    net.turns.at(-1)!.push("done");
    await settle();
    expect(notice()).toEqual([true, false]);
  });

  it.each(["a new question", "a redo"])(
    "%s stopped while the session is checked leaves the finished answer as it was",
    async (what) => {
      await start(A);
      await open();
      await answered("the long answer");
      const sent = net.turns.length;
      net.route = (url) =>
        url.endsWith("/auth/me") ? (new Promise(() => {}) as never) : undefined;
      if (what === "a redo") action("Redo answer")!.click();
      else useAssistantThread().send("second", null);
      await settle();
      action("Stop")!.click();
      await settle();
      expect(net.turns).toHaveLength(sent);
      expect(notice()).toEqual([false]);
    },
  );

  it("but not one whose final text had already arrived", async () => {
    await start(A);
    await open();
    await ask("one");
    net.turns.at(-1)!.push("answer", { citations: [], text: "whole" });
    await settle();
    action("Stop")!.click();
    await settle();
    expect(panel()!.textContent).toContain("whole");
    expect(notice()).toEqual([false]);
  });

  it("and an answer that came back from a redo was not the one stopped", async () => {
    await start(A);
    await open();
    await answered("the long answer");
    action("Redo answer")!.click();
    await settle();
    action("Stop")!.click();
    await settle();
    expect(panel()!.textContent).toContain("the long answer");
    expect(notice()).toEqual([false]);
  });
});

it("clearing the conversation also empties what the screen reader holds", async () => {
  await start(A);
  await open();
  await answered("the box is blue");
  expect(announced()).toContain("the box is blue");
  action("Clear conversation")!.click();
  await settle();
  expect(announced()).toBe("");
});

it("two sources with the same title show which page each one is", async () => {
  await start(A);
  await open();
  await ask("hi");
  const source = (project: string, path: string, title: string) => ({ path, project, title, workspace: "w" });
  net.turns.at(-1)!.push("answer", {
    citations: [
      source("p", "notes/a.md", "Contacts"),
      source("p", "notes/b.md", "Contacts"),
      source("q", "notes/b.md", "Contacts"),
      source("p", "box.md", "Box"),
    ],
    text: "done",
  });
  net.turns.at(-1)!.push("done");
  await settle();
  const list = Array.from(messages("assistant")[0]!.querySelectorAll("button")).find((button) =>
    button.textContent!.includes("4 sources"),
  )!;
  list.click();
  await settle();
  const names = Array.from(messages("assistant")[0]!.querySelectorAll("a")).map((link) => link.textContent!.trim());
  expect(names).toEqual([
    "Contacts · notes/a.md",
    "Contacts · p/notes/b.md",
    "Contacts · q/notes/b.md",
    "Box",
  ]);
});

describe("[C2] messages", () => {
  it("the person's bubble is primary, the answer's is muted, and cards stay outside it", async () => {
    await start(A);
    await open();
    const turn = await ask("hi");
    turn.push("proposal", writeInAlpha);
    turn.push("answer", { citations: [], text: "done" });
    turn.push("done");
    await settle();
    expect(messages("user")[0]!.querySelector('[data-slot="bubble"]')!.getAttribute("data-variant")).toBe("default");
    const bubble = messages("assistant")[0]!.querySelector('[data-slot="bubble"]')!;
    expect(bubble.getAttribute("data-variant")).toBe("outline");
    expect(bubble.textContent).toContain("done");
    expect(bubble.contains(card())).toBe(false);
  });
});

describe("[C3] actions under a message", () => {
  it("copies the text of a question and of an answer", async () => {
    await start(A);
    await open();
    await answered("**bold** answer", "my question");
    action("Copy message", messages("user")[0])!.click();
    action("Copy message", messages("assistant")[0])!.click();
    await settle();
    expect(writeText.mock.calls).toEqual([["my question"], ["**bold** answer"]]);
    expect(action("Copied", messages("assistant")[0])).not.toBeNull();
  });

  it("edit exists on every question and redo on the last answer, and they stay in place but off while an answer runs", async () => {
    await start(A);
    await open();
    await answered("one", "first");
    await answered("two", "second");
    const has = (label: string) =>
      [...messages("user"), ...messages("assistant")].map((message) => action(label, message) !== null);
    expect(has("Edit question")).toEqual([true, true, false, false]);
    expect(has("Redo answer")).toEqual([false, false, false, true]);
    const turn = await ask("third");
    expect(messages("user").map((one) => isDisabled(action("Edit question", one)))).toEqual([true, true, true]);
    action("Edit question")!.click();
    await settle();
    expect(panel()!.querySelectorAll("textarea"), "no field opens").toHaveLength(1);
    expect(action("Redo answer"), "there is no answer to redo yet").toBeNull();
    turn.push("done", { citations: [], text: "three" });
    await settle();
    expect(isDisabled(action("Edit question"))).toBe(false);
    expect(isDisabled(action("Redo answer"))).toBe(false);
    expect(panel()!.querySelector('[aria-label*="like" i]')).toBeNull();
  });

  it("redo replaces the answer, asking the same question in the project it was asked in", async () => {
    await start(A);
    await open();
    await answered("zero", "earlier");
    await answered("old answer", "first");
    draft("kept");
    await go(B);
    action("Redo answer")!.click();
    await settle();
    expect(net.turns).toHaveLength(3);
    const turn = net.turns[2]!;
    expect(turn.body).toEqual({
      messages: [
        { role: "user", text: "earlier" },
        { role: "assistant", text: "zero" },
        { role: "user", text: "first" },
      ],
      scope: { project: "alpha", workspace: "default" },
    });
    turn.push("answer", { citations: [], text: "new answer" });
    turn.push("done");
    await settle();
    expect(messages("user")).toHaveLength(2);
    expect(messages("assistant")).toHaveLength(2);
    expect(panel()!.textContent).toContain("new answer");
    expect(panel()!.textContent).not.toContain("old answer");
    expect(composer().value).toBe("kept");
  });

  it("redo is absent once an action ran, is running, or may have run; not when it was only offered or refused", async () => {
    await start(A);
    await open();
    const turn = await ask("write");
    turn.push("proposal", writeInAlpha);
    turn.push("done");
    await settle();
    expect(action("Redo answer"), "pending").not.toBeNull();
    let release!: () => void;
    net.gate = new Promise((resolve) => (release = resolve));
    net.writeStatus = 409;
    button("Confirm", card())!.click();
    await settle();
    expect(action("Redo answer"), "running").toBeNull();
    release();
    await settle();
    expect(card().dataset.status).toBe("failed");
    expect(action("Redo answer"), "refused: nothing changed").not.toBeNull();

    for (const [status, state] of [[500, "failed"], [200, "done"]] as const) {
      const next = await ask("again");
      next.push("proposal", { ...writeInAlpha, id: `write-${status}` });
      next.push("done");
      await settle();
      net.writeStatus = status;
      const latest = panel()!.querySelector<HTMLElement>(`[data-proposal-id="write-${status}"]`)!;
      button("Confirm", latest)!.click();
      await settle();
      const now = panel()!.querySelector<HTMLElement>(`[data-proposal-id="write-${status}"]`)!;
      expect(now.dataset.status).toBe(state);
      expect(action("Redo answer"), `${status}`).toBeNull();
    }
  });

  it("a card confirmed in the same tick as redo keeps its answer and asks nothing", async () => {
    await start(A);
    await open();
    const turn = await ask("write");
    turn.push("proposal", writeInAlpha);
    turn.push("done");
    await settle();
    let release!: () => void;
    net.authGate = new Promise((resolve) => (release = resolve));
    const confirm = button("Confirm", card())!;
    action("Redo answer")!.click();
    confirm.click();
    await settle();
    expect(card().dataset.status, "its own check is still running").toBe("running");
    release();
    await settle(30);
    expect(net.turns).toHaveLength(1);
    expect(card().dataset.status).toBe("done");
    expect(composer().disabled).toBe(false);
  });

  it.each(["page", "operation"] as const)(
    "%s: a card whose session check is still running counts as running",
    async (kind) => {
      await start(A);
      await open();
      const turn = await ask("write");
      turn.push(
        "proposal",
        kind === "page"
          ? writeInAlpha
          : { action: "operation", body: { message: "save" }, id: "op", operation: "commit", preview: false, summary: "save", target: {} },
      );
      turn.push("done");
      await settle();
      const redo = action("Redo answer")!;
      let release!: () => void;
      net.authGate = new Promise((resolve) => (release = resolve));
      button(kind === "page" ? "Confirm" : "Execute", card())!.click();
      // No mesmo tick, com o botão ainda na tela, e depois sem ele.
      redo.click();
      expect(useAssistantThread().redo()).toBe(false);
      await settle();
      expect(card().dataset.status).toBe("running");
      expect(action("Redo answer")).toBeNull();
      release();
      await settle(30);
      expect(card().dataset.status).toBe("done");
      expect(net.turns, "nothing was asked again").toHaveLength(1);
      expect(net.calls.filter((call) => /\/admin\/commit$|\/management\/v1\/pages\//.test(call.url))).toHaveLength(1);
      expect(action("Redo answer")).toBeNull();
    },
  );

  it("a card whose check failed never ran: redo comes back", async () => {
    await start(A);
    await open();
    const turn = await ask("write");
    turn.push("proposal", writeInAlpha);
    turn.push("done");
    await settle();
    net.route = (url) => (url.endsWith("/auth/me") ? json({}, 500) : undefined);
    button("Confirm", card())!.click();
    await settle();
    expect(card().dataset.status).toBe("pending");
    expect(action("Redo answer")).not.toBeNull();
  });

  it("a session check that fails keeps the old answer", async () => {
    await start(A);
    await open();
    await answered("old answer", "first");
    net.authGate = Promise.reject(new TypeError("offline"));
    net.authGate.catch(() => undefined);
    action("Redo answer")!.click();
    await settle();
    expect(panel()!.textContent).toContain("old answer");
    expect(panel()!.textContent).toContain("Could not confirm the session");
  });
});

describe("redo after an action that may have run", () => {
  const cards = {
    operation: { discard: "Close", execute: "Execute", proposal: commit, retry: "Try again" },
    page: { discard: "Close", execute: "Confirm", proposal: writeInAlpha, retry: "Try again" },
  };
  const writesAnswer = (answer: () => Response) => {
    net.route = (url) => (/\/admin\/commit$|\/management\/v1\/pages\//.test(url) ? answer() : undefined);
  };
  const offline = () => {
    throw new TypeError("offline");
  };

  describe.each(["page", "operation"] as const)("%s", (kind) => {
    const { discard, execute, proposal, retry } = cards[kind];
    async function run(answer: () => Response): Promise<void> {
      await start(A);
      await open();
      const turn = await ask("do it");
      turn.push("proposal", proposal);
      turn.push("done");
      await settle();
      writesAnswer(answer);
      button(execute, card())!.click();
      await settle(30);
      expect(card().dataset.status).toBe("failed");
    }

    it.each([
      ["a server error", () => json({}, 500)],
      ["a gateway timeout", () => json({}, 504)],
      ["a network error", offline],
    ])(
      "stays hidden when the card is discarded after %s",
      async (_name, answer) => {
        await run(answer);
        expect(action("Redo answer")).toBeNull();
        button(discard, card())!.click();
        await settle();
        expect(card().dataset.status).toBe("dismissed");
        expect(action("Redo answer")).toBeNull();
        expect(useAssistantThread().redo()).toBe(false);
        const next = await ask("and now?");
        expect(JSON.stringify(next.body.messages)).toContain("it may have been applied");
        expect(JSON.stringify(next.body.messages)).not.toContain("nothing changed");
      },
    );

    it("stays hidden when a new try answers 409", async () => {
      await run(() => json({}, 500));
      writesAnswer(() => json({ error: "conflict" }, 409));
      button(retry, card())!.click();
      await settle(30);
      expect(card().dataset.status).toBe("failed");
      expect(action("Redo answer")).toBeNull();
    });

    it("comes back when a refused card is discarded: nothing changed", async () => {
      await run(() => json({ error: "conflict" }, 409));
      button("Cancel", card())!.click();
      await settle();
      expect(action("Redo answer")).not.toBeNull();
    });
  });
});

describe("redo takes the old answer away, and brings it back if the new one has no text", () => {
  it("takes the old answer away at the click and thinks, as in the first time", async () => {
    await start(A);
    await open();
    await answered("the long answer");
    let release!: () => void;
    net.authGate = new Promise((resolve) => (release = resolve));
    press("Redo answer");
    await settle();
    const thinking = () => panel()!.querySelector('[data-testid="assistant-thinking"]');
    expect(messages("assistant"), "still checking the session").toHaveLength(0);
    expect(thinking()).not.toBeNull();
    expect(isDisabled(action("Edit question"))).toBe(true);
    release();
    await settle(30);
    expect(net.turns).toHaveLength(2);
    expect(conversation()).not.toContain("the long answer");
    expect(thinking()).not.toBeNull();
    expect(action("Redo answer")).toBeNull();
  });

  it("comes back when the session could not be checked", async () => {
    await start(A);
    await open();
    await answered("the long answer");
    net.route = (url) => (url.endsWith("/auth/me") ? json({ error: "down" }, 503) : undefined);
    press("Redo answer");
    await settle(30);
    expect(net.turns).toHaveLength(1);
    expect(conversation()).toContain("the long answer");
    expect(messages("assistant")[0]!.querySelector('[role="alert"]')).toBeNull();
  });

  const conversation = () => panel()!.querySelector('[role="log"]')!.textContent!;
  async function redo(): Promise<(typeof net.turns)[number]> {
    const before = net.turns.length;
    press("Redo answer");
    await settle();
    expect(net.turns).toHaveLength(before + 1);
    return net.turns.at(-1)!;
  }

  it("keeps the new one once it has text, even when it breaks after that", async () => {
    await start(A);
    await open();
    await answered("the long answer");
    const turn = await redo();
    turn.push("step", { summary: "looked", tool: "search" });
    turn.push("delta", { text: "\n" });
    await settle();
    expect(conversation()).not.toContain("the long answer");
    expect(conversation()).toContain("Memory search");
    turn.push("delta", { text: "new" });
    turn.push("error", { code: "provider", message: "broke" });
    turn.push("done");
    await settle();
    expect(conversation()).toContain("new");
    expect(conversation()).not.toContain("the long answer");
    expect(messages("assistant")).toHaveLength(1);
  });

  it.each([
    ["the request is refused", 503, "it broke"],
    ["the network fails", 0, "it broke"],
    ["the turn reports an error", 200, "The model could not finish"],
  ])("comes back with the error under it when %s", async (_name, status, shown) => {
    await start(A);
    await open();
    await answered("the long answer");
    if (status !== 200) {
      net.route = (url) => {
        if (!url.endsWith("/assistant/turn")) return undefined;
        if (status === 0) throw new TypeError("it broke");
        return json({ error: "it broke" }, status);
      };
      press("Redo answer");
    } else {
      const turn = await redo();
      turn.push("error", { code: "provider_error", message: "it broke" });
      turn.push("done");
    }
    await settle(30);
    expect(messages("assistant")).toHaveLength(1);
    const answer = messages("assistant")[0]!;
    expect(answer.textContent).toContain("the long answer");
    expect(answer.querySelector('[role="alert"]')!.textContent).toContain(shown);
    expect(announced(), "an old answer is not read again").not.toContain("the long answer");
    expect(action("Redo answer"), "can try again").not.toBeNull();
    net.route = undefined;
    const again = await redo();
    again.push("answer", { citations: [], text: "finally" });
    again.push("done");
    await settle();
    expect(messages("assistant")).toHaveLength(1);
    expect(conversation()).toContain("finally");
    expect(conversation()).not.toContain("it broke");
  });

  it.each([
    ["the model fails", 200, ""],
    ["the model fails halfway", 200, "half an answer"],
    ["the time runs out", 504, ""],
    ["the question is refused", 422, ""],
    ["there is no connection", 0, ""],
  ])("an answer that ends in error sits in the box of the answers when %s", async (_name, status, text) => {
    await start(A);
    await open();
    await answered("the long answer");
    const box = (answer: Element) => answer.querySelectorAll('[data-slot="bubble-content"]');
    const usual = box(messages("assistant")[0]!)[0]!.className;
    if (status === 200) {
      const turn = await ask("and now?");
      if (text) turn.push("delta", { text });
      turn.push("error", { code: "provider_error", message: "it broke" });
      turn.push("done");
    } else {
      net.route = (url) => {
        if (!url.endsWith("/assistant/turn")) return undefined;
        if (status === 0) throw new TypeError("it broke");
        return json({ error: "it broke" }, status);
      };
      draft("and now?");
      key(composer(), "Enter");
    }
    await settle(30);
    const answer = messages("assistant").at(-1)!;
    expect(box(answer)).toHaveLength(1);
    expect(box(answer)[0]!.className).toBe(usual);
    expect(box(answer)[0]!.textContent).toContain(text);
    expect(answer.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(box(answer)[0]!.querySelector('[role="alert"] svg')).not.toBeNull();
    expect(box(answer)[0]!.contains(action("Redo answer"))).toBe(false);
  });

  it("names the last failure, not the one before it, when redone twice", async () => {
    await start(A);
    await open();
    await answered("the long answer");
    const turn = await redo();
    turn.push("error", { code: "provider_error", message: "it broke" });
    turn.push("done");
    await settle(30);
    net.route = (url) => {
      if (url.endsWith("/assistant/turn")) throw new TypeError("the network is down");
      return undefined;
    };
    press("Redo answer");
    await settle(30);
    const alert = messages("assistant")[0]!.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain("the network is down");
    expect(alert.textContent).not.toContain("The model could not finish");
  });

  it.each([
    ["stopped", async () => press("Stop")],
    ["ended with nothing", async (turn: (typeof net.turns)[number]) => turn.push("done")],
  ])("comes back, without an error, when the new one is %s", async (_name, end) => {
    await start(A);
    await open();
    await answered("the long answer");
    await end(await redo());
    await settle();
    expect(messages("assistant")).toHaveLength(1);
    expect(conversation()).toContain("the long answer");
    expect(messages("assistant")[0]!.querySelector('[role="alert"]')).toBeNull();
    expect(composer().disabled).toBe(false);
    await answered("next", "another");
    expect(messages("assistant"), "the next question replaces nothing").toHaveLength(2);
  });

  it.each([
    ["stopped", () => press("Stop")],
    ["refused with an error", (turn: (typeof net.turns)[number]) => {
      turn.push("error", { code: "provider", message: "it broke" });
      turn.push("done");
    }],
  ])("comes back, and the card nobody saw yet is not lost, when the new one is %s", async (_name, end) => {
    await start(A);
    await open();
    await answered("the long answer");
    const turn = await redo();
    turn.push("proposal", writeInAlpha);
    await settle();
    expect(card()).toBeNull();
    end(turn);
    await settle();
    expect(messages("assistant")).toHaveLength(2);
    expect(conversation()).toContain("the long answer");
    expect(card().dataset.status).toBe("pending");
  });

  it("a new answer made only of a card replaces it", async () => {
    await start(A);
    await open();
    await answered("the long answer");
    const turn = await redo();
    turn.push("proposal", writeInAlpha);
    turn.push("done");
    await settle();
    expect(conversation()).not.toContain("the long answer");
    expect(card().dataset.status).toBe("pending");
  });

  it("a card of the new answer that was confirmed never disappears", async () => {
    await start(A);
    await open();
    await answered("the long answer");
    const turn = await redo();
    turn.push("proposal", writeInAlpha);
    turn.push("error", { code: "provider", message: "it broke" });
    turn.push("done");
    await settle();
    button("Confirm", card())!.click();
    await settle(30);
    expect(card().dataset.status).toBe("done");
    expect(conversation()).toContain("the long answer");
    expect(action("Redo answer")).toBeNull();
  });
});

describe("redo and a card the server refused", () => {
  it("keeps the card and tells the model about it", async () => {
    await start(A);
    await open();
    await answered("the long answer");
    press("Redo answer");
    await settle();
    net.turns.at(-1)!.push("proposal", writeInAlpha);
    await settle();
    press("Stop");
    await settle();
    net.writeStatus = 409;
    button("Confirm", card())!.click();
    await settle(30);
    expect(card().dataset.status).toBe("failed");
    expect(messages("assistant")).toHaveLength(2);
    const next = await ask("try again");
    expect(JSON.stringify(next.body.messages)).toContain("confirmed by the user, but it failed");
  });
});

describe("[C4] scroll", () => {
  it("the conversation has the app's scrollbar and the go-to-end button", async () => {
    await start(A);
    await open();
    const scroller = panel()!.querySelector('[role="log"]')!.parentElement!;
    expect(scroller.querySelector('[data-slot="scroll-area-scrollbar"][data-orientation="vertical"]')).not.toBeNull();
    expect(action("Scroll to end")).not.toBeNull();
  });
});

describe("[C5][C6] dictation", () => {
  it("records, shows the clock, transcribes and inserts at the cursor without sending", async () => {
    document.cookie = "ai_memory_csrf=voice-csrf; path=/";
    await start(A);
    await open();
    draft("before after");
    composer().setSelectionRange(6, 6);
    await record();
    expect(panel()!.querySelector('[data-testid="assistant-voice-clock"]')!.textContent).toBe("0:00 / 2:00");
    expect(announced()).toBe("Recording");
    expect(document.activeElement).toBe(action("Stop and transcribe"));
    expect(action("Send"), "the bar replaces the buttons").toBeNull();
    const upload = await stopRecording();
    expect(live(), "released on stop").toBe(0);
    expect(bar()!.dataset.state).toBe("transcribing");
    expect(announced()).toBe("Transcribing…");
    expect(await upload.body.text()).toBe("sound");
    expect(upload.headers["Content-Type"]).toBe("audio/webm");
    expect(upload.headers["X-CSRF-Token"]).toBe("voice-csrf");
    upload.answer({ text: " spoken words " });
    await settle();
    expect(composer().value).toBe("before spoken words after");
    expect(composer().selectionEnd).toBe("before spoken words".length);
    expect(document.activeElement).toBe(composer());
    expect(announced()).toContain("Review it before sending");
    expect(bar()).toBeNull();
    expect(net.turns).toHaveLength(0);
    key(composer(), "Enter");
    await settle();
    expect(net.turns).toHaveLength(1);
  });

  it("a selection is not replaced", async () => {
    await start(A);
    await open();
    draft("keep this");
    composer().setSelectionRange(0, 4);
    await record();
    (await stopRecording()).answer({ text: "new" });
    await settle();
    expect(composer().value).toBe("keep new this");
  });

  it("typing goes on while recording, and Enter does not send", async () => {
    await start(A);
    await open();
    await record();
    draft("typed meanwhile");
    key(composer(), "Enter");
    await settle();
    expect(net.turns).toHaveLength(0);
    (await stopRecording()).answer({ text: "spoken" });
    await settle();
    expect(composer().value).toBe("typed meanwhile spoken");
  });

  it("two clicks start one recording, and two stops send one", async () => {
    await start(A);
    await open();
    const start_ = action("Dictate")!;
    start_.click();
    start_.click();
    await settle();
    expect(mic.tracks).toHaveLength(1);
    const stop = action("Stop and transcribe")!;
    stop.click();
    stop.click();
    await settle();
    expect(net.uploads).toHaveLength(1);
  });

  it("the time limit and the size limit stop it by themselves", async () => {
    net.status.transcription!.max_seconds = 1;
    await start(A);
    await open();
    await record();
    await vi.waitFor(() => expect(net.uploads).toHaveLength(1), { timeout: 3000 });
    flush();
    expect(live()).toBe(0);
    expect(announced()).toContain("Limit reached");
    net.uploads[0]!.answer({ text: "one" });
    await settle();
    expect(composer().value).toBe("one");

    net.status.transcription!.max_seconds = 120;
    await record();
    FakeRecorder.all.at(-1)!.emit("x".repeat(400));
    await settle();
    expect(net.uploads, "stopped before the next piece passes 1000 bytes").toHaveLength(2);
    expect(net.uploads[1]!.body.size).toBeLessThanOrEqual(1_000);
  });

  it("there is no microphone when the service is absent, unavailable or broken", async () => {
    delete net.status.transcription;
    await start(A);
    await open();
    expect(action("Send")).not.toBeNull();
    expect(action("Dictate")).toBeNull();
  });

  it.each([
    { available: false, max_bytes: 1, max_seconds: 1 },
    { available: true, max_bytes: 0, max_seconds: 1 },
    { available: true } as never,
  ])("no microphone for %o", async (transcription) => {
    net.status.transcription = transcription;
    await start(A);
    await open();
    expect(action("Dictate")).toBeNull();
  });

  it("the microphone is disabled while an answer runs", async () => {
    await start(A);
    await open();
    await ask("hi");
    expect(isDisabled(action("Dictate"))).toBe(true);
    action("Dictate")!.click();
    await settle();
    expect(mic.tracks).toHaveLength(0);
  });
});

describe("ready-made questions around a dictation", () => {
  const questions = () =>
    [...panel()!.querySelectorAll<HTMLButtonElement>('[role="log"] button')].filter((item) => item.textContent?.endsWith("?"));
  const usable = () => questions().map((item) => !item.disabled && item.getAttribute("aria-disabled") !== "true" && !item.hasAttribute("data-disabled"));

  const all = (value: boolean) => [value, value, value, value];

  it("they are off while it runs, and back once its text waits for review", async () => {
    await start(A);
    await open();
    expect(usable()).toEqual(all(true));
    await record();
    expect(usable()).toEqual(all(false));
    const upload = await stopRecording();
    expect(usable()).toEqual(all(false));
    upload.answer({ text: "spoken" });
    await settle();
    expect(composer().value).toBe("spoken");
    expect(usable()).toEqual(all(true));
    questions()[1]!.click();
    await settle();
    expect(net.turns).toHaveLength(1);
    expect(composer().value, "the dictated text still waits").toBe("spoken");
  });

  it.each([
    ["cancelled", async () => press("Cancel dictation")],
    ["refused by the service", async () => (await stopRecording()).answer({}, 503)],
    ["no longer offered", async () => {
      net.status.transcription!.available = false;
      await refetchStatus();
    }],
    ["finished with the panel closed", async () => {
      const upload = await stopRecording();
      toggle()!.click();
      await settle();
      upload.answer({ text: "spoken" });
      await settle();
      toggle()!.click();
    }],
  ])("they are back after a dictation %s", async (_name, end) => {
    await start(A);
    await open();
    await record();
    await end();
    await settle();
    expect(usable()).toEqual(all(true));
  });
});

describe("the microphone always has someone to turn it off", () => {
  async function prompt(): Promise<() => void> {
    let allow!: () => void;
    mic.gate = new Promise((resolve) => (allow = resolve));
    await start(A);
    await open();
    press("Dictate");
    await settle();
    expect(bar()!.dataset.state).toBe("requesting");
    return allow;
  }

  it("transcription turned off while the permission prompt is open", async () => {
    const allow = await prompt();
    net.status.transcription!.available = false;
    await refetchStatus();
    allow();
    await settle();
    expect(mic.tracks).toHaveLength(1);
    expect(live()).toBe(0);
    expect(voiceError()).toContain("not available on this server");
    expect(voiceError()).not.toContain("busy");
  });

  it("a session that expired while the prompt is open goes to the login", async () => {
    const allow = await prompt();
    statusAnswers(401);
    await refetchStatus();
    allow();
    await settle(30);
    expect(mic.tracks).toHaveLength(1);
    expect(live()).toBe(0);
    expect(router.latestLocation.pathname).toBe("/login");
  });

  it("a status that only failed keeps the recording, with its controls", async () => {
    const allow = await prompt();
    statusAnswers(500);
    await refetchStatus();
    allow();
    await settle();
    expect(live()).toBe(1);
    expect(action("Cancel dictation")).not.toBeNull();
    press("Cancel dictation");
    await settle();
    expect(live()).toBe(0);
  });

  it("the panel that disappears (404) during a recording turns it off", async () => {
    await start(A);
    await open();
    await record();
    statusAnswers(404);
    await refetchStatus();
    expect(panel()).toBeNull();
    expect(live()).toBe(0);
    expect(net.uploads).toHaveLength(0);
  });

  it("transcription turned off during a recording says so, and is not called busy", async () => {
    await start(A);
    await open();
    draft("typed");
    await record();
    net.status.transcription!.available = false;
    await refetchStatus();
    expect(live()).toBe(0);
    expect(bar()).toBeNull();
    expect(voiceError()).toContain("not available on this server");
    expect(composer().value).toBe("typed");
    expect(action("Dictate")).toBeNull();
  });

  it("a session that expires during a recording follows the session path", async () => {
    await start(A);
    await open();
    await record();
    statusAnswers(401);
    await refetchStatus();
    expect(live()).toBe(0);
    expect(net.uploads).toHaveLength(0);
    expect(router.latestLocation.pathname).toBe("/login");
  });

  it.each(["permission", "stop"] as const)("limits that are gone at the %s, before any notice", async (moment) => {
    // `limits` sem reatividade: só a leitura feita na hora percebe a mudança.
    let limits: DictationLimits | null = { max_bytes: 1_000, max_seconds: 120 };
    let allow!: () => void;
    mic.gate = new Promise((resolve) => (allow = resolve));
    await start(A);
    const { dictation, dispose } = createRoot((end) => ({
      dictation: createDictation({ limits: () => limits, onEvent: () => undefined, onText: () => undefined }),
      dispose: end,
    }));
    try {
      dictation.start();
      await settle();
      if (moment === "permission") limits = null;
      allow();
      await settle();
      if (moment === "stop") {
        expect(dictation.state()).toBe("recording");
        limits = null;
        dictation.stop();
        await settle();
      }
      expect(mic.tracks).toHaveLength(1);
      expect(live()).toBe(0);
      expect(dictation.state()).toBe("idle");
      expect(dictation.error()).toBe("unavailable");
      expect(net.uploads).toHaveLength(0);
    } finally {
      dispose();
    }
  });
});

describe("dictation and typing at the same time", () => {
  it("no change of state takes the focus out of the text field", async () => {
    let allow!: () => void;
    mic.gate = new Promise((resolve) => (allow = resolve));
    await start(A);
    await open();
    press("Dictate");
    await settle();
    expect(document.activeElement, "the button is gone").toBe(action("Cancel dictation"));
    composer().focus();
    allow();
    await settle();
    expect(bar()!.dataset.state).toBe("recording");
    expect(document.activeElement).toBe(composer());
    FakeRecorder.all.at(-1)!.emit("x".repeat(400));
    await settle();
    expect(bar()!.dataset.state, "the limit stopped it").toBe("transcribing");
    expect(document.activeElement).toBe(composer());
    net.uploads[0]!.answer({ text: "spoken" });
    await settle();
    expect(document.activeElement).toBe(composer());
    expect(composer().value).toBe("spoken");
  });

  it("nor out of a field of a card", async () => {
    await start(A);
    await open();
    const turn = await ask("delete it");
    turn.push("proposal", { action: "delete_page", body: {}, id: "del", path: "notes/old.md", project: "alpha", summary: "", workspace: "default" });
    turn.push("done");
    await settle();
    await record();
    const confirm = card().querySelector("input")!;
    confirm.focus();
    FakeRecorder.all.at(-1)!.emit("x".repeat(400));
    await settle();
    expect(document.activeElement).toBe(confirm);
    net.uploads[0]!.answer({ text: "spoken" });
    await settle();
    expect(document.activeElement).toBe(confirm);
  });

  it("the focus of the bar follows the recording: stop, cancel, then the field", async () => {
    await start(A);
    await open();
    await record();
    expect(document.activeElement).toBe(action("Stop and transcribe"));
    const upload = await stopRecording();
    expect(document.activeElement).toBe(action("Cancel dictation"));
    upload.answer({ text: "spoken" });
    await settle();
    expect(document.activeElement).toBe(composer());
  });

  it("a click that leaves the focus on the panel (Safari) still ends in the field", async () => {
    await start(A);
    await open();
    panel()!.focus();
    await record();
    panel()!.focus();
    const upload = await stopRecording();
    expect(document.activeElement).toBe(action("Cancel dictation"));
    panel()!.focus();
    upload.answer({ text: "spoken" });
    await settle();
    expect(document.activeElement).toBe(composer());
  });

  it("stays on the page when the person clicked its plain text", async () => {
    await start(A);
    await open();
    await record();
    host.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    (document.activeElement as HTMLElement).blur();
    FakeRecorder.all.at(-1)!.emit("x".repeat(400));
    await settle();
    expect(bar()!.dataset.state).toBe("transcribing");
    expect(document.activeElement).toBe(document.body);
  });

  it("a key still held from a button acts on nothing", async () => {
    await start(A);
    await open();
    await record();
    const held = (target: Element, name: string) => {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: name, repeat: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(held(action("Cancel dictation")!, "Enter")).toBe(true);
    expect(key(action("Cancel dictation")!, "Enter").defaultPrevented, "a new press works").toBe(false);
    (await stopRecording()).answer({ text: "spoken" });
    await settle();
    held(composer(), "Enter");
    await settle();
    expect(net.turns).toHaveLength(0);
    expect(composer().value).toBe("spoken");
  });
});

describe("a double click on the dictation controls", () => {
  const now = vi.spyOn(performance, "now");
  let clock = 0;
  beforeEach(() => {
    clock = 10_000;
    now.mockImplementation(() => clock);
  });
  afterEach(() => void now.mockReset());

  it("starts one recording; Cancel works right after it", async () => {
    await start(A);
    await open();
    pointerClick(action("Dictate")!);
    await settle();
    clock += 200;
    pointerClick(action("Cancel dictation")!);
    await settle();
    expect(bar()?.dataset.state).toBe("recording");
    expect(live()).toBe(1);
    clock += 400;
    pointerClick(action("Cancel dictation")!);
    await settle();
    expect(bar()).toBeNull();
    clock += 200;
    pointerClick(action("Dictate")!);
    await settle();
    expect(mic.tracks, "the second click of Cancel does not record again").toHaveLength(1);
  });

  it("on Stop never sends a text that arrived at once", async () => {
    await start(A);
    await open();
    await record();
    clock += 5_000;
    pointerClick(action("Stop and transcribe")!);
    await settle();
    net.uploads[0]!.answer({ text: "spoken" });
    await settle();
    clock += 200;
    pointerClick(action("Send")!);
    await settle();
    expect(net.turns).toHaveLength(0);
    expect(composer().value).toBe("spoken");
    clock += 400;
    pointerClick(action("Send")!);
    await settle();
    expect(net.turns).toHaveLength(1);
  });
});

describe("the field without field-sizing", () => {
  it("is measured again when the panel opens and when its width changes", async () => {
    vi.stubGlobal("CSS", { supports: () => false });
    const resized = new Map<Element, () => void>();
    vi.stubGlobal("ResizeObserver", class {
      notify: () => void;
      constructor(notify: () => void) {
        this.notify = notify;
      }
      observe(element: Element) {
        resized.set(element, this.notify);
      }
      unobserve() {}
      disconnect() {
        for (const [element, notify] of resized) if (notify === this.notify) resized.delete(element);
      }
    });
    await start(A);
    await open();
    const size = { content: 40, width: 300 };
    Object.defineProperty(composer(), "clientWidth", { configurable: true, get: () => size.width });
    Object.defineProperty(composer(), "scrollHeight", { configurable: true, get: () => size.content });
    const layout = (next: Partial<typeof size>) => {
      Object.assign(size, next);
      resized.get(composer())!();
    };
    layout({});
    draft("typed");
    await settle(2);
    expect(composer().style.height).toBe("40px");
    layout({ content: 0, width: 0 });
    draft("a long text that arrived while the panel was closed");
    await settle(2);
    expect(composer().style.height).toBe("0px");
    layout({ content: 134, width: 300 });
    expect(composer().style.height, "opened").toBe("134px");
    layout({ content: 90, width: 500 });
    expect(composer().style.height, "wider").toBe("90px");
    composer().style.height = "7px";
    layout({ content: 55 });
    expect(composer().style.height, "its own height is not a change").toBe("7px");
    const watched = composer();
    await signOut();
    await settle();
    expect(resized.has(watched), "a field that is gone is not watched").toBe(false);
  });
});

describe("[C5] Escape", () => {
  it.each([1440, 390])("cancels only the recording at %i px", async (width) => {
    installViewport(width);
    await start(A);
    await open();
    draft("typed");
    await record();
    key(document.activeElement!, "Escape");
    await settle();
    expect(bar()).toBeNull();
    expect(live()).toBe(0);
    expect(shown()).toBe(true);
    expect(announced()).toBe("Dictation cancelled");
    expect(composer().value).toBe("typed");
    expect(net.uploads).toHaveLength(0);
    key(composer(), "Escape");
    await settle();
    expect(shown()).toBe(width === 1440);
  });
});

describe("[C7] recording lifecycle", () => {
  it.each([
    ["cancel", () => action("Cancel dictation")!.click()],
    ["closing the panel", () => toggle()!.click()],
    ["clear", () => action("Clear conversation")!.click()],
    ["leaving the page", () => window.dispatchEvent(new Event("pagehide"))],
    ["logout", () => void signOut()],
    ["another user", () => applyServerIdentity(bob)],
    ["a recorder error", () => FakeRecorder.all.at(-1)!.onerror!()],
  ])("%s releases the microphone and sends nothing", async (_name, act) => {
    await start(A);
    await open();
    await record();
    act();
    await settle();
    expect(live()).toBe(0);
    expect(net.uploads).toHaveLength(0);
  });

  it("navigation keeps the recording", async () => {
    await start(A);
    await open();
    await record();
    await go(B);
    expect(bar()!.dataset.state).toBe("recording");
    expect(live()).toBe(1);
    (await stopRecording()).answer({ text: "spoken" });
    await settle();
    expect(composer().value).toBe("spoken");
  });

  it("the panel closed during transcription keeps the text for later", async () => {
    await start(A);
    await open();
    await record();
    const upload = await stopRecording();
    toggle()!.click();
    await settle();
    upload.answer({ text: "spoken" });
    await settle();
    await open();
    expect(composer().value).toBe("spoken");
  });

  it.each([
    ["cancel", () => action("Cancel dictation")!.click()],
    ["clear", () => action("Clear conversation")!.click()],
  ])("a late transcription after %s is discarded", async (_name, act) => {
    await start(A);
    await open();
    draft("typed");
    await record();
    const upload = await stopRecording();
    act();
    await settle();
    expect(upload.signal.aborted).toBe(true);
    upload.answer({ text: "late" });
    await settle();
    expect(composer().value).toBe("typed");
    expect(bar()).toBeNull();
  });

  it("an answer that beats the abort is still discarded", async () => {
    net.lateUploads = true;
    await start(A);
    await open();
    draft("typed");
    await record();
    const upload = await stopRecording();
    action("Cancel dictation")!.click();
    upload.answer({ text: "late" });
    await settle();
    expect(composer().value).toBe("typed");
    expect(announced()).toBe("Dictation cancelled");
  });

  it("a late transcription after logout does not reach the next person", async () => {
    await start(A);
    await open();
    await record();
    const upload = await stopRecording();
    await signOut();
    await router.navigate({ to: "/login" });
    applyServerIdentity(bob);
    net.me = bob;
    flush();
    upload.answer({ text: "secret" });
    await go(A);
    await open();
    expect(composer().value).toBe("");
    expect(host.textContent).not.toContain("secret");
  });

  it("a recording never leaves under another person's session", async () => {
    await start(A);
    await open();
    await record();
    net.me = bob; // login em outra aba: o cookie já é de Bob
    action("Stop and transcribe")!.click();
    await settle();
    expect(net.uploads).toHaveLength(0);
    expect(panel()).toBeNull();
  });

  it.each([
    ["is lost", 401],
    ["cannot be checked", 500],
  ])("nothing is uploaded when the session %s", async (_name, status) => {
    await start(A);
    await open();
    draft("typed");
    await record();
    net.route = (url) => (url.endsWith("/auth/me") ? json({}, status) : undefined);
    action("Stop and transcribe")!.click();
    await settle(30);
    expect(net.uploads).toHaveLength(0);
    expect(live()).toBe(0);
    if (status === 401) {
      expect(router.latestLocation.pathname).toBe("/login");
      expect(host.querySelector("#assistant-panel")).toBeNull();
    } else {
      // O erro é do ditado; o aviso de pergunta não enviada não cabe aqui.
      expect(voiceError()).toContain("Could not transcribe");
      expect(panel()!.textContent).not.toContain("nothing was sent");
      expect(composer().value).toBe("typed");
      expect(bar()).toBeNull();
    }
  });

  it("clearing the conversation takes the dictation error with it", async () => {
    await start(A);
    await open();
    await answered("done");
    await record();
    net.route = (url) => (url.endsWith("/auth/me") ? json({}, 500) : undefined);
    action("Stop and transcribe")!.click();
    await settle(30);
    expect(voiceError()).toContain("Could not transcribe");
    action("Clear conversation")!.click();
    await settle();
    expect(voiceError()).toBeUndefined();
  });

  it("a session lost during the upload discards the recording", async () => {
    await start(A);
    await open();
    await record();
    const upload = await stopRecording();
    net.route = (url) => (url.endsWith("/auth/me") ? json({}, 401) : undefined);
    upload.answer({ error: "unauthorized" }, 401);
    await settle(30);
    expect(router.latestLocation.pathname).toBe("/login");
    expect(host.querySelector("#assistant-panel")).toBeNull();
  });

  it("permission granted after cancelling turns the microphone off at once", async () => {
    let allow!: () => void;
    mic.gate = new Promise((resolve) => (allow = resolve));
    await start(A);
    await open();
    action("Dictate")!.click();
    await settle();
    expect(bar()!.dataset.state).toBe("requesting");
    action("Cancel dictation")!.click();
    allow();
    await settle();
    expect(mic.tracks).toHaveLength(1);
    expect(live()).toBe(0);
    expect(bar()).toBeNull();
  });

  it.each([
    ["NotAllowedError", "Microphone access was denied"],
    ["NotFoundError", "No microphone was found"],
    ["NotReadableError", "No microphone was found"],
    ["AbortError", "Could not transcribe"],
  ])("%s has its own message", async (name, text) => {
    mic.error = name;
    await start(A);
    await open();
    draft("typed");
    action("Dictate")!.click();
    await settle();
    expect(voiceError()).toContain(text);
    expect(composer().value).toBe("typed");
    expect(action("Dictate"), "can try again").not.toBeNull();
  });

  it("an unsupported browser and an empty recording have their own messages", async () => {
    vi.stubGlobal("MediaRecorder", undefined);
    await start(A);
    await open();
    action("Dictate")!.click();
    await settle();
    expect(voiceError()).toContain("does not work in this browser");
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    FakeRecorder.data = "";
    await record();
    expect(voiceError(), "a new try clears the message").toBeUndefined();
    action("Stop and transcribe")!.click();
    await settle();
    expect(voiceError()).toContain("Nothing was heard");
    expect(net.uploads).toHaveLength(0);
  });

  it.each([
    [400, "Nothing was heard"],
    [413, "too long"],
    [415, "does not work in this browser"],
    [502, "Could not transcribe"],
    [503, "busy"],
    [504, "took too long"],
  ])("service answer %i has a clear message and loses no text", async (status, text) => {
    await start(A);
    await open();
    draft("typed");
    await record();
    (await stopRecording()).answer({ error: "internal detail" }, status);
    await settle();
    expect(voiceError()).toContain(text);
    expect(voiceError()).not.toContain("internal detail");
    expect(composer().value).toBe("typed");
    expect(bar()).toBeNull();
  });

  it.each([[{ text: "" }, "Nothing was heard"], [{ text: "  " }, "Nothing was heard"], [{ words: "x" }, "Could not transcribe"]])(
    "an answer without text is not inserted: %o",
    async (body, text) => {
      await start(A);
      await open();
      draft("typed");
      await record();
      (await stopRecording()).answer(body);
      await settle();
      expect(voiceError()).toContain(text);
      expect(composer().value).toBe("typed");
    },
  );

  it("the result does not take the focus from the page", async () => {
    await start(A);
    await open();
    await record();
    const upload = await stopRecording();
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    upload.answer({ text: "spoken" });
    await settle();
    expect(composer().value).toBe("spoken");
    expect(document.activeElement).toBe(field);
  });

  it("a slow transcription says so and can still be cancelled", async () => {
    await start(A);
    await open();
    await record();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      action("Stop and transcribe")!.click();
      await vi.advanceTimersByTimeAsync(10);
      flush();
      expect(net.uploads).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(15_000);
      flush();
      expect(bar()!.textContent).toContain("Still transcribing");
      await vi.advanceTimersByTimeAsync(60_000);
      flush();
      expect(voiceError()).toContain("took too long");
      expect(bar()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("[C8] helpers", () => {
  it("clock and level", () => {
    expect(voiceClock(7, 120)).toBe("0:07 / 2:00");
    expect(voiceClock(65, 90)).toBe("1:05 / 1:30");
    expect(voiceLevel(new Uint8Array(8).fill(128))).toBe(0);
    expect(voiceLevel(new Uint8Array([0, 255, 0, 255]))).toBe(1);
  });

  it("the labels follow the language", async () => {
    await start(A);
    await open();
    switchLocale("pt-BR");
    await settle(2);
    expect(action("Ditar")).not.toBeNull();
    expect(action("Enviar")).not.toBeNull();
    applyServerIdentity(root);
  });
});

describe("editing a question in place", () => {
  const bubbles = () =>
    [...panel()!.querySelectorAll('[data-role] [data-slot="bubble-content"]')].map((one) => one.textContent!.trim());
  const field = (at = 0) => messages("user")[at]!.querySelector("textarea");
  const bottom = () => [...panel()!.querySelectorAll("textarea")].at(-1)!;
  const picker = (at = 0) => messages("user")[at]!.querySelector<HTMLElement>('[role="group"][aria-label="Question versions"]');
  const position = (at = 0) => picker(at)?.querySelector(".sr-only")!.textContent;
  const thinking = () => panel()!.querySelector('[data-testid="assistant-thinking"]');
  const edit = async (at = 0) => {
    const trigger = action("Edit question", messages("user")[at])!;
    trigger.focus();
    trigger.click();
    await settle(3);
  };
  const type = (text: string, at = 0) => {
    field(at)!.value = text;
    field(at)!.dispatchEvent(new Event("input", { bubbles: true }));
    flush();
  };
  const finish = async (text: string) => {
    net.turns.at(-1)!.push("answer", { citations: [], text });
    net.turns.at(-1)!.push("done");
    await settle();
  };
  const twoPairs = async () => {
    await start(A);
    await open();
    await answered("one", "first");
    await answered("two", "second");
  };

  it("follows the next answer again after a version switch let go of the end", async () => {
    const following = () => panel()!.querySelector('[role="log"]')!.parentElement!.hasAttribute("data-sticking");
    await twoPairs();
    await edit(1);
    type("second, better", 1);
    key(field(1)!, "Enter");
    await settle();
    await finish("two, better");
    expect(following()).toBe(true);
    action("Previous version", picker(1)!)!.click();
    await settle(3);
    expect(following()).toBe(false);
    await ask("third");
    expect(following()).toBe(true);
    await finish("three");
    expect(following()).toBe(true);
  });

  it("without field-sizing, the edit field is measured by text and width, and let go", async () => {
    vi.stubGlobal("CSS", { supports: () => false });
    const resized = new Map<Element, () => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        notify: () => void;
        constructor(notify: () => void) {
          this.notify = notify;
        }
        observe(element: Element) {
          resized.set(element, this.notify);
        }
        unobserve() {}
        disconnect() {
          for (const [element, notify] of resized) if (notify === this.notify) resized.delete(element);
        }
      },
    );
    await twoPairs();
    await edit(0);
    const editor = field()!;
    const size = { content: 40, width: 300 };
    Object.defineProperty(editor, "clientWidth", { configurable: true, get: () => size.width });
    Object.defineProperty(editor, "scrollHeight", { configurable: true, get: () => size.content });
    type("typed");
    await settle(2);
    expect(editor.style.height).toBe("40px");
    size.content = 90;
    size.width = 200;
    resized.get(editor)!();
    expect(editor.style.height).toBe("90px");
    key(editor, "Escape");
    await settle(3);
    expect(resized.has(editor)).toBe(false);
  });

  it("swaps the bubble for a field with the text, focus and cursor at the end; the bottom field is untouched", async () => {
    await twoPairs();
    draft("half a thought");
    await edit(0);
    expect(field()!.value).toBe("first");
    expect(document.activeElement).toBe(field());
    expect([field()!.selectionStart, field()!.selectionEnd]).toEqual([5, 5]);
    expect(messages("user")[0]!.querySelector('[data-slot="bubble"]')).toBeNull();
    expect(button("Cancel", messages("user")[0])).toBeDefined();
    expect(button("Send", messages("user")[0])).toBeDefined();
    expect(bubbles(), "the rest stays").toEqual(["one", "second", "two"]);
    expect(bottom().value).toBe("half a thought");
    type("first, better");
    key(field()!, "Enter");
    await settle();
    expect(net.turns).toHaveLength(3);
    expect(bottom().value).toBe("half a thought");
  });

  it.each(["Escape", "Cancel"])("%s cancels, sends nothing and gives focus back to the edit button", async (how) => {
    await twoPairs();
    await edit(0);
    type("changed");
    if (how === "Escape") key(field()!, "Escape");
    else button("Cancel", messages("user")[0])!.click();
    await settle(3);
    expect(field()).toBeNull();
    expect(bubbles()).toEqual(["first", "one", "second", "two"]);
    expect(document.activeElement).toBe(action("Edit question", messages("user")[0]));
    expect(net.turns).toHaveLength(2);
    await edit(0);
    expect(field()!.value, "the cancelled text is gone").toBe("first");
  });

  // O jsdom aceita foco em elemento invisível, e o e2e roda sem animações: nenhum
  // dos dois vê o navegador recusar o foco no meio de uma transição.
  it("with versions, the icons keep their place while editing and turn visible at once after it", async () => {
    await twoPairs();
    await edit(0);
    type("first, better");
    key(field()!, "Enter");
    await settle();
    await finish("one, better");
    const icons = () => messages("user")[0]!.querySelector('[data-testid="assistant-message-actions"]')!;
    await edit(0);
    expect(icons().classList).toContain("invisible");
    key(field()!, "Escape");
    await settle(3);
    expect(icons().classList).not.toContain("invisible");
    expect(document.activeElement).toBe(action("Edit question", messages("user")[0]));
    for (const button of icons().querySelectorAll("button")) {
      expect(button.classList).toContain("transition-colors");
      expect(button.classList).not.toContain("transition-all");
    }
  });

  it("Escape in the field does not close the sheet", async () => {
    installViewport(390);
    await start(A);
    await open();
    await answered("one", "first");
    await edit();
    key(field()!, "Escape");
    await settle(3);
    expect(shown()).toBe(true);
    expect(field()).toBeNull();
    key(document.activeElement!, "Escape");
    await settle(3);
    expect(shown(), "control: the next one does").toBe(false);
  });

  it("Enter sends, but not with Shift, held down, composing or empty", async () => {
    await twoPairs();
    await edit(1);
    const press = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter", ...init });
      field(1)!.dispatchEvent(event);
      return event;
    };
    expect(press({ shiftKey: true }).defaultPrevented, "a new line").toBe(false);
    press({ isComposing: true });
    press({ repeat: true });
    type("  \n ", 1);
    press({});
    expect(isDisabled(button("Send", messages("user")[1])!)).toBe(true);
    button("Send", messages("user")[1])!.click();
    await settle();
    expect(net.turns).toHaveLength(2);
    expect(field(1)).not.toBeNull();
    type("second, better", 1);
    press({});
    await settle();
    expect(net.turns).toHaveLength(3);
  });

  it("the second click of a double click on edit does not send", async () => {
    await twoPairs();
    await edit(1);
    pointerClick(button("Send", messages("user")[1])!);
    await settle();
    expect(net.turns).toHaveLength(2);
    button("Send", messages("user")[1])!.click();
    await settle();
    expect(net.turns, "control: a keyboard click does").toHaveLength(3);
  });

  it("sending takes everything below away at once and thinks, asking in the question's own project", async () => {
    await twoPairs();
    await go(B);
    await answered("three", "third");
    let release!: () => void;
    net.authGate = new Promise((resolve) => (release = resolve));
    await edit(0);
    type("first, better");
    key(field()!, "Enter");
    await settle(3);
    expect(bubbles(), "still checking the session").toEqual(["first, better"]);
    expect(thinking()).not.toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(panel()!.contains(document.activeElement)).toBe(true);
    release();
    await settle(30);
    expect(net.turns.at(-1)!.body).toEqual({
      messages: [{ role: "user", text: "first, better" }],
      scope: { project: "alpha", workspace: "default" },
    });
    await finish("one, better");
    expect(bubbles()).toEqual(["first, better", "one, better"]);
    expect(document.activeElement, "as after any answer").toBe(composer());
  });

  it("the picker says the position, moves the question and all below it, and keeps the focus", async () => {
    await twoPairs();
    expect(picker()).toBeNull();
    await edit(0);
    type("first, better");
    key(field()!, "Enter");
    await settle();
    await finish("one, better");
    expect(position()).toBe("Version 2 of 2");
    expect(picker()!.textContent).toContain("2/2");
    action("Previous version", picker()!)!.focus();
    action("Previous version", picker()!)!.click();
    await settle(3);
    expect(bubbles()).toEqual(["first", "one", "second", "two"]);
    expect(position()).toBe("Version 1 of 2");
    expect(announced()).toBe("Version 1 of 2");
    expect(document.activeElement).toBe(action("Previous version", picker()!));
    action("Next version", picker()!)!.click();
    await settle(3);
    expect(bubbles()).toEqual(["first, better", "one, better"]);
    expect(document.activeElement).toBe(action("Next version", picker()!));
    action("Next version", picker()!)!.click();
    await settle(3);
    expect(position(), "around, as in AI Elements").toBe("Version 1 of 2");
  });

  it("the picker is always visible; the actions of an older question only with pointer or focus", async () => {
    await twoPairs();
    await edit(0);
    key(field()!, "Enter");
    await settle();
    await finish("again");
    await answered("two", "second");
    const hidden = (element: Element) => element.closest('[class*="opacity-0"]') !== null;
    expect(hidden(picker(0)!)).toBe(false);
    expect(hidden(action("Edit question", messages("user")[0])!)).toBe(true);
    expect(hidden(action("Edit question", messages("user")[1])!)).toBe(false);
    await edit(0);
    expect(picker(0), "while editing too").not.toBeNull();
  });

  it("a failed answer keeps the new version with its error, and the old one in the picker", async () => {
    await twoPairs();
    await edit(1);
    type("second, better", 1);
    key(field(1)!, "Enter");
    await settle();
    net.turns.at(-1)!.push("error", { code: "x", message: "it broke" });
    net.turns.at(-1)!.push("done");
    await settle();
    expect(bubbles()).toEqual(["first", "one", "second, better", expect.stringContaining("it broke")]);
    expect(messages("assistant").at(-1)!.querySelector('[role="alert"]')!.textContent).toContain("it broke");
    action("Previous version", picker(1)!)!.click();
    await settle(3);
    expect(bubbles()).toEqual(["first", "one", "second", "two"]);
  });

  it("a session check that fails changes nothing: the old version is back, with the notice and the typed text", async () => {
    await twoPairs();
    net.route = (url) => (url.endsWith("/auth/me") ? json({ error: "down" }, 503) : undefined);
    await edit(0);
    type("first, better");
    key(field()!, "Enter");
    await settle(30);
    expect(net.turns).toHaveLength(2);
    expect(panel()!.textContent).toContain("Could not confirm the session");
    expect(bubbles()).toEqual(["one", "second", "two"]);
    expect(field()!.value).toBe("first, better");
    expect(picker()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    key(field()!, "Escape");
    await settle(3);
    expect(bubbles()).toEqual(["first", "one", "second", "two"]);
    net.route = undefined;
    await edit(0);
    key(field()!, "Enter");
    await settle();
    await finish("again");
    action("Previous version", picker()!)!.click();
    await settle(3);
    expect(field(), "a sent edit is over in the old version").toBeNull();
  });

  it("while an answer runs or during dictation, edit, send and the picker stay in place, off", async () => {
    await twoPairs();
    await edit(0);
    key(field()!, "Enter");
    await settle();
    await finish("again");
    await answered("two", "second");
    await edit(1);
    const off = () => [
      action("Edit question", messages("user")[0]),
      action("Previous version", picker(0)!),
      action("Next version", picker(0)!),
      button("Send", messages("user")[1])!,
    ].map(isDisabled);
    expect(off()).toEqual([false, false, false, false]);
    press("Dictate");
    await settle();
    expect(off(), "dictation").toEqual([true, true, true, true]);
    key(field(1)!, "Enter");
    action("Cancel dictation")!.click();
    await settle();
    expect(off()).toEqual([false, false, false, false]);
    useAssistantThread().send("third", null);
    await settle();
    const turns = net.turns.length;
    expect(off(), "an answer").toEqual([true, true, true, true]);
    key(field(1)!, "Enter");
    action("Previous version", picker(0)!)!.click();
    await settle();
    expect(net.turns).toHaveLength(turns);
    expect(position(0)).toBe("Version 2 of 2");
    expect(field(1)!.value).toBe("second");
  });

  it("a running card holds edit and the picker; its outcome stays in its version", async () => {
    await start(A);
    await open();
    await answered("zero", "earlier");
    const turn = await ask("write");
    turn.push("proposal", writeInAlpha);
    turn.push("done");
    await settle();
    let release!: () => void;
    net.gate = new Promise((resolve) => (release = resolve));
    button("Confirm", card())!.click();
    await settle();
    expect(messages("user").map((one) => isDisabled(action("Edit question", one)))).toEqual([true, true]);
    release();
    await settle();
    expect(messages("user").map((one) => isDisabled(action("Edit question", one)))).toEqual([false, false]);
    await edit(1);
    type("write less", 1);
    key(field(1)!, "Enter");
    await settle();
    expect(JSON.stringify(net.turns.at(-1)!.body)).toContain("confirmed by the user and applied");
    await finish("fine");
    expect(card()).toBeNull();
    action("Previous version", picker(1)!)!.click();
    await settle(3);
    expect(card().dataset.status).toBe("done");
    expect(net.calls.filter((call) => call.url.includes("/management/v1/pages/"))).toHaveLength(1);
  });

  it("the text being edited survives another screen, closing the panel and its version leaving the view", async () => {
    await twoPairs();
    await edit(1);
    type("second, half", 1);
    await go(B);
    expect(field(1)!.value).toBe("second, half");
    action("Close")!.click();
    await settle();
    await open();
    expect(field(1)!.value).toBe("second, half");
    await edit(0);
    key(field(0)!, "Enter");
    await settle();
    await finish("again");
    action("Previous version", picker(0)!)!.click();
    await settle(3);
    expect(field(1)!.value).toBe("second, half");
  });

  it.each(["clear", "another person"])("%s forgets the versions and the text being edited", async (how) => {
    await twoPairs();
    await edit(0);
    key(field()!, "Enter");
    await settle();
    await finish("again");
    await edit(0);
    type("secret");
    if (how === "clear") action("Clear conversation")!.click();
    else {
      net.me = bob;
      applyServerIdentity(bob);
    }
    await settle();
    if (panel() === null || !shown()) await open();
    expect(messages("user")).toHaveLength(0);
    await answered("one", "fresh");
    expect(picker()).toBeNull();
    expect(bubbles()).toEqual(["fresh", "one"]);
  });
});
