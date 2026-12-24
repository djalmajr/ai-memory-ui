import { describe, expect, it } from "vitest";

import {
  EMPTY_DRAFT,
  draftOf,
  isWholeMention,
  pickMention,
  textParts,
  turnMentions,
  typeDraft,
  type Mention,
  type MentionDraft,
} from "~/lib/assistant-mentions";

const project = (name: string, workspace = "acme"): Mention => ({ label: name, project: name, workspace });
const page = (label: string, inProject: string): Mention => ({
  label,
  path: "notes/overview.md",
  project: inProject,
  workspace: "acme",
});

/** O que o menu faz: guarda a escolha e escreve "@rótulo " no lugar de `typed`. */
function choose(draft: MentionDraft, mention: Mention, typed = "@"): MentionDraft {
  const text = `${draft.text}${typed}`;
  const picked = pickMention(typeDraft(draft, text), mention);
  if (picked.full) return picked;
  const next = `${draft.text}@${mention.label} `;
  return typeDraft(picked, next, next.length);
}
const write = (draft: MentionDraft, text: string, caret?: number) => typeDraft(draft, text, caret);
const where = (draft: MentionDraft) => draft.placed.map((one) => `${one.start}:${one.project}`);

describe("menções no texto da pergunta", () => {
  it("vale enquanto o texto dela está lá, e volta se o texto voltar", () => {
    const draft = choose(EMPTY_DRAFT, project("alpha"));
    expect(turnMentions(draft.placed)).toEqual([{ project: "alpha", workspace: "acme" }]);
    const cut = write(draft, "@alph ", 5);
    expect(cut.placed).toEqual([]);
    expect(where(write(cut, "@alpha ", 6))).toEqual(["0:alpha"]);
    expect(write(draft, "").placed).toEqual([]);
  });

  it("um nome digitado à mão, sem escolha, não é menção", () => {
    expect(write(EMPTY_DRAFT, "see @alpha").placed).toEqual([]);
  });

  it.each([
    ["@alpha.", true],
    ["(@alpha)", true],
    ["@alpha, and", true],
    ["@alpha-2", false],
    ["@alphabet", false],
    ["@alpha/notes", false],
    ["me@alpha", false],
  ])("%s é menção de alpha: %s", (text, expected) => {
    const known = pickMention(EMPTY_DRAFT, project("alpha"));
    expect(write(known, text).placed.length === 1).toBe(expected);
    expect(isWholeMention(text, text.indexOf("@"), known.known)).toBe(expected);
  });

  it("um rótulo que começa outro não conta junto com ele", () => {
    const both = choose(choose(EMPTY_DRAFT, project("Smart")), project("Smart City"));
    expect(where(both)).toEqual(["0:Smart", "7:Smart City"]);
    expect(where(write(both, "@Smart City ", 0))).toEqual(["0:Smart City"]);
  });

  it("duas páginas de mesmo título: cada texto segue sendo a página que era", () => {
    const both = choose(choose(EMPTY_DRAFT, page("Overview", "alpha")), page("Overview", "beta"));
    expect(where(both)).toEqual(["0:alpha", "10:beta"]);
    // Texto novo antes, entre e depois.
    expect(where(write(both, "compare @Overview @Overview ", 8))).toEqual(["8:alpha", "18:beta"]);
    expect(where(write(both, "@Overview with @Overview ", 15))).toEqual(["0:alpha", "15:beta"]);
    // O texto que sobra é igual nos dois casos; só o cursor diz qual saiu.
    expect(where(write(both, "@Overview ", 0))).toEqual(["0:beta"]);
    expect(where(write(both, "@Overview ", 10))).toEqual(["0:alpha"]);
  });

  it("citar a mesma página duas vezes manda uma só", () => {
    const twice = choose(choose(EMPTY_DRAFT, page("Overview", "alpha")), page("Overview", "alpha"));
    expect(twice.placed).toHaveLength(2);
    expect(turnMentions(twice.placed)).toEqual([
      { path: "notes/overview.md", project: "alpha", workspace: "acme" },
    ]);
  });

  it("o 11º é recusado com o texto intacto; repetir um dos dez não é", () => {
    let draft = EMPTY_DRAFT;
    for (let index = 1; index <= 10; index += 1) draft = choose(draft, project(`p${index}`));
    expect(turnMentions(draft.placed)).toHaveLength(10);
    expect(draft.full).toBe(false);
    const typed = write(draft, `${draft.text}@p1`);
    const refused = pickMention(typed, project("p11"));
    expect(refused).toEqual({ ...typed, full: true });
    expect(choose(draft, project("p3")).full).toBe(false);
    // Nem colando o texto de uma menção retirada antes.
    const swapped = choose(write(draft, draft.text.replace("@p1 ", ""), 0), project("p11"));
    expect(turnMentions(swapped.placed)).toHaveLength(10);
    const pasted = write(swapped, `${swapped.text}@p1 `);
    expect(turnMentions(pasted.placed)).toHaveLength(10);
    expect(pasted.full).toBe(true);
    expect(write(pasted, swapped.text).full).toBe(false);
  });

  it("corta o texto enviado nas menções", () => {
    const { placed, text } = write(choose(EMPTY_DRAFT, project("alpha")), "@alpha is ok?", 13);
    expect(textParts(text, placed).map((part) => [part.text, part.mention?.project])).toEqual([
      ["@alpha", "alpha"],
      [" is ok?", undefined],
    ]);
    expect(textParts("plain")).toEqual([{ text: "plain" }]);
    expect(draftOf(text, placed).placed).toEqual(placed);
  });
});
