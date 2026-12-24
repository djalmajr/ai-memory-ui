import { describe, expect, it } from "vitest";

import {
  EMPTY_DRAFT,
  draftOf,
  isWholeMention,
  mentionCut,
  pickMention,
  textParts,
  turnMentions,
  typeDraft,
  wordReach,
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
  const picked = pickMention(typeDraft(draft, text), mention, draft.text.length);
  if (picked.full) return picked;
  const next = `${draft.text}@${picked.picked!.label} `;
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
    const known = pickMention(EMPTY_DRAFT, project("alpha"), 0);
    expect(write(known, text).placed.length === 1).toBe(expected);
    expect(isWholeMention(text, text.indexOf("@"), known.known)).toBe(expected);
  });

  it("um rótulo que começa outro não conta junto com ele", () => {
    const both = choose(choose(EMPTY_DRAFT, project("Smart")), project("Smart City"));
    expect(where(both)).toEqual(["0:Smart", "7:Smart City"]);
    expect(where(write(both, "@Smart City ", 0))).toEqual(["0:Smart City"]);
  });

  it("o rótulo longo escolhido antes do curto também não se confunde com ele", () => {
    const both = choose(choose(EMPTY_DRAFT, project("Smart City")), project("Smart"));
    expect(where(both)).toEqual(["0:Smart City", "12:Smart"]);
    const retyped = write(write(both, ""), both.text);
    expect(where(retyped)).toEqual(["0:Smart City", "12:Smart"]);
  });

  it("uma menção não tocada não vira a de rótulo mais longo pelo que se digita depois", () => {
    const web = page("app web", "site");
    const erased = write(choose(EMPTY_DRAFT, web), "");
    const app = choose(erased, project("app"));
    expect(app.text).toBe("@app ");
    let typed = app;
    for (const letter of "web is") typed = write(typed, typed.text + letter);
    expect(typed.text).toBe("@app web is");
    expect(where(typed)).toEqual(["0:app"]);
    // Escolhido com "web" já escrito à frente: vale a escolha, não o texto.
    const ahead = write(erased, "@ web", 1);
    expect(where(write(pickMention(ahead, project("app"), 0), "@app web", 4))).toEqual(["0:app"]);
    // Escolher o longo sobre o curto já digitado troca de fato.
    const short = write(app, "@app @app");
    expect(where(short)).toEqual(["0:app", "5:app"]);
    expect(where(write(pickMention(short, web, 5), "@app @app web "))).toEqual(["0:app", "5:site"]);
  });

  it("a que perdeu uma letra não vira a de rótulo mais curto", () => {
    const both = choose(choose(EMPTY_DRAFT, page("Overview", "alpha")), page("Overview", "beta"));
    const broken = write(both, "@Overview @Overview (bet) ", 24);
    expect(where(broken)).toEqual(["0:alpha"]);
    expect(where(write(broken, `${broken.text}ok`))).toEqual(["0:alpha"]);
    expect(where(write(broken, both.text, 25))).toEqual(["0:alpha", "10:beta"]);
  });

  describe("um rótulo cortado que vira outro volta a ser o que era", () => {
    const both = choose(choose(EMPTY_DRAFT, page("Overview", "alpha")), page("Overview", "beta"));
    const want = ["0:alpha", "10:beta"];

    it.each([
      ["no campo", both],
      ["na edição da pergunta", draftOf(both.text, both.placed)],
    ])("apagar o projeto do rótulo e desfazer, %s", (_where, draft) => {
      const cut = write(draft, "@Overview @Overview ", 20);
      expect(where(cut)).toEqual(["0:alpha", "10:alpha"]);
      expect(where(write(cut, both.text))).toEqual(want);
    });

    it("apagar o projeto letra a letra e redigitar", () => {
      let draft = both;
      for (let end = both.text.length - 1; end >= 20; end -= 1) draft = write(draft, both.text.slice(0, end));
      for (let end = 21; end <= both.text.length; end += 1) draft = write(draft, both.text.slice(0, end));
      expect(where(draft)).toEqual(want);
    });

    it("colar as duas em outra ordem, ou juntar o projeto à primeira", () => {
      expect(where(write(both, "@Overview (beta) @Overview "))).toEqual(["0:beta", "17:alpha"]);
      expect(where(write(both, "@Overview (beta) ", 9))).toEqual(["0:beta"]);
    });

    it("sem projeto no rótulo: apagar o fim do longo e desfazer", () => {
      const draft = choose(choose(EMPTY_DRAFT, project("app")), page("app web", "site"));
      const cut = write(draft, "@app @app", 9);
      expect(where(cut)).toEqual(["0:app", "5:app"]);
      expect(where(write(cut, draft.text))).toEqual(["0:app", "5:site"]);
    });
  });

  it("um caractere que continuava o nome, apagado, devolve a menção", () => {
    const dotted = write(write(choose(EMPTY_DRAFT, project("alpha")), "@alpha."), "@alpha.b");
    expect(dotted.placed).toEqual([]);
    expect(where(write(dotted, "@alpha."))).toEqual(["0:alpha"]);
  });

  it("rótulo que já é de outro item ganha projeto, workspace/projeto e caminho, nessa ordem", () => {
    const at = (inProject: string, workspace: string, path?: string): Mention => ({
      label: "Overview", project: inProject, workspace, ...(path !== undefined && { path }),
    });
    const items = [
      at("alpha", "acme", "a.md"),
      at("beta", "acme", "a.md"),
      at("beta", "other", "a.md"),
      at("beta", "other", "b.md"),
      at("beta", "acme", "b.md"),
      at("beta", "third", "b.md"),
      at("beta", "third", "c.md"),
      at("beta", "third", "d.md"),
      at("beta", "fourth", "b.md"),
      at("beta", "fourth", "a.md"),
      at("beta", "fourth", "d.md"),
    ];
    const labels: string[] = [];
    let draft = EMPTY_DRAFT;
    for (const item of items) {
      draft = pickMention(draft, item, 0);
      labels.push(draft.picked!.label);
    }
    expect(labels).toEqual([
      "Overview",
      "Overview (beta)",
      "Overview (other/beta)",
      "Overview (b.md)",
      "Overview (acme/beta)",
      "Overview (third/beta)",
      "Overview (c.md)",
      "Overview (d.md)",
      "Overview (fourth/beta)",
      "Overview (a.md)",
      "Overview (fourth/beta/d.md)",
    ]);
    // Escolher de novo um deles repete o rótulo dele.
    expect(pickMention(draft, items[2]!, 0).picked!.label).toBe("Overview (other/beta)");
    // Um projeto não tem caminho: sobrando só repetidos, o número separa.
    expect(pickMention(draft, at("beta", "other"), 0).picked!.label).toBe("Overview (other/beta) 2");
  });

  it("projeto e página de mesmo rótulo não se confundem", () => {
    const both = choose(choose(EMPTY_DRAFT, project("alpha")), page("alpha", "beta"));
    expect(both.text).toBe("@alpha @alpha (beta) ");
    expect(turnMentions(write(write(both, ""), both.text).placed)).toEqual([
      { project: "alpha", workspace: "acme" },
      { path: "notes/overview.md", project: "beta", workspace: "acme" },
    ]);
  });

  it("duas páginas de mesmo título: o texto sozinho diz qual é cada uma", () => {
    const both = choose(choose(EMPTY_DRAFT, page("Overview", "alpha")), page("Overview", "beta"));
    expect(both.text).toBe("@Overview @Overview (beta) ");
    expect(where(both)).toEqual(["0:alpha", "10:beta"]);
    expect(where(write(both, "compare @Overview @Overview (beta) ", 8))).toEqual(["8:alpha", "18:beta"]);
    // Apagar e desfazer, recortar e colar em outra ordem, corrigir uma letra de cada.
    const empty = write(both, "", 0);
    expect(empty.placed).toEqual([]);
    expect(where(write(empty, both.text))).toEqual(["0:alpha", "10:beta"]);
    expect(where(write(empty, "@Overview (beta) @Overview "))).toEqual(["0:beta", "17:alpha"]);
    const first = write(both, "@Overvie @Overview (beta) ", 8);
    expect(where(first)).toEqual(["9:beta"]);
    expect(where(write(first, both.text, 9))).toEqual(["0:alpha", "10:beta"]);
    const second = write(both, "@Overview @Overvie (beta) ", 18);
    expect(where(second)).toEqual(["0:alpha"]);
    expect(where(write(second, both.text, 19))).toEqual(["0:alpha", "10:beta"]);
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
    const refused = pickMention(typed, project("p11"), draft.text.length);
    expect(refused).toEqual({ ...typed, full: true });
    expect(choose(draft, project("p3")).full).toBe(false);
    // Nem colando o texto de uma menção retirada antes.
    const swapped = choose(write(draft, draft.text.replace("@p1 ", ""), 0), project("p11"));
    expect(turnMentions(swapped.placed)).toHaveLength(10);
    const pasted = write(swapped, `${swapped.text}@p1 `);
    expect(turnMentions(pasted.placed)).toHaveLength(10);
    expect(pasted.full).toBe(true);
    expect(write(pasted, swapped.text).full).toBe(false);
    // Aberto um lugar, a que estava escrita além do teto passa a valer.
    const room = write(pasted, pasted.text.replace("@p2 ", ""), 0);
    expect(room.full).toBe(false);
    expect(room.placed.at(-1)!.project).toBe("p1");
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

describe("apagar junto de uma menção", () => {
  // "a @one @two (x)@one": as duas últimas estão coladas.
  const placed = [
    { ...project("one"), start: 2 },
    { ...project("two (x)"), start: 7 },
    { ...project("one"), start: 15 },
  ];
  it.each([
    ["Backspace no fim", 6, 5, { end: 6, start: 2 }],
    ["Delete no começo", 2, 3, { end: 6, start: 2 }],
    ["Backspace entre duas coladas", 15, 14, { end: 15, start: 7 }],
    ["Delete entre duas coladas", 15, 16, { end: 19, start: 15 }],
    ["Backspace depois do espaço", 7, 6, undefined],
    ["Delete antes do espaço", 1, 2, undefined],
    ["no meio do rótulo", 4, 3, undefined],
    ["no meio do rótulo, alcançando a vizinha", 17, 14, undefined],
    ["palavra que entra no rótulo", 7, 3, { end: 7, start: 2 }],
    ["palavra que para antes dele", 7, 6, undefined],
    ["palavra que passa dele", 1, 8, { end: 15, start: 1 }],
  ])("%s", (_name, caret, reach, cut) => {
    expect(mentionCut(placed, caret, reach)).toEqual(cut);
  });

  it.each([
    ["see @one", 8, true, 7],
    ["see @one, ", 10, true, 7],
    ["see @one 😀", 11, true, 10],
    ["see @one", 4, false, 6],
    ["see  @one", 3, false, 7],
    ["see (@one", 3, false, 7],
    // Para na pontuação que vem antes de outro espaço.
    ["see, @one", 3, false, 5],
    // Lista e parêntese depois dela: só o marcador sai.
    ["see @one\n- ", 11, true, 8],
    ["see @one, (", 11, true, 9],
    ["see @one (", 10, true, 7],
    // Colada ao fim da palavra que sai.
    ["see:@one", 0, false, 6],
    ["see @one", 0, false, 4],
  ])("no Firefox, por palavra, em %j a partir de %i (para trás: %s), chega a %i", (text, caret, back, reach) => {
    expect(wordReach(text, caret, back)).toBe(reach);
  });
});
