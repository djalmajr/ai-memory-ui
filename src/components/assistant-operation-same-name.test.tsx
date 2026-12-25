import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ask,
  button,
  card,
  json,
  net,
  open,
  setUpApp,
  settle,
  start,
  tearDownApp,
} from "~/components/assistant-app.testkit";
import { mergeProposal, mergeReport, moveProposal, renameProposal } from "~/lib/assistant-operations.testkit";
import { switchLocale } from "~/lib/i18n";

// Outro projeto com o mesmo nome em outro workspace (`target.same_name`), no app
// inteiro: o evento passa pelo leitor real do turno.

beforeEach(() => setUpApp());
afterEach(async () => {
  switchLocale("en");
  vi.restoreAllMocks();
  await tearDownApp();
});

type Proposal = { target: Record<string, unknown> };
const withSameName = (proposal: Proposal, same_name: unknown) => ({ ...proposal, target: { ...proposal.target, same_name } });
const other = (workspace: string, name = "beta") => ({ name, workspace });
const plain = (text: string) => text.replace(/[\u2068\u2069]/g, "");
const NOTICE = "There is another project “beta” in the workspace “zommehq”. This card does not change it.";

/** O que o leitor de tela lê com o cartão. */
function notice(): string[] {
  const id = card().getAttribute("aria-describedby");
  if (id === null) return [];
  return [...document.getElementById(id)!.querySelectorAll("p")].map((line) => plain(line.textContent!));
}

async function propose(proposal: object): Promise<void> {
  await start("/s/default/alpha");
  await open();
  const turn = await ask("do it");
  turn.push("proposal", proposal);
  turn.push("answer", { citations: [], text: "Here it is." });
  turn.push("done");
  await settle();
}

async function press(label: string): Promise<void> {
  button(label, card())!.click();
  await settle(30);
}

describe("another project with the same name", () => {
  it.each([
    ["merge", mergeProposal],
    ["rename", renameProposal],
    ["move", moveProposal],
  ])("a %s names the other one and its workspace, before any preview", async (_name, proposal) => {
    await propose(withSameName(proposal, [other("zommehq")]));
    expect(notice()).toEqual([NOTICE]);
  });

  it("stays through the preview and while it runs, and goes away at the end; the request does not carry it", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const sent: unknown[] = [];
    net.route = (url, init) => {
      if (!url.endsWith("/admin/merge-project")) return undefined;
      const body = JSON.parse(String(init?.body));
      sent.push(body);
      return body.confirm ? held.then(() => json({ ...mergeReport, dry_run: false })) : json(mergeReport);
    };
    await propose(withSameName(mergeProposal, [other("zommehq")]));
    await press("Preview");
    expect(notice()).toEqual([NOTICE]);
    const field = card().querySelector("input")!;
    field.value = "beta";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    flush();
    await press("Execute");
    expect(card().dataset.status).toBe("running");
    expect(notice()).toEqual([NOTICE]);
    release();
    await settle(40);
    expect(card().dataset.status).toBe("done");
    expect(card().hasAttribute("aria-describedby")).toBe(false);
    expect(card().textContent).not.toContain("another project");
    expect(sent).toEqual([{ ...mergeProposal.body, confirm: false }, mergeProposal.body]);
  });

  it("goes away when the card is discarded", async () => {
    await propose(withSameName(renameProposal, [other("zommehq")]));
    await press("Discard");
    expect(card().hasAttribute("aria-describedby")).toBe(false);
    expect(card().textContent).not.toContain("another project");
  });

  it.each([
    [3, []],
    [4, ["There is 1 more project with the same name in another workspace. This card does not change it."]],
    [6, ["There are 3 more projects with the same name in other workspaces. This card does not change them."]],
  ])("%i of them: three by name, and how many are left", async (count, rest) => {
    await propose(withSameName(renameProposal, Array.from({ length: count }, (_, at) => other(`w${at}`))));
    expect(notice()).toEqual([
      ...["w0", "w1", "w2"].map((workspace) => NOTICE.replace("zommehq", workspace)),
      ...rest,
    ]);
  });

  it.each([
    ["absent", undefined],
    ["null", null],
    ["empty", []],
    ["a text", "beta"],
    ["an object", other("zommehq")],
    ["wrong items", [null, 7, "beta", [], {}, { name: "beta" }, { workspace: "zommehq" }, { name: 1, workspace: "w" }, other("")]],
  ])("%s: no notice, and the card still works", async (_name, value) => {
    net.route = (url) => (url.endsWith("/admin/rename-project") ? json({ from: "beta", to: "gamma" }) : undefined);
    await propose(withSameName(renameProposal, value));
    expect(card().hasAttribute("aria-describedby")).toBe(false);
    expect(card().textContent).not.toContain("another project");
    await press("Execute");
    expect(card().dataset.status).toBe("done");
  });

  it("a wrong item does not hide the right one", async () => {
    await propose(withSameName(renameProposal, [{ name: "beta" }, other("zommehq")]));
    expect(notice()).toEqual([NOTICE]);
  });

  it("a name with HTML, very long or with mixed direction is only text, isolated from the sentence", async () => {
    const html = '<img src=x onerror="alert(1)">';
    const long = "n".repeat(300);
    const rtl = "\u202eaton";
    await propose(withSameName(renameProposal, [other("zommehq", html), other(long), other("zommehq", rtl)]));
    expect(card().querySelector("img")).toBeNull();
    const lines = [...card().querySelectorAll(`[id="${card().getAttribute("aria-describedby")}"] p`)].map((line) => line.textContent);
    expect(lines[0]).toContain(`“\u2068${html}\u2069”`);
    expect(lines[1]).toContain(`“\u2068${long}\u2069”`);
    expect(lines[2]).toContain(`“\u2068${rtl}\u2069” in the workspace “\u2068zommehq\u2069”`);
  });

  it.each([
    ["pt-BR", "Há outro projeto “beta” no workspace “zommehq”. Este cartão não mexe nele."],
    ["es", "Hay otro proyecto “beta” en el workspace “zommehq”. Esta tarjeta no lo modifica."],
  ] as const)("in %s", async (locale, text) => {
    await propose(withSameName(renameProposal, [other("zommehq")]));
    switchLocale(locale);
    await settle();
    expect(notice()).toEqual([text]);
  });
});
