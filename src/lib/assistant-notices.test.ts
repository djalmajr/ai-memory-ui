import { beforeAll, describe, expect, it } from "vitest";

import { noticeQuestion, parseNotices } from "~/lib/assistant-notices";
import { switchLocale } from "~/lib/i18n";
import { noticeText } from "~/lib/notice-text";
import type { Locale } from "~/lib/i18n";

const valid = {
  count: 2,
  id: "a",
  kind: "waiting_messages",
  operation: null,
  params: { days: 7 },
  project: "alpha",
  severity: "warning",
  since: null,
  workspace: "default",
};
const parse = (over: Record<string, unknown>) => parseNotices({ more: 0, notices: [{ ...valid, ...over }] }).notices[0];
const plain = (name: string) => name;

beforeAll(() => switchLocale("en"));

describe("parseNotices", () => {
  it.each([
    ["no id", { id: "" }],
    ["a numeric id", { id: 3 }],
    ["an unknown severity", { severity: "fatal" }],
    ["a negative count", { count: -1 }],
    ["a count in text", { count: "2" }],
    ["params that are a list", { params: [] }],
    ["a project without its workspace", { workspace: null }],
    ["an object as a name", { project: {} }],
    ["a date that is not one", { since: "yesterday" }],
    ["an operation without id", { operation: { arguments: {} } }],
    ["no operation field", { operation: undefined }],
  ])("leaves out an item with %s, and keeps the next one", (_name, over) => {
    const list = parseNotices({ more: 0, notices: [{ ...valid, ...over }, null, { ...valid, id: "good" }] });
    expect(list.notices.map(({ id }) => id)).toEqual(["good"]);
  });

  it("keeps the first of two with one id, and the server's order inside a severity", () => {
    const notices = [
      { ...valid, id: "w2" },
      { ...valid, id: "w1" },
      { ...valid, id: "w2", count: 9 },
      { ...valid, id: "e", severity: "error" },
    ];
    expect(parseNotices({ more: 0, notices }).notices.map(({ count, id }) => [id, count])).toEqual([["e", 2], ["w2", 2], ["w1", 2]]);
  });

  it.each([null, [], "x", { notices: {} }])("an answer that is not the contract is an empty list: %j", (value) => {
    expect(parseNotices(value)).toEqual({ complete: false, more: 0, notices: [] });
  });

  it.each<[string, unknown, boolean]>([
    ["everything", { more: 0, notices: [valid] }, true],
    ["nothing to tell", { more: 0, notices: [] }, true],
    ["the same one twice", { more: 0, notices: [valid, valid] }, true],
    ["some left out", { more: 1, notices: [valid] }, false],
    ["no `more`", { notices: [valid] }, false],
    ["a source that failed", { more: 0, notices: [valid, { ...valid, id: "s", kind: "source_unavailable" }] }, false],
    ["an item out of the contract", { more: 0, notices: [{ ...valid, id: "x", severity: "fatal" }, valid] }, false],
  ])("knows whether the list is complete: %s", (_name, value, complete) => {
    expect(parseNotices(value).complete).toBe(complete);
  });
});

const KINDS: Array<[string, number, Record<string, unknown>, string]> = [
  ["model_provider", 1, { http_status: 503, model: "gpt", provider: "p" }, "The model gpt failed on its last call. The provider answered with error 503."],
  ["model_provider", 1, { http_status: null, model: "gpt", provider: "p" }, "The model gpt failed on its last call."],
  ["embedding_provider", 1, { http_status: null, model: "emb" }, "The model for search by meaning, emb, failed on its last call."],
  ["low_disk", 1, { free_bytes: 1024, total_bytes: 2048 }, "The server's disk is almost full: 1.0 KB left of 2.0 KB."],
  ["failed_summaries", 2, { days: 7 }, "2 session summaries failed over 7 days."],
  ["failed_summaries", 1, { days: 1 }, "1 session summary failed over 1 day."],
  ["missing_embeddings", 1000, { at_least: true, failed: 0 }, "At least 1,000 pages are missing from search by meaning."],
  ["missing_embeddings", 3, { at_least: false, failed: 0 }, "3 pages are missing from search by meaning."],
  ["reclaimable_space", 1, { database_bytes: 2048, reclaimable_bytes: 1024 }, "The database takes 2.0 KB, and 1.0 KB can be freed."],
  ["shared_project_name", 2, { name: "x", projects: ["x", "y"] }, "2 projects answer to the same name: x and y."],
  ["shared_project_name", 5, { name: "x", projects: ["a", "b", "c", "d", "e"] }, "5 projects answer to the same name: a, b, c, and 2 more."],
  ["waiting_messages", 1, { days: 7 }, "1 message has been waiting for more than 7 days."],
  ["waiting_handoffs", 4, { days: 7 }, "4 handoffs have been waiting for more than 7 days."],
  ["waiting_proposals", 2, { days: 14 }, "2 proposals have been waiting for a decision for more than 14 days."],
  ["lint_warnings", 2, { findings: 5 }, "The last lint found 2 problems in the pages."],
  ["source_unavailable", 1, { source: "low_disk" }, "The server could not check the disk space. Some notice may be missing."],
  ["source_unavailable", 1, { source: "new_source" }, "The server found 1 thing that needs attention."],
  ["shared_project_name", 2, {}, "The server found 2 things that need attention."],
  ["kind_of_the_future", 4, {}, "The server found 4 things that need attention."],
];

describe("noticeText", () => {
  it.each(KINDS)("%s with %i", (kind, count, params, expected) => {
    expect(noticeText({ count, kind, params }, plain)).toBe(expected);
  });

  it.each(["pt-BR", "es"] as Locale[])("every kind has its own sentence in %s", (locale) => {
    const inEnglish = KINDS.map(([kind, count, params]) => noticeText({ count, kind, params }, plain));
    switchLocale(locale);
    try {
      KINDS.forEach(([kind, count, params], at) => {
        const said = noticeText({ count, kind, params }, plain);
        expect(said).not.toBe(inEnglish[at]);
        expect(said).not.toMatch(/undefined|assistant_notice/);
      });
    } finally {
      switchLocale("en");
    }
  });
});

describe("noticeQuestion", () => {
  it("asks for the operation by its title, never by its id nor arguments", () => {
    const { text } = noticeQuestion(
      parse({ kind: "missing_embeddings", operation: { arguments: { all_projects: true }, id: "embed" }, params: {}, project: null, workspace: null }),
      true,
    );
    expect(text).toBe("2 pages are missing from search by meaning. Resolve it with the operation “Embed project”.");
  });

  it("cites up to ten projects, and says how many are left", () => {
    const projects = Array.from({ length: 12 }, (_, at) => `p${at}`);
    const { mentions, text } = noticeQuestion(parse({ kind: "shared_project_name", params: { projects }, project: null }), true);
    expect(mentions.map(({ project }) => project)).toEqual(projects.slice(0, 10));
    expect(text).toContain("@p9, and 2 more of the workspace default");
  });

  it("isolates a name of mixed direction and shortens a very long one, and the mention keeps the whole name", () => {
    const long = "x".repeat(5_000);
    const hebrew = "\u05d0\u05d1\u202e-api";
    const { mentions, text } = noticeQuestion(parse({ kind: "shared_project_name", params: { projects: [hebrew, long] }, project: null }), true);
    expect(mentions.map(({ project }) => project)).toEqual([hebrew, long]);
    expect(text).toContain(`\u2068@${hebrew}\u2069`);
    expect(text.length).toBeLessThan(500);
    for (const { label, start } of mentions) expect(text.slice(start, start + label.length + 1)).toBe(`@${label}`);
  });

  const long = "x".repeat(200);
  it.each<[string, string[], string[]]>([
    ["one name inside the other", ["api", "api and"], ["@api", "@api and"]],
    ["the longer one first", ["api and", "api"], ["@api and", "@api"]],
    ["the same first 200 characters", [`${long}1`, `${long}2`], [`@${long}…`, `@${long}…`]],
    ["the same name but for spaces", ["a  b", "a b"], ["@a b", "@a b"]],
    ["only spaces", [" ", "b"], ["@“ ”", "@b"]],
    ["another mention inside", ["x", "y @x"], ["@x", "@y @x"]],
    ["the marks of a slot", ["\ue0001\ue001", "b"], ["@\ue0001\ue001", "@b"]],
    ["a letter glued after it", ["a", "b."], ["@a", "@b."]],
  ])("each project is its own mention, in its own place: %s", (_name, projects, written) => {
    const { mentions, text } = noticeQuestion(parse({ kind: "shared_project_name", params: { projects }, project: null }), true);
    expect(mentions.map(({ project }) => project)).toEqual(projects);
    expect(mentions.map(({ label, start }) => text.slice(start, start + label.length + 1))).toEqual(written);
    const [first, second] = mentions;
    expect(second.start).toBeGreaterThanOrEqual(first.start + first.label.length + 1);
    expect(text).toMatch(/^The projects @[^]* of the workspace default answer to the same name\./);
  });

  it("the project of a notice is a mention, and a name in its sentence is not", () => {
    const { mentions, text } = noticeQuestion(parse({ kind: "model_provider", params: { model: "alpha" } }), true);
    expect(text).toMatch(/^In the project @alpha of the workspace default: The model alpha failed/);
    expect(mentions).toEqual([{ label: "alpha", project: "alpha", start: "In the project ".length, workspace: "default" }]);
  });
});
