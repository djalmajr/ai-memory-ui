import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { mySessions } from "~/lib/management-api";
import { filterProjects, projectScope } from "./my-sessions";
import type { MyProject } from "~/lib/management-api";

// O engine resolve o escopo por nome (`workspace_name`/`project_name`, que
// lookup_existing_scope_guarded recebe); os ids servem só de chave do
// seletor. Com ids na URL o engine responde 404 "project not found".
const PROJECT: MyProject = {
  workspace_id: "01a27b73-0000-7000-8000-000000000001",
  workspace_name: "centralit",
  project_id: "01a27b75-0000-7000-8000-000000000002",
  project_name: "agility-v2",
  page_count: 0,
  session_count: 0,
  observation_count: 0,
  open_session_count: 0,
  last_updated: "",
  last_activity: "",
};

let fetchMock: Mock;

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    statusText: "",
    headers: new Headers(),
    json: () => Promise.resolve({ sessions: [], page_size: 50 }),
    text: () => Promise.resolve(JSON.stringify({ sessions: [], page_size: 50 })),
  } as unknown as Response);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("escopo de Minhas sessões", () => {
  it("resolve a chave do seletor para os NOMES do projeto, não os ids", () => {
    const key = JSON.stringify([PROJECT.workspace_id, PROJECT.project_id]);
    expect(projectScope([PROJECT], key)).toEqual({
      workspace: "centralit",
      project: "agility-v2",
    });
  });

  it("monta a URL de sessões com os nomes (workspace=centralit&project=agility-v2)", async () => {
    const key = JSON.stringify([PROJECT.workspace_id, PROJECT.project_id]);
    const scope = projectScope([PROJECT], key);
    expect(scope).not.toBeNull();
    await mySessions(scope!.workspace, scope!.project, 0);
    const url = fetchMock.mock.calls.at(-1)?.[0] as string;
    expect(url).toBe("/management/v1/sessions?workspace=centralit&project=agility-v2&offset=0");
    expect(url).not.toContain(PROJECT.workspace_id);
    expect(url).not.toContain(PROJECT.project_id);
  });

  it("filtro vazio devolve todos os projetos", () => {
    expect(filterProjects([PROJECT], "")).toEqual([PROJECT]);
    expect(filterProjects([PROJECT], "   ")).toEqual([PROJECT]);
  });

  it("filtro acerta por workspace e por projeto, sem diferenciar maiúsculas", () => {
    const other: MyProject = {
      ...PROJECT,
      workspace_name: "labs",
      workspace_id: "01a27b73-0000-7000-8000-000000000099",
      project_name: "beta",
      project_id: "01a27b75-0000-7000-8000-000000000098",
    };
    const projects = [PROJECT, other];
    expect(filterProjects(projects, "CENTRALIT")).toEqual([PROJECT]);
    expect(filterProjects(projects, "centralit")).toEqual([PROJECT]);
    expect(filterProjects(projects, "Agility-V2")).toEqual([PROJECT]);
    expect(filterProjects(projects, "labs")).toEqual([other]);
    expect(filterProjects(projects, "BETA")).toEqual([other]);
    expect(filterProjects(projects, "não-existe")).toEqual([]);
  });

  it("chave vazia ou desconhecida não resolve escopo", () => {
    expect(projectScope([PROJECT], null)).toBeNull();
    expect(projectScope([PROJECT], JSON.stringify(["outro-ws", "outro-proj"]))).toBeNull();
    expect(projectScope([], JSON.stringify([PROJECT.workspace_id, PROJECT.project_id]))).toBeNull();
  });
});
