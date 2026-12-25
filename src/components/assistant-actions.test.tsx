import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  A,
  B,
  ask,
  bob,
  button,
  commit,
  composer,
  draft,
  go,
  json,
  key,
  net,
  open,
  panel,
  setUpApp,
  settle,
  start,
  tearDownApp,
  toggle,
  writeInAlpha,
} from "~/components/assistant-app.testkit";
import { entry, mergeProposal, mergeReport, renameProposal } from "~/lib/assistant-operations.testkit";
import { useAssistantThread } from "~/lib/assistant-thread";
import { switchLocale } from "~/lib/i18n";

// O cartão de ação fixo acima do campo de pergunta, no app inteiro: só a rede é
// falsa. A regra está em `DESIGN.md`, "Cartão de ação do assistente".

beforeEach(() => setUpApp());
afterEach(async () => {
  switchLocale("en");
  await tearDownApp();
});

type Turn = (typeof net.turns)[number];
const log = () => panel()!.querySelector<HTMLElement>('[role="log"]')!;
const dock = () => panel()!.querySelector<HTMLElement>('[data-testid="assistant-actions"]');
const docked = () => [...(dock()?.querySelectorAll<HTMLElement>("[data-proposal-id]") ?? [])];
/** O cartão que a pessoa vê acima do campo. */
const shown = () => docked().find((one) => one.closest("[hidden]") === null)!;
const ids = () => docked().map((one) => one.dataset.proposalId);
const record = (id: string) => log().querySelector<HTMLElement>(`[data-proposal-id="${id}"]`);
const outcome = (id: string) => record(id)?.querySelector('[role="status"]')?.textContent;
const row = () => shown().querySelector<HTMLButtonElement>('[data-testid="assistant-action-expand"]');
const pager = () => shown().querySelector('[data-testid="assistant-action-pager"] .tabular-nums [aria-hidden]')?.textContent;
const plain = (element: Element) => element.textContent!.replace(/[\u2068\u2069]/g, "");
const announced = () => panel()!.querySelector('[data-testid="assistant-announcement"]')!.textContent;
const executed = () =>
  net.calls.filter(({ url }) => /\/admin\/(commit|merge-project|rename-project)$|\/management\/v1\/pages\//.test(url));
const answer = { citations: [], text: "All of it." };

async function press(label: string): Promise<void> {
  button(label, shown())!.click();
  await settle(30);
}
function type(value: string): void {
  const field = shown().querySelector("input")!;
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  flush();
}
async function asking(path = A): Promise<Turn> {
  await start(path);
  await open();
  return ask("do it");
}
async function answered(turn: Turn, ...proposals: object[]): Promise<void> {
  for (const proposal of proposals) turn.push("proposal", proposal);
  turn.push("answer", answer);
  turn.push("done");
  await settle();
}
/** O servidor que une; `run` responde à confirmação. */
function merging(run: () => Response | Promise<Response> = () => json({ ...mergeReport, dry_run: false })): void {
  net.route = (url, init) => {
    if (!url.endsWith("/admin/merge-project")) return undefined;
    return JSON.parse(String(init?.body)).confirm === true ? run() : json(mergeReport);
  };
}
function gate(): { release: () => void; wait: Promise<void> } {
  let release!: () => void;
  return { wait: new Promise((resolve) => (release = resolve)), release: () => release() };
}
const pageB = { ...writeInAlpha, body: { ...writeInAlpha.body, path: "notes/b.md" }, id: "write-b", path: "notes/b.md" };

describe("[E1] the card stays above the question field", () => {
  it.each([
    ["page", writeInAlpha],
    ["operation", mergeProposal],
  ])("%s: outside what scrolls, between the conversation and the field, and not in the conversation yet", async (_kind, proposal) => {
    await answered(await asking(), proposal);
    expect(ids()).toEqual([proposal.id]);
    expect(log().contains(shown())).toBe(false);
    expect(record(proposal.id)).toBeNull();
    const after = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(log().compareDocumentPosition(shown()) & after).toBeTruthy();
    expect(shown().compareDocumentPosition(composer()) & after).toBeTruthy();
    expect(panel()!.querySelector('[role="dialog"]')).toBeNull();
  });

  it("stays there while it runs and after it fails, with the reason and what it offers", async () => {
    const held = gate();
    merging(() => held.wait.then(() => json({ error: "project has 1 open session(s); finish them" }, 409)));
    await answered(await asking(), mergeProposal);
    type("beta");
    await press("Execute");
    expect(shown().dataset.status).toBe("running");
    expect(button("Ignore", shown())!.getAttribute("aria-disabled")).toBe("true");
    expect(record("merge")).toBeNull();
    held.release();
    await settle(30);
    expect(shown().dataset.status).toBe("failed");
    expect(shown().querySelector('[role="alert"]')!.textContent).toContain("open session");
    expect(button("Try again", shown())!.disabled).toBe(false);
    expect(record("merge")).toBeNull();
  });

  it("waits for the end of the answer, and does not take the focus from who is writing", async () => {
    const turn = await asking();
    turn.push("proposal", writeInAlpha);
    turn.push("delta", { text: "All" });
    await settle();
    expect(dock()).toBeNull();
    const elsewhere = document.createElement("input");
    document.body.appendChild(elsewhere);
    elsewhere.focus();
    turn.push("answer", answer);
    turn.push("done");
    await settle();
    expect(ids()).toEqual(["write-alpha"]);
    expect(document.activeElement).toBe(elsewhere);
  });

  it.each([
    ["is stopped", () => panel()!.querySelector<HTMLButtonElement>('button[aria-label="Stop"]')!.click()],
    ["fails", (turn: Turn) => {
      turn.push("error", { code: "provider", message: "it broke" });
      turn.push("done");
    }],
    ["ends without text", (turn: Turn) => turn.push("done")],
  ])("is not lost when the answer %s", async (_name, end) => {
    const turn = await asking();
    turn.push("proposal", writeInAlpha);
    turn.push("proposal", commit);
    await settle();
    end(turn);
    await settle();
    expect(ids()).toEqual(["write-alpha", "op"]);
    expect(shown().dataset.status).toBe("pending");
  });

  it("is not lost when the network fails in the middle of the text", async () => {
    await start(A);
    await open();
    let cut!: () => void;
    net.route = (url) => {
      if (!url.endsWith("/assistant/turn")) return undefined;
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`event: proposal\ndata: ${JSON.stringify(writeInAlpha)}\n\n`));
          controller.enqueue(encoder.encode('event: delta\ndata: {"text":"half"}\n\n'));
          cut = () => controller.error(new TypeError("network lost"));
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    };
    useAssistantThread().send("do it", null);
    await settle();
    expect(dock()).toBeNull();
    cut();
    await settle();
    expect(ids()).toEqual(["write-alpha"]);
    expect(log().textContent).toContain("network lost");
  });
});

describe("[E2] the conversation keeps the outcome", () => {
  it("run: a line where it was proposed, with the result, and the focus in the question field", async () => {
    merging();
    await answered(await asking(), mergeProposal);
    type("beta");
    await press("Execute");
    expect(dock()).toBeNull();
    expect(outcome("merge")).toBe("done");
    expect(plain(record("merge")!)).toContain("“beta” is now part of “alpha”.");
    expect(plain(record("merge")!)).toContain("Sessions: 7");
    expect(document.activeElement).toBe(composer());
    expect(announced()).toBe("Merge projects: done");
    const bubble = log().querySelector('[data-role="assistant"] [data-slot="bubble"]')!;
    expect(record("merge")!.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ["page", writeInAlpha, "Create page"],
    ["operation", mergeProposal, "Merge projects"],
  ])("%s ignored: a line, nothing sent, and the assistant is told the same as before", async (_kind, proposal, title) => {
    await answered(await asking(), proposal);
    await press("Ignore");
    expect(dock()).toBeNull();
    expect(outcome(proposal.id)).toBe("ignored");
    expect(plain(record(proposal.id)!)).toContain(title);
    expect(announced()).toBe(`${title}: ignored`);
    expect(document.activeElement).toBe(composer());
    expect(executed()).toEqual([]);
    const next = await ask("and now?");
    expect(JSON.stringify(next.body.messages)).toContain("discarded by the user, nothing changed");
  });

  it("ignored while its preview is on the way: the late preview changes nothing", async () => {
    const held = gate();
    net.route = (url) => (url.endsWith("/admin/merge-project") ? held.wait.then(() => json(mergeReport)) : undefined);
    await answered(await asking(), mergeProposal);
    await press("Preview");
    await press("Ignore");
    held.release();
    await settle(30);
    expect(dock()).toBeNull();
    expect(outcome("merge")).toBe("ignored");
    expect(executed()).toHaveLength(1);
  });

  it("a secret stays on the card until the person closes it", async () => {
    net.operations = [entry("commit", { id: "rotate_key", path: "/admin/rotate", secret: true })];
    net.route = (url) => (url.endsWith("/admin/rotate") ? json({ token: "s3cr3t" }) : undefined);
    await answered(await asking(), { ...commit, operation: "rotate_key" });
    await press("Execute");
    expect(shown().textContent).toContain("s3cr3t");
    expect(button("Execute", shown())).toBeUndefined();
    expect(outcome("op")).toBe("done");
    expect(record("op")!.textContent).not.toContain("no longer here");
    // Uma resposta nova com outra ação não o leva.
    await answered(await ask("more"), writeInAlpha);
    expect(ids()).toEqual(["op", "write-alpha"]);
    button("Previous action", shown())!.click();
    await settle();
    await press("Close card");
    expect(ids()).toEqual(["write-alpha"]);
    expect(panel()!.textContent).not.toContain("s3cr3t");
    expect(record("op")!.textContent).toContain("once");
  });
});

describe("[E3] one action at a time", () => {
  it("shows the position, the arrows walk, and Execute runs the one on screen", async () => {
    await answered(await asking(), writeInAlpha, pageB, commit);
    expect(pager()).toBe("1/3");
    expect(shown().dataset.proposalId).toBe("write-alpha");
    expect(docked().filter((one) => one.closest("[hidden]") === null)).toHaveLength(1);
    expect(button("Previous action", shown())!.getAttribute("aria-disabled")).toBe("true");
    const next = button("Next action", shown())!;
    next.focus();
    next.click();
    await settle();
    expect(pager()).toBe("2/3");
    expect(shown().dataset.proposalId).toBe("write-b");
    expect(document.activeElement, "the same arrow, on the new card").toBe(button("Next action", shown()));
    await press("Confirm");
    expect(executed().map(({ body }) => JSON.parse(body).path)).toEqual(["notes/b.md"]);
    expect(outcome("write-b")).toBe("done");
    expect(record("write-alpha")).toBeNull();
    // A vizinha ocupa o lugar da que saiu.
    expect(ids()).toEqual(["write-alpha", "op"]);
    expect(shown().dataset.proposalId).toBe("op");
    expect(pager()).toBe("2/2");
    await press("Ignore");
    expect(pager(), "a single action has no arrows").toBeUndefined();
    expect(shown().dataset.proposalId).toBe("write-alpha");
  });

  it("the second click of a double click does not decide for the action that comes next", async () => {
    await answered(await asking(), writeInAlpha, pageB);
    const click = (label: string) =>
      button(label, shown())!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    click("Ignore");
    await settle();
    expect(ids()).toEqual(["write-b"]);
    click("Ignore");
    click("Confirm");
    await settle();
    expect(ids()).toEqual(["write-b"]);
    expect(executed()).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 520));
    click("Ignore");
    await settle();
    expect(dock()).toBeNull();
  });

  it("a double click on Execute sends one request", async () => {
    await answered(await asking(), writeInAlpha, pageB);
    const confirm = button("Confirm", shown())!;
    confirm.click();
    confirm.click();
    await settle(30);
    expect(executed()).toHaveLength(1);
    expect(ids()).toEqual(["write-b"]);
  });

  it("two actions on the same project: the second one says the project is gone", async () => {
    merging();
    const merge = net.route!;
    net.route = (url, init) =>
      url.endsWith("/admin/rename-project") ? json({ error: "project not found in workspace" }, 404) : merge(url, init);
    await answered(await asking(), mergeProposal, renameProposal);
    type("beta");
    await press("Execute");
    expect(outcome("merge")).toBe("done");
    expect(shown().dataset.proposalId).toBe("rename");
    await press("Execute");
    expect(shown().dataset.status).toBe("failed");
    expect(shown().textContent).toContain("no longer exists");
  });

  it("each one keeps what was typed and its preview while another is on screen", async () => {
    merging();
    await answered(await asking(), mergeProposal, writeInAlpha);
    type("beta");
    await press("Preview");
    button("Next action", shown())!.click();
    await settle();
    button("Previous action", shown())!.click();
    await settle();
    expect(shown().querySelector("input")!.value).toBe("beta");
    expect(shown().querySelector("[data-operation-result]")).not.toBeNull();
  });
});

describe("[E4] collapsing", () => {
  it("becomes one line with the title and the target, and opens as it was", async () => {
    merging();
    await answered(await asking(), mergeProposal);
    type("bet");
    await press("Collapse");
    expect(plain(row()!)).toBe("Merge projects · beta → alpha");
    expect(row()!.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(row());
    expect(button("Execute", shown())!.closest("[hidden]"), "nothing to run by mistake").not.toBeNull();
    row()!.click();
    await settle();
    expect(row()).toBeNull();
    expect(document.activeElement).toBe(button("Collapse", shown()));
    expect(shown().querySelector("input")!.value).toBe("bet");
  });

  it("says how many there are, and how the one on screen is going", async () => {
    const held = gate();
    net.gate = held.wait;
    await answered(await asking(), writeInAlpha, pageB);
    await press("Confirm");
    await press("Collapse");
    expect(plain(row()!)).toBe("Create page · notes/new.mdRunning…2 actions");
    net.writeStatus = 500;
    held.release();
    await settle(30);
    expect(plain(row()!)).toBe("Create page · notes/new.mdfailed2 actions");
  });

  it("Esc inside the card collapses it; the next one is not its own", async () => {
    await answered(await asking(), mergeProposal);
    const field = shown().querySelector("input")!;
    field.focus();
    expect(key(field, "Escape").defaultPrevented).toBe(true);
    await settle();
    expect(row()).not.toBeNull();
    expect(key(row()!, "Escape").defaultPrevented).toBe(false);
  });
});

describe("[E5] the question field stays free", () => {
  it("a question only collapses the card, and Enter in the field never runs the action", async () => {
    merging();
    await answered(await asking(), mergeProposal);
    type("beta");
    expect(composer().disabled).toBe(false);
    const turn = await ask("what does it change?");
    expect(executed()).toEqual([]);
    expect(row()).not.toBeNull();
    expect(shown().dataset.status).toBe("pending");
    expect(JSON.stringify(turn.body.messages)).toContain("still waiting for the user's confirmation");
    turn.push("answer", answer);
    turn.push("done");
    await settle();
    expect(row(), "an answer without an action leaves it collapsed").not.toBeNull();
    row()!.click();
    await settle();
    expect(shown().querySelector("input")!.value).toBe("beta");
    await press("Execute");
    expect(outcome("merge")).toBe("done");
  });

  it("the draft survives the card", async () => {
    await answered(await asking(), writeInAlpha);
    draft("half a thought");
    await press("Confirm");
    expect(composer().value).toBe("half a thought");
  });
});

describe("a newer answer that brings another action", () => {
  it("replaces what was not decided, at the end of the answer, and the assistant is told", async () => {
    await answered(await asking(), writeInAlpha, commit);
    net.writeStatus = 409;
    await press("Confirm");
    expect(shown().dataset.status).toBe("failed");
    const turn = await ask("another one");
    turn.push("proposal", mergeProposal);
    await settle();
    expect(ids(), "not before the new one shows").toEqual(["write-alpha", "op"]);
    turn.push("answer", answer);
    turn.push("done");
    await settle();
    expect(ids()).toEqual(["merge"]);
    expect(row(), "it opens").toBeNull();
    expect(outcome("write-alpha")).toBe("replaced by another proposal");
    expect(outcome("op")).toBe("replaced by another proposal");
    expect(record("op")!.dataset.status).toBe("replaced");
    const next = await ask("and now?");
    expect(JSON.stringify(next.body.messages)).toContain("replaced by a newer proposal before the user decided, nothing changed");
  });

  it("does not replace what is running, and shows the new one beside it", async () => {
    const held = gate();
    net.gate = held.wait;
    await answered(await asking(), writeInAlpha);
    await press("Confirm");
    await answered(await ask("another one"), commit);
    expect(ids()).toEqual(["write-alpha", "op"]);
    expect(shown().dataset.proposalId).toBe("op");
    expect(pager()).toBe("2/2");
    held.release();
    await settle(30);
    expect(outcome("write-alpha")).toBe("done");
    expect(ids()).toEqual(["op"]);
  });

  it("does not replace what may have run, until the person ignores it", async () => {
    net.writeStatus = 500;
    await answered(await asking(), writeInAlpha);
    await press("Confirm");
    await answered(await ask("another one"), commit);
    expect(ids()).toEqual(["write-alpha", "op"]);
    button("Previous action", shown())!.click();
    await settle();
    await press("Ignore");
    expect(ids()).toEqual(["op"]);
  });

  it.each([
    ["page", writeInAlpha, "Confirm"],
    ["operation", renameProposal, "Execute"],
  ])("a click on the old %s card in the same tick runs nothing", async (_kind, old, label) => {
    await answered(await asking(), old);
    const turn = await ask("another one");
    row()!.click();
    await settle();
    const confirm = button(label, shown())!;
    turn.push("proposal", commit);
    await settle();
    useAssistantThread().stop();
    confirm.click();
    await settle(30);
    expect(executed()).toEqual([]);
    expect(outcome(old.id)).toBe("replaced by another proposal");
  });
});

describe("what changes around it", () => {
  it("redo takes the action of the old answer away; a new one takes its place", async () => {
    await answered(await asking(), writeInAlpha);
    button("Redo answer")!.click();
    await settle();
    expect(dock()).toBeNull();
    await answered(net.turns.at(-1)!, commit);
    expect(ids()).toEqual(["op"]);
  });

  it("only the actions of the version on screen count", async () => {
    await answered(await asking(), writeInAlpha);
    const thread = useAssistantThread();
    thread.edit(thread.messages()[0]!.id!, "something else");
    await settle();
    expect(dock()).toBeNull();
    await answered(net.turns.at(-1)!, commit);
    expect(ids()).toEqual(["op"]);
    thread.selectVersion(thread.messages()[0]!.id!, 0);
    await settle();
    expect(ids()).toEqual(["write-alpha"]);
    expect(shown().dataset.status).toBe("pending");
  });

  it("closing the panel and changing screens keep the action and what was typed", async () => {
    await answered(await asking(), mergeProposal);
    type("beta");
    toggle()!.click();
    await settle();
    await go(B);
    await open();
    expect(shown().querySelector("input")!.value).toBe("beta");
  });

  it("clearing the conversation takes it away", async () => {
    await answered(await asking(), writeInAlpha);
    button("Clear conversation")!.click();
    await settle();
    expect(dock()).toBeNull();
  });

  it("another person in the session runs nothing, and the action goes away", async () => {
    await answered(await asking(), writeInAlpha);
    net.me = bob;
    button("Confirm", shown())!.click();
    await settle(30);
    expect(executed()).toEqual([]);
    expect(panel()?.querySelector("[data-proposal-id]") ?? null).toBeNull();
  });

  it("an operation the server does not offer can still be ignored", async () => {
    net.operations = [];
    await answered(await asking(), mergeProposal);
    expect(button("Execute", shown())).toBeUndefined();
    await press("Ignore");
    expect(outcome("merge")).toBe("ignored");
  });
});

describe("what the screen reader hears when the card shows", () => {
  it.each([
    ["en", "There is 1 action to confirm.", "There are 2 actions to confirm."],
    ["pt-BR", "Há 1 ação para confirmar.", "Há 2 ações para confirmar."],
    ["es", "Hay 1 acción por confirmar.", "Hay 2 acciones por confirmar."],
  ] as const)("%s", async (locale, one, two) => {
    const turn = await asking();
    switchLocale(locale);
    await answered(turn, writeInAlpha);
    expect(announced()).toBe(`All of it.\n${one}`);
    const next = await ask("more");
    next.push("proposal", pageB);
    next.push("proposal", commit);
    next.push("done");
    await settle();
    expect(announced()).toBe(two);
  });

  it("nothing about actions when there is none", async () => {
    await answered(await asking());
    expect(announced()).toBe("All of it.");
  });
});
