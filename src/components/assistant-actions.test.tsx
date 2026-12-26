import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
/** Texto que entra no campo; sem `key`, veio do ponteiro ou do sistema. */
function enter(value: string, how: InputEventInit & { key?: string }): void {
  const field = shown().querySelector("input")!;
  if (how.key) field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: how.key }));
  field.value = value;
  field.dispatchEvent(new InputEvent("input", { bubbles: true, ...how }));
  flush();
}
const type = (value: string) => enter(value, { inputType: "insertText", key: value.at(-1) });
/** A trava do ponteiro passou: o cartão está parado há tempo bastante. */
const still = () => vi.waitFor(() => expect(dock()!.hasAttribute("data-settling")).toBe(false), { timeout: 2_000 });
/** Um clique de ponteiro; `detail` 2 é o segundo de um duplo. */
const point = (target: Element, detail = 1) =>
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail }));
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
    expect(button("Cancel", shown())!.disabled).toBe(true);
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
    await press("Cancel");
    expect(dock()).toBeNull();
    expect(outcome(proposal.id)).toBe("cancelled");
    expect(plain(record(proposal.id)!)).toContain(title);
    expect(announced()).toBe(`${title}: cancelled`);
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
    await press("Cancel");
    held.release();
    await settle(30);
    expect(dock()).toBeNull();
    expect(outcome("merge")).toBe("cancelled");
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
    await press("Close");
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
    await press("Cancel");
    expect(pager(), "a single action has no arrows").toBeUndefined();
    expect(shown().dataset.proposalId).toBe("write-alpha");
  });

  it("the second click of a double click does not decide for the action that comes next", async () => {
    await answered(await asking(), writeInAlpha, pageB);
    const click = (label: string) =>
      button(label, shown())!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    await still();
    click("Cancel");
    await settle();
    expect(ids()).toEqual(["write-b"]);
    click("Cancel");
    click("Confirm");
    await settle();
    expect(ids()).toEqual(["write-b"]);
    expect(executed()).toEqual([]);
    await still();
    click("Cancel");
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
    expect(plain(row()!)).toBe("Create page · notes/new.md2 actionsRunning…");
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

  it("does not replace what may have run, until the person closes it", async () => {
    net.writeStatus = 500;
    await answered(await asking(), writeInAlpha);
    await press("Confirm");
    await answered(await ask("another one"), commit);
    expect(ids()).toEqual(["write-alpha", "op"]);
    button("Previous action", shown())!.click();
    await settle();
    expect(button("Cancel", shown()), "cancelling would not undo it").toBeUndefined();
    await press("Close");
    expect(ids()).toEqual(["op"]);
    expect(outcome("write-alpha")).toBe("may have run");
    expect(announced()).toBe("Create page: may have run");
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

  it("an operation the server does not offer can still be cancelled", async () => {
    net.operations = [];
    await answered(await asking(), mergeProposal);
    expect(button("Execute", shown())).toBeUndefined();
    await press("Cancel");
    expect(outcome("merge")).toBe("cancelled");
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

describe("the footer", () => {
  const footer = () =>
    [...shown().querySelectorAll<HTMLElement>('[data-testid="assistant-action-footer"] button')].map((one) => one.textContent);
  const header = () =>
    [...shown().querySelectorAll('[data-slot="action-header"] button')].map((one) => one.getAttribute("aria-label"));
  const click = (label: string) =>
    button(label, shown())!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  const spinners = () => [...shown().querySelectorAll("[data-spinner]")].filter((one) => one.closest("[hidden]") === null);
  /** O texto de andamento que se vê: fora do que é só do leitor de tela. */
  const visibleProgress = () =>
    [...shown().querySelectorAll('[role="status"]')].filter((one) => one.textContent && !one.classList.contains("sr-only"));
  const refuseMerge = (error: string, status: number) => merging(() => json({ error }, status));

  it("has Cancel first, in every state, and the header has no way to close", async () => {
    refuseMerge("project not found in workspace", 404);
    await answered(await asking(), mergeProposal, writeInAlpha);
    expect(footer()).toEqual(["Cancel", "Preview", "Execute"]);
    expect(header()).toEqual(["Previous action", "Next action", "Collapse"]);
    button("Next action", shown())!.click();
    await settle();
    expect(footer()).toEqual(["Cancel", "Confirm"]);
    expect(header()).toEqual(["Previous action", "Next action", "Collapse"]);
    await press("Cancel");
    expect(outcome("write-alpha"), "the one on screen, not the other").toBe("cancelled");
    expect(ids()).toEqual(["merge"]);
    type("beta");
    await press("Execute");
    expect(shown().dataset.status).toBe("failed");
    expect(footer()[0]).toBe("Cancel");
    expect(header()).toEqual(["Collapse"]);
  });

  it.each([
    ["page", writeInAlpha, "Confirm"],
    ["operation", commit, "Execute"],
  ])("%s: a failure that cannot be repeated leaves only Cancel", async (_kind, proposal, label) => {
    net.route = (url) => (/\/admin\/commit$|\/management\/v1\/pages\//.test(url) ? json({ error: "x" }, 404) : undefined);
    await answered(await asking(), proposal);
    await press(label);
    expect(shown().dataset.status).toBe("failed");
    expect(footer()).toEqual(["Cancel"]);
    expect(document.activeElement, "the button left with the focus").toBe(shown());
    await press("Cancel");
    expect(outcome(proposal.id)).toBe("cancelled");
  });

  it.each([
    ["the reason of a failure", () => json({ error: "x" }, 404), commit, "Cancel"],
    ["a secret", () => json({ api_key: "s3cr3t" }), { ...commit, operation: "rotate_key" }, "Close"],
  ])("the second click of a double click on Execute does not take away %s", async (_name, reply, proposal, left) => {
    net.operations = [entry("commit"), entry("commit", { id: "rotate_key", path: "/admin/rotate", secret: true })];
    net.route = (url) => (url.includes("/admin/") && !url.endsWith("/operations") ? reply() : undefined);
    await answered(await asking(), proposal);
    await still();
    click("Execute");
    await settle(30);
    expect(footer()).toEqual([left]);
    click(left);
    await settle();
    expect(ids()).toEqual(["op"]);
    await still();
    click(left);
    await settle();
    expect(dock()).toBeNull();
  });

  it("the destructive button is solid when it can run and grey when it cannot", async () => {
    await answered(await asking(), mergeProposal);
    const classes = () => button("Execute", shown())!.className.split(" ");
    expect(classes()).toEqual(expect.arrayContaining(["border-foreground/15", "bg-foreground/5", "text-muted-foreground"]));
    expect(classes()).not.toContain("bg-destructive");
    type("beta");
    expect(classes()).toEqual(expect.arrayContaining(["bg-destructive", "text-background", "dark:bg-destructive"]));
    expect(classes()).not.toContain("bg-destructive/10");
    expect(classes()).not.toContain("bg-foreground/5");
  });

  it.each([
    ["Execute", mergeProposal],
    ["Preview", mergeProposal],
    ["Confirm", writeInAlpha],
  ])("%s: one spinner, on the button clicked, only after a while, and the focus stays there", async (label, proposal) => {
    const held = gate();
    net.gate = held.wait;
    net.route = (url) => (url.endsWith("/admin/merge-project") ? held.wait.then(() => json(mergeReport)) : undefined);
    await answered(await asking(), proposal);
    if (proposal === mergeProposal) type("beta");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const clicked = button(label, shown())!;
      clicked.click();
      await vi.advanceTimersByTimeAsync(290);
      flush();
      expect(spinners(), "a quick answer does not blink").toHaveLength(0);
      await vi.advanceTimersByTimeAsync(20);
      flush();
      expect(spinners()).toHaveLength(1);
      expect(clicked.contains(spinners()[0]!)).toBe(true);
      expect(clicked.isConnected).toBe(true);
      expect(clicked.textContent, "the label keeps the name and the width").toBe(label);
      expect(clicked.getAttribute("aria-disabled")).toBe("true");
      expect(clicked.disabled).toBe(false);
      expect(document.activeElement).toBe(clicked);
      expect(visibleProgress()).toHaveLength(0);
      expect(shown().querySelector('[role="status"]')!.textContent).toBe(label === "Preview" ? "Previewing…" : "Running…");
      button("Collapse", shown())!.click();
      await vi.advanceTimersByTimeAsync(310);
      flush();
      expect(spinners(), "collapsed: one, beside the arrow").toHaveLength(1);
      expect(row()!.contains(spinners()[0]!)).toBe(true);
      expect(row()!.querySelector("[data-action-arrow]")).not.toBeNull();
    } finally {
      vi.useRealTimers();
      held.release();
    }
    await settle(30);
  });

  it("trying again keeps the same button, with the focus, until the answer", async () => {
    const held = gate();
    let calls = 0;
    merging(() => (++calls === 1 ? json({ error: "project has 1 open session(s); finish them" }, 409) : held.wait.then(() => json(mergeReport))));
    await answered(await asking(), mergeProposal);
    type("beta");
    await press("Execute");
    const retry = button("Try again", shown())!;
    await press("Try again");
    expect(shown().dataset.status).toBe("running");
    expect(button("Try again", shown())).toBe(retry);
    expect(document.activeElement).toBe(retry);
    held.release();
    await settle(30);
  });

  it("Enter in the name field keeps the focus in it while the action runs", async () => {
    const held = gate();
    merging(() => held.wait.then(() => json(mergeReport)));
    await answered(await asking(), mergeProposal);
    type("beta");
    const field = shown().querySelector("input")!;
    field.focus();
    key(field, "Enter");
    await settle(30);
    expect(shown().dataset.status).toBe("running");
    expect(document.activeElement).toBe(field);
    expect(field.readOnly).toBe(true);
    held.release();
    await settle(30);
  });
});

describe("[F1] a click runs only what was under the pointer before it", () => {
  const decide = (label: string) => button(label, shown())!;
  const runs = () => executed().length;

  it.each([
    // A página não espera o catálogo: só a chegada muda o que está sob o ponteiro.
    ["page", writeInAlpha, "Confirm"],
    ["operation", commit, "Execute"],
  ])("a %s card that has just arrived takes no pointer, and then it does", async (_kind, proposal, label) => {
    await answered(await asking(), proposal);
    point(decide(label));
    point(decide("Cancel"));
    await settle(30);
    expect(runs()).toBe(0);
    expect(ids()).toEqual([proposal.id]);
    await still();
    point(decide(label));
    await settle(30);
    expect(runs()).toBe(1);
  });

  it("a card that has just opened takes no pointer", async () => {
    await answered(await asking(), commit);
    await press("Collapse");
    await still();
    point(row()!);
    await settle();
    expect(row()).toBeNull();
    point(decide("Execute"), 2);
    await settle(30);
    expect(runs()).toBe(0);
    expect(shown().dataset.status).toBe("pending");
  });

  it("another action that arrives without any leaving takes no pointer", async () => {
    net.route = (url) => (url.endsWith("/admin/commit") ? json({}, 500) : undefined);
    await answered(await asking(), commit);
    await press("Execute");
    const turn = await ask("another one");
    await still();
    await answered(turn, writeInAlpha);
    expect(ids()).toEqual(["op", "write-alpha"]);
    net.calls = [];
    point(decide("Confirm"));
    await settle(30);
    expect(runs()).toBe(0);
  });

  it("the focus on the collapsed line goes to the action that arrives", async () => {
    net.writeStatus = 500;
    await answered(await asking(), writeInAlpha);
    await press("Confirm");
    const turn = await ask("another one");
    row()!.focus();
    await answered(turn, commit);
    expect(shown().dataset.proposalId).toBe("op");
    expect(document.activeElement).toBe(button("Collapse", shown()));
  });

  it("the arrows of the pager take quick clicks, and what they bring takes none", async () => {
    await answered(await asking(), writeInAlpha, pageB, commit);
    await still();
    point(decide("Next action"));
    await settle();
    point(decide("Next action"), 2);
    await settle();
    expect(pager()).toBe("3/3");
    point(decide("Execute"), 3);
    await settle(30);
    expect(runs()).toBe(0);
  });

  it("the button the person releases by typing the name takes the pointer at once", async () => {
    merging();
    await answered(await asking(), mergeProposal);
    await still();
    type("beta");
    await settle();
    expect(decide("Execute").disabled).toBe(false);
    expect(dock()!.hasAttribute("data-settling")).toBe(false);
    point(decide("Execute"));
    await settle(30);
    expect(runs()).toBe(1);
  });

  it("a button released by anything else takes no pointer, and Enter runs it at once", async () => {
    merging();
    const run = net.route!;
    const held = gate();
    let previews = 0;
    net.route = (url, init) => {
      const preview = url.endsWith("/admin/merge-project") && JSON.parse(String(init?.body)).confirm !== true;
      if (preview) previews += 1;
      return preview ? held.wait.then(() => json(mergeReport)) : run(url, init);
    };
    await answered(await asking(), mergeProposal);
    type("beta");
    await press("Preview");
    expect(previews).toBe(1);
    await still();
    held.release();
    await settle(30);
    expect(decide("Execute").disabled).toBe(false);
    point(decide("Execute"));
    await settle(30);
    expect(executed().filter(({ body }) => JSON.parse(body).confirm === true)).toHaveLength(0);
    await press("Execute");
    expect(executed().filter(({ body }) => JSON.parse(body).confirm === true)).toHaveLength(1);
  });

  it.each([
    ["typing", { inputType: "insertText", key: "a" }, true],
    ["pasting with the keyboard", { inputType: "insertFromPaste", key: "v" }, true],
    ["composing", { inputType: "insertCompositionText", isComposing: true }, true],
    ["pasting from the menu", { inputType: "insertFromPaste" }, false],
    ["dropping text", { inputType: "insertFromDrop", key: "a" }, false],
    ["an automatic replacement", { inputType: "insertReplacementText", key: "a" }, false],
  ])("%s in the name field: the click right after it", async (_name, how, runsIt) => {
    merging();
    await answered(await asking(), mergeProposal);
    await still();
    enter("beta", how);
    await settle();
    expect(decide("Execute").disabled).toBe(false);
    point(decide("Execute"));
    await settle(30);
    expect(runs()).toBe(runsIt ? 1 : 0);
  });

  it("the catalog that arrives late releases Execute, which takes no pointer yet", async () => {
    const held = gate();
    net.route = (url) =>
      url.endsWith("/assistant/operations") ? held.wait.then(() => json({ operations: net.operations })) : undefined;
    await answered(await asking(), commit);
    await still();
    expect(decide("Execute").disabled).toBe(true);
    held.release();
    await vi.waitFor(() => expect(decide("Execute").disabled).toBe(false));
    await Promise.resolve();
    point(decide("Execute"));
    await settle(30);
    expect(runs()).toBe(0);
    expect(shown().dataset.status).toBe("pending");
    await still();
    point(decide("Execute"));
    await settle(30);
    expect(runs()).toBe(1);
  });

  it.each([
    ["at once", 0],
    ["when the spinner has just come in", 310],
  ])("Cancel answers right after Preview, %s", async (_name, wait) => {
    const held = gate();
    net.route = (url) => (url.endsWith("/admin/merge-project") ? held.wait.then(() => json(mergeReport)) : undefined);
    await answered(await asking(), mergeProposal);
    await still();
    point(decide("Preview"));
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (wait > 0) await vi.waitFor(() => expect(shown().querySelector("[data-spinner]")).not.toBeNull());
    await settle();
    point(decide("Cancel"));
    await settle();
    expect(outcome("merge")).toBe("cancelled");
    held.release();
  });

  it("the preview that ends locks Execute, which it released, and not Cancel", async () => {
    const held = gate();
    net.route = (url) => (url.endsWith("/admin/merge-project") ? held.wait.then(() => json(mergeReport)) : undefined);
    await answered(await asking(), mergeProposal);
    type("beta");
    await press("Preview");
    await still();
    held.release();
    await settle(30);
    expect(decide("Execute").disabled).toBe(false);
    point(decide("Execute"));
    await settle(30);
    expect(shown().dataset.status).toBe("pending");
    point(decide("Cancel"));
    await settle();
    expect(outcome("merge")).toBe("cancelled");
  });

  it("the version selector takes quick clicks, with a card in each version", async () => {
    await answered(await asking(), writeInAlpha);
    const thread = useAssistantThread();
    for (const id of ["v2", "v3", "v4"]) {
      thread.edit(thread.messages()[0]!.id!, `question ${id}`);
      await settle();
      await answered(net.turns.at(-1)!, { ...writeInAlpha, id });
    }
    await still();
    for (const detail of [1, 2, 3]) {
      point(panel()!.querySelector('[data-version-step="previous"]')!, detail);
      await settle();
    }
    expect(ids()).toEqual(["write-alpha"]);
  });

  it("typing does not open the way to a card that arrives right after", async () => {
    net.route = (url) => (url.endsWith("/admin/merge-project") ? json({}, 500) : undefined);
    await answered(await asking(), mergeProposal);
    type("beta");
    await press("Execute");
    const turn = await ask("another one");
    await still();
    row()!.click();
    await settle();
    await still();
    type("beta");
    await answered(turn, writeInAlpha);
    net.calls = [];
    point(decide("Confirm"));
    await settle(30);
    expect(runs()).toBe(0);
  });

  it("a press that began before the change does not run what came after", async () => {
    await answered(await asking(), commit);
    await press("Collapse");
    await still();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    row()!.click();
    await settle();
    await still();
    point(decide("Execute"));
    await settle(30);
    expect(runs()).toBe(0);
  });

  it("a held Enter does not decide, and a new press does", async () => {
    await answered(await asking(), commit);
    const held = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter", repeat: true });
    decide("Execute").dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
    expect(key(decide("Execute"), "Enter").defaultPrevented).toBe(false);
  });
});

describe("[F2] the notices and the open card do not share the height", () => {
  const line = () => panel()!.querySelector<HTMLElement>('[data-testid="assistant-notice-bar"] button')!;
  const notice = (id: string) => ({
    count: 3,
    id,
    kind: "waiting_messages",
    operation: null,
    params: { days: 7 },
    project: "alpha",
    severity: "warning",
    since: "2026-12-10T10:00:00Z",
    workspace: "default",
  });
  const listed = () => line().getAttribute("aria-expanded");

  it("opening one puts the other away, and the focus is not lost", async () => {
    net.route = (url) => (url.includes("/assistant/notices") ? json({ more: 0, notices: [notice("a"), notice("b")] }) : undefined);
    await answered(await asking(), mergeProposal);
    type("bet");
    line().focus();
    line().click();
    await settle();
    expect(listed()).toBe("true");
    expect(row()).not.toBeNull();
    expect(document.activeElement).toBe(line());
    row()!.click();
    await settle();
    expect(listed()).toBe("false");
    expect(shown().querySelector("input")!.value).toBe("bet");
    // Uma ação que chega com a lista aberta também a fecha.
    line().click();
    await settle();
    panel()!.querySelector<HTMLElement>("[data-notice-hide]")!.focus();
    await answered(await ask("another one"), commit);
    expect(listed()).toBe("false");
    expect(row()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe("[F3] what is missing is always in sight", () => {
  const needs = () => shown().querySelector('[data-testid="assistant-action-needs"]')!;
  const body = () => shown().querySelector('[data-testid="assistant-action-body"]')!;

  it("the warning, the name and the reason of a failure are outside what scrolls", async () => {
    merging(() => json({ error: "project has 1 open session(s); finish them" }, 409));
    await answered(await asking(), mergeProposal);
    expect(needs().querySelector("input")).not.toBeNull();
    expect(needs().querySelector("[data-operation-undo]")!.textContent).toContain("Cannot be undone");
    expect(body().querySelector("input, [data-operation-undo]")).toBeNull();
    type("beta");
    await press("Execute");
    expect(needs().querySelector('[role="alert"]')!.textContent).toContain("open session");
    expect(body().querySelector('[role="alert"]')).toBeNull();
  });

  it("the path of a page to delete is too", async () => {
    await answered(await asking(), { ...writeInAlpha, action: "delete_page", body: { expected_page_id: "v1" } });
    expect(needs().querySelector("input")).not.toBeNull();
    expect(body().querySelector("input")).toBeNull();
  });
});

describe("[F5] to [F8]", () => {
  const mark = () => shown().querySelector('[data-testid="assistant-action-failed-elsewhere"]');

  it("the outcome said while another answer is written is not erased by its text", async () => {
    const held = gate();
    net.gate = held.wait;
    await answered(await asking(), writeInAlpha);
    await press("Confirm");
    const turn = await ask("and now?");
    turn.push("delta", { text: "One " });
    held.release();
    await settle(30);
    expect(announced()).toBe("Create page: done");
    turn.push("delta", { text: "two." });
    await settle();
    expect(announced()).toBe("Create page: done");
  });

  it("an action that fails behind another is announced, and the pager says so until it is on screen", async () => {
    const held = gate();
    net.gate = held.wait;
    await answered(await asking(), writeInAlpha);
    await press("Confirm");
    await answered(await ask("another one"), pageB);
    expect(shown().dataset.proposalId).toBe("write-b");
    expect(mark()).toBeNull();
    net.writeStatus = 500;
    held.release();
    await settle(30);
    expect(announced()).toBe("Create page: failed");
    expect(mark()!.textContent).toBe("Another action failed");
    await press("Previous action");
    expect(mark()).toBeNull();
    expect(shown().querySelector('[role="alert"]')).not.toBeNull();
  });

  it.each([
    ["the run", "Execute", "failed"],
    ["the preview", "Preview", "preview failed"],
  ])("collapsed, the failure of %s is announced and stays on the line", async (_name, label, said) => {
    const held = gate();
    net.route = (url) => (url.endsWith("/admin/merge-project") ? held.wait.then(() => json({ error: "x" }, 409)) : undefined);
    await answered(await asking(), mergeProposal);
    type("beta");
    await press(label);
    await press("Collapse");
    held.release();
    await settle(30);
    expect(announced()).toBe(`Merge projects: ${said}`);
    expect(plain(row()!)).toContain(said);
  });

  it("asking the assistant again does not leave the focus on the page", async () => {
    net.writeStatus = 409;
    await answered(await asking(), writeInAlpha);
    await press("Confirm");
    const again = button("Ask the assistant again", shown())!;
    again.focus();
    again.click();
    await settle();
    expect(panel()!.contains(document.activeElement)).toBe(true);
    expect(dock()?.contains(document.activeElement) ?? false, "not on the card that collapsed").toBe(false);
  });

  it("a preview that could not be read still blocks the run after the card leaves the screen and comes back", async () => {
    let reply = () => json({ unexpected: true });
    net.route = (url) => (url.endsWith("/admin/merge-project") ? reply() : undefined);
    await answered(await asking(), mergeProposal);
    await press("Preview");
    type("beta");
    expect(button("Execute", shown())!.disabled).toBe(true);
    // Outra falha, que se entende, não tira a dúvida.
    reply = () => json({ error: "x" }, 409);
    await press("Preview");
    expect(button("Execute", shown())!.disabled).toBe(true);
    const thread = useAssistantThread();
    thread.edit(thread.messages()[0]!.id!, "something else");
    await settle();
    await answered(net.turns.at(-1)!);
    thread.selectVersion(thread.messages()[0]!.id!, 0);
    await settle();
    type("beta");
    expect(button("Execute", shown())!.disabled).toBe(true);
    reply = () => json(mergeReport);
    await press("Preview");
    expect(button("Execute", shown())!.disabled).toBe(false);
  });
});
