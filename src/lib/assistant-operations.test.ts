import { afterEach, describe, expect, it, vi } from "vitest";

import type { AssistantOperationProposal, OperationValue } from "~/lib/assistant-api";
import { assistantOperations, buildRequest, parseCatalog, typedValue } from "~/lib/assistant-operations";
import {
  CATALOG,
  entry,
  mergeProposal,
  moveProposal,
  renameProposal,
} from "~/lib/assistant-operations.testkit";

const ids = (...operations: unknown[]) => parseCatalog({ operations }).map(({ id }) => id);
const one = (value: unknown) => parseCatalog({ operations: [value] })[0]!;
const scope = { project: "scratch", workspace: "default" };

type Values = Record<string, OperationValue>;
const request = (id: string, body: Values, target: Values = {}, preview = false) =>
  buildRequest(one(entry(id)), { body, target }, preview);
const without = (record: Values, key: string): Values =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the catalog the server sends", () => {
  it("takes the eleven operations of today", () => {
    expect(parseCatalog(CATALOG).map(({ id }) => id)).toEqual([
      "lint",
      "reorg",
      "compact",
      "embed",
      "forget_sweep",
      "commit",
      "approve_pending",
      "reject_pending",
      "merge_project",
      "rename_project",
      "move_project",
    ]);
  });

  it("keeps an operation whose way back it does not know", () => {
    expect(one(entry("commit", { undo: "maybe" })).undo).toBe("maybe");
  });

  it.each([
    ["fingerprint", null],
    ["fingerprint", "from"],
  ])("keeps an operation with the confirmation %j (%j), but has no request for it", (confirmation, typed_field) => {
    const { body, target } = mergeProposal;
    const operation = one(entry("merge_project", { confirmation, typed_field }));
    expect(operation.unsupported).toBe(true);
    expect(buildRequest(operation, { body, target })).toBeNull();
    expect(buildRequest(operation, { body, target }, true)).toBeNull();
    expect(one(entry("merge_project")).unsupported).toBe(false);
  });

  it("keeps a field it does not know from taking the entry away", () => {
    expect(ids(entry("commit", { icon: "disk" }))).toEqual(["commit"]);
  });

  it.each([
    ["not an object", 7],
    ["no id", entry("commit", { id: undefined })],
    ["an id that is a path", entry("commit", { id: "../commit" })],
    ["an unknown method", entry("commit", { method: "CONNECT" })],
    ["a method that only reads", entry("commit", { method: "GET" })],
    ["a lowercase method", entry("commit", { method: "post" })],
    ["no request", entry("commit", { request: null })],
    ["a field in an unknown place", entry("commit", { request: [{ argument: "message", in: "header", name: "message" }] })],
    ["a field of an argument that does not exist", entry("commit", { request: [{ argument: "text", in: "body", name: "message" }] })],
    ["a field with an argument and a fixed value", entry("commit", { request: [{ argument: "message", in: "body", name: "message", value: true }] })],
    ["a field with neither", entry("commit", { request: [{ in: "body", name: "message" }] })],
    ["a field that would change the prototype", entry("commit", { request: [{ in: "body", name: "__proto__", value: true }] })],
    ["the same field twice", entry("reorg", { request: [{ in: "body", name: "dry_run", value: false }, { in: "body", name: "dry_run", value: true }] })],
    ["a path field the path does not have", entry("commit", { request: [{ argument: "message", in: "path", name: "message" }] })],
    ["a path with a field nobody fills", entry("commit", { path: "/admin/commit/{id}" })],
    ["a preview of a field that is not sent", entry("reorg", { preview: { confirm: false } })],
    ["an empty preview", entry("reorg", { preview: {} })],
    ["no word on the way back", entry("commit", { undo: undefined })],
    ["no word on the confirmation", entry("commit", { confirmation: undefined })],
    ["a preview that is the run itself", entry("merge_project", { preview: { confirm: true } })],
    ["a preview that changes one field and repeats another", entry("compact", { id: "pack", preview: { background: true, confirm: false } })],
    ["a preview of a field the person's request fills", entry("embed", { preview: { reembed: true } })],
    ["typed without a field", entry("merge_project", { typed_field: null })],
    ["a field to type and a button", entry("commit", { typed_field: "message" })],
    ["no word on the secret", entry("commit", { secret: undefined })],
  ])("ignores an entry with %s, and only that one", (_name, broken) => {
    expect(ids(entry("lint"), broken, entry("compact"))).toEqual(["lint", "compact"]);
  });

  it.each([
    "https://evil.example/admin/commit",
    "//evil.example/admin/commit",
    "/api/v1/projects",
    "/auth/logout",
    "/administrator/commit",
    "/admin",
    "/admin/",
    "/admin/../auth/logout",
    "/admin/./commit",
    "/admin//commit",
    "/admin/commit/",
    "/admin/%2e%2e/auth",
    "/admin/commit?force=true",
    "/admin/commit#x",
    "/admin\\commit",
    "/admin/com mit",
    "/admin/commit\n",
    " /admin/commit",
    "/management/v2/pages",
    "admin/commit",
  ])("ignores the route %j", (path) => {
    expect(ids(entry("commit", { path }))).toEqual([]);
  });

  it("accepts the two roots of administration", () => {
    expect(ids(entry("commit", { path: "/management/v1/commits" }), entry("reorg"))).toEqual(["commit", "reorg"]);
  });

  it("does not choose between two entries with the same id", () => {
    expect(ids(entry("commit"), entry("lint"), entry("commit", { path: "/admin/other" }))).toEqual(["lint"]);
  });

  it.each([null, [], {}, { operations: {} }])("refuses an answer that is not a catalog: %j", (payload) => {
    expect(() => parseCatalog(payload)).toThrow();
  });

  it("asks for it with the session, and a refusal is an error", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(CATALOG)));
    vi.stubGlobal("fetch", fetchMock);
    await expect(assistantOperations()).resolves.toHaveLength(11);
    expect(fetchMock.mock.calls[0]).toEqual([
      "/api/v1/assistant/operations",
      { credentials: "include", headers: { Accept: "application/json" } },
    ]);
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: "no" }), { status: 401 }));
    await expect(assistantOperations()).rejects.toMatchObject({ status: 401 });
  });
});

describe("the request of the project operations", () => {
  const { body, target } = mergeProposal;

  it("merge sends the ids and the confirmation, and its preview only takes the confirmation back", () => {
    expect(request("merge_project", body, target)).toEqual({
      body: JSON.stringify({
        workspace: "default",
        from_project_id: "0199c1f0-0000-7000-8000-00000000000b",
        into_project_id: "0199c1f0-0000-7000-8000-00000000000a",
        confirm: true,
      }),
      method: "POST",
      url: "/admin/merge-project",
    });
    expect(JSON.parse(request("merge_project", body, target, true)!.body!)).toEqual({ ...body, confirm: false });
  });

  it("rename and move send the project by id, and have no preview", () => {
    expect(request("rename_project", renameProposal.body, renameProposal.target)).toMatchObject({
      url: "/admin/rename-project",
      body: JSON.stringify({ workspace: "default", project_id: renameProposal.body.project_id, to: "gamma" }),
    });
    expect(request("move_project", moveProposal.body, moveProposal.target)).toMatchObject({
      url: "/admin/move-project",
      body: JSON.stringify({
        from_workspace: "default",
        project_id: moveProposal.body.project_id,
        to_workspace: "archive",
        confirm: true,
      }),
    });
    expect(request("rename_project", renameProposal.body, renameProposal.target, true)).toBeNull();
  });

  it.each<[string, Values, Values]>([
    ["a field the catalog does not have", { ...body, force: true }, target],
    ["a field missing", without(body, "into_project_id"), target],
    ["another fixed value", { ...body, confirm: false }, target],
    ["a fixed value of another type", { ...body, confirm: "true" }, target],
    ["an id that is not the shown project's", { ...body, from_project_id: "other" }, target],
    ["a workspace that is not the shown one", { ...body, workspace: "other" }, target],
    ["an empty id", { ...body, from_project_id: " " }, { ...target, from_project_id: " " }],
    ["no name to type", body, without(target, "from")],
    ["an empty name to type", body, { ...target, from: "" }],
  ])("a merge with %s has no request", (_name, changed, shown) => {
    expect(request("merge_project", changed, shown)).toBeNull();
    expect(request("merge_project", changed, shown, true)).toBeNull();
  });

  it.each<[string, string, { body: Values; target: Values }]>([
    ["merge_project", "from_project_id", mergeProposal],
    ["merge_project", "into_project_id", mergeProposal],
    ["merge_project", "into", mergeProposal],
    ["merge_project", "workspace", mergeProposal],
    ["rename_project", "project_id", renameProposal],
    ["rename_project", "project", renameProposal],
    ["rename_project", "workspace", renameProposal],
    ["move_project", "project_id", moveProposal],
    ["move_project", "project", moveProposal],
    ["move_project", "workspace", moveProposal],
    ["lint", "project", { body: { ...scope, dry_run: false, no_llm: false }, target: scope }],
    ["lint", "workspace", { body: { ...scope, dry_run: false, no_llm: false }, target: scope }],
    ["forget_sweep", "project", { body: { ...scope, dry_run: false }, target: scope }],
    ["reject_pending", "project", { body: { ...scope, id: "w1", reason: "no" }, target: scope }],
  ])("%s: a card that does not show %s has no request", (id, key, { body: sent, target: shown }) => {
    expect(request(id, sent, shown), "the whole target").not.toBeNull();
    expect(request(id, sent, without(shown, key))).toBeNull();
  });

  it("a move whose card shows another workspace has no request", () => {
    expect(request("move_project", { ...moveProposal.body, from_workspace: "other" }, moveProposal.target)).toBeNull();
  });
});

describe("values that try to change the route", () => {
  const approve = (id: string, at: Values = scope) => request("approve_pending", { ...at, id }, at);

  it.each([
    "..",
    ".",
    "../../auth/logout",
    "a/../b",
    "a//b",
    "/a",
    "a/",
    "x?force=true",
    "x#y",
    "x\\..\\y",
    "%2e%2e",
    "x%2Fy",
    "x\ny",
    "",
  ])("an id %j does not reach the path", (id) => {
    expect(approve(id)).toBeNull();
  });

  it("a name with the marks of a query stays inside its own parameter", () => {
    const project = "a&project=b?x=1#y/../z";
    const { url } = approve("w1", { project, workspace: "default" })!;
    const sent = new URL(url, "http://engine");
    expect(sent.pathname).toBe("/admin/pending-writes/w1/approve");
    expect(sent.hash).toBe("");
    expect([...sent.searchParams]).toEqual([["workspace", "default"], ["project", project]]);
  });

  it("a replacement pattern in the id is only text", () => {
    expect(approve("$&$'")!.url).toContain("/admin/pending-writes/%24%26%24'/approve?");
  });

  it("limits a text by characters, as the server counts them", () => {
    const commit = (message: string) => request("commit", { message });
    expect(commit("😀".repeat(200))).not.toBeNull();
    expect(commit("😀".repeat(201))).toBeNull();
    expect(commit("   ")).toBeNull();
    const reject = (reason: string) => request("reject_pending", { ...scope, id: "w1", reason }, scope);
    expect(reject("x".repeat(500))).not.toBeNull();
    expect(reject("x".repeat(501))).toBeNull();
    expect(reject("")).not.toBeNull();
  });
});

describe("an operation that only the server knows", () => {
  const archive = one(
    entry("rename_project", {
      arguments: [
        { name: "project", type: "project_name", required: true, max_chars: 300 },
        { name: "days", type: "integer", required: false, max_chars: null },
      ],
      id: "archive_project",
      method: "PUT",
      path: "/management/v1/projects/{project}/archive",
      request: [
        { name: "project", in: "path", argument: "project" },
        { name: "days", in: "query", argument: "days" },
      ],
    }),
  );
  const proposal: Pick<AssistantOperationProposal, "body" | "target"> = {
    body: { days: 30, project: "beta" },
    target: { project: "beta" },
  };

  it("is sent as the catalog says, with no code of its own", () => {
    expect(buildRequest(archive, proposal)).toEqual({
      method: "PUT",
      url: "/management/v1/projects/beta/archive?days=30",
    });
  });

  it("the value to type is the one of the target", () => {
    const typed = one(entry("merge_project"));
    expect(typedValue(typed, mergeProposal.target)).toBe("beta");
    expect(typedValue(archive, proposal.target)).toBeNull();
  });
});
