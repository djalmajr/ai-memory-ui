import { createRoot, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AssistantNotice } from "~/lib/assistant-notices";
import { applyServerIdentity, type AuthMe } from "~/lib/auth";
import { createDistinctProjects, type DistinctProjects } from "~/lib/distinct-projects";
import { queryClient } from "~/lib/query-client";

// Hoje o Shell refaz o sino quando a pessoa muda. Aqui o mesmo controlador continua vivo:
// nada do que é de uma pessoa pode depender disso para não chegar à outra.

const person = (username: string): AuthMe => ({
  capabilities: { admin: true, normal_read: true, normal_write: true, user_management: true },
  must_change_password: false,
  name: username,
  role: "root",
  username,
  via: "session",
});
const notice: AssistantNotice = {
  count: 2,
  id: "same",
  kind: "shared_project_name",
  operation: null,
  params: { project_ids: ["a", "b"], projects: ["acme-api", "beta-api"] },
  project: null,
  severity: "warning",
  since: null,
  workspace: "default",
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" }, status });
const gate = () => {
  let answer!: (response: Response) => void;
  const waits = new Promise<Response>((resolve) => (answer = resolve));
  return { answer, waits };
};

let me: AuthMe;
let posts: number;
let onPost: () => Promise<Response> | Response;
let onProjects: () => Promise<Response> | Response;
let distinct: DistinctProjects;
let dispose: () => void;

const become = (next: AuthMe) => {
  me = next;
  applyServerIdentity(next);
  flush();
};

beforeEach(() => {
  posts = 0;
  onPost = () => json({ changed: 1 });
  onProjects = () => json([{ project_id: "a", workspace_id: "ws-1" }]);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/me")) return json(me);
      if (url.includes("/projects?")) return onProjects();
      if (init?.method === "POST") {
        posts += 1;
        return onPost();
      }
      return json({ decisions: [{ decided_at: "2026-12-26T15:04:05Z", decided_by: null, project_ids: ["x", "y"], projects: ["x", "y"], workspace: "w", workspace_id: "w" }] });
    }),
  );
  become(person("ana"));
  createRoot((end) => {
    dispose = end;
    distinct = createDistinctProjects(queryClient, () => true);
  });
});
afterEach(() => {
  dispose();
  applyServerIdentity(null);
  queryClient.clear();
  vi.unstubAllGlobals();
});

describe("another person, with the same controller", () => {
  it("[concurrency] signs in before the POST: it is never sent", async () => {
    const { answer, waits } = gate();
    onProjects = () => waits;
    const marked = distinct.mark(notice, []);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/projects?"), expect.anything()));
    become(person("bia"));
    answer(json([{ project_id: "a", workspace_id: "ws-1" }]));
    expect(await marked).toBeNull();
    expect(posts).toBe(0);
  });

  it("[concurrency] signs in during the POST: no result, no line, no decisions and no lock are left for them", async () => {
    await distinct.load();
    const { answer, waits } = gate();
    onPost = () => waits;
    const marked = distinct.mark(notice, []);
    await vi.waitFor(() => expect(posts).toBe(1));
    flush();
    expect(distinct.entries().get("same")?.busy).toBe(true);
    expect(distinct.decisions()).toHaveLength(1);
    become(person("bia"));
    expect(distinct.entries().size).toBe(0);
    expect(distinct.decisions()).toEqual([]);

    onPost = () => json({ changed: 1 });
    expect(await distinct.mark(notice, [])).toBe("ok");
    answer(json({ code: "unavailable", error: "file" }, 503));
    expect(await marked).toBeNull();
    flush();
    expect(distinct.entries().get("same")).toMatchObject({ busy: false, done: true, problem: null });
  });
});
