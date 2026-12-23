import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { A, B, ask, bob, button, card, composer, draft, go, host, json, key, net, open, panel, root, router, settle, setUpApp, shown, start, tearDownApp, toggle, writeInAlpha } from "~/components/assistant-app.testkit";
import { voiceClock } from "~/components/assistant-composer";
import { installViewport } from "~/lib/assistant-viewport.testkit";
import { applyServerIdentity, signOut } from "~/lib/auth";
import { useAssistantThread } from "~/lib/assistant-thread";
import { voiceLevel } from "~/lib/dictation";
import { switchLocale } from "~/lib/i18n";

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

async function record(): Promise<void> {
  action("Dictate")!.click();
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
    expect(bubble.getAttribute("data-variant")).toBe("muted");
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

  it("edit and redo exist only on the last pair and never while an answer runs", async () => {
    await start(A);
    await open();
    await answered("one", "first");
    await answered("two", "second");
    const has = (label: string) =>
      [...messages("user"), ...messages("assistant")].map((message) => action(label, message) !== null);
    expect(has("Edit question")).toEqual([false, true, false, false]);
    expect(has("Redo answer")).toEqual([false, false, false, true]);
    await ask("third");
    expect(action("Edit question")).toBeNull();
    expect(action("Redo answer")).toBeNull();
    expect(panel()!.querySelector('[aria-label*="like" i]')).toBeNull();
  });

  it("edit puts the question back in the field and keeps what was typed", async () => {
    await start(A);
    await open();
    await answered("one", "first");
    action("Edit question")!.click();
    await settle();
    expect(composer().value).toBe("first");
    expect(document.activeElement).toBe(composer());
    expect(net.turns, "nothing is sent").toHaveLength(1);
    draft("half a thought");
    action("Edit question")!.click();
    await settle();
    expect(composer().value).toBe("first\n\nhalf a thought");
    expect(composer().selectionEnd).toBe("first".length);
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
      expect(latest.dataset.status).toBe(state);
      expect(action("Redo answer"), `${status}`).toBeNull();
    }
  });

  it("an action confirmed while redo checks the session keeps its answer and asks nothing", async () => {
    await start(A);
    await open();
    const turn = await ask("write");
    turn.push("proposal", writeInAlpha);
    turn.push("done");
    await settle();
    let release!: () => void;
    net.authGate = new Promise((resolve) => (release = resolve));
    action("Redo answer")!.click();
    await settle();
    button("Confirm", card())!.click();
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
