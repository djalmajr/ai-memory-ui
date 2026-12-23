import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import {
  confirmPageProposal,
  createMyCredential,
  isManagementRouteMissing,
  myCredentials,
  myProjects,
  mySessionObservations,
  mySessions,
  purgeMySession,
  renameMyCredential,
  revokeMyCredential,
} from "~/lib/management-api";
import { ApiError } from "~/lib/api";

function response(
  data: unknown,
  init: { status?: number; text?: string; statusText?: string } = {},
): Response {
  const status = init.status ?? 200;
  return {
    ok: status < 400,
    status,
    statusText: init.statusText ?? "",
    headers: new Headers(),
    json: () => Promise.resolve(data),
    text: () => Promise.resolve(init.text ?? JSON.stringify(data)),
  } as unknown as Response;
}

let fetchMock: Mock;

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue(response({}));
  vi.stubGlobal("fetch", fetchMock);
  if (typeof document !== "undefined") {
    document.cookie = "ai_memory_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (typeof document !== "undefined") {
    document.cookie = "ai_memory_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  }
});

function lastUrl(): string {
  return fetchMock.mock.calls.at(-1)?.[0] as string;
}

function lastInit(): RequestInit {
  return (fetchMock.mock.calls.at(-1)?.[1] ?? {}) as RequestInit;
}

function headers(): Record<string, string> {
  return lastInit().headers as Record<string, string>;
}

describe("chaves próprias", () => {
  it("myCredentials lista GET /management/v1/credentials e desembrulha { credentials }", async () => {
    fetchMock.mockResolvedValueOnce(response({ credentials: [{ id: "c1", label: "laptop" }] }));
    expect(await myCredentials()).toEqual([{ id: "c1", label: "laptop" }]);
    expect(lastUrl()).toBe("/management/v1/credentials");
    expect(lastInit().method ?? "GET").toBe("GET");
  });

  it("createMyCredential envia POST com só o label e devolve id+token", async () => {
    fetchMock.mockResolvedValueOnce(response({ id: "c1", token: "aim_secret" }));
    expect(await createMyCredential("laptop")).toEqual({ id: "c1", token: "aim_secret" });
    expect(lastUrl()).toBe("/management/v1/credentials");
    expect(lastInit().method).toBe("POST");
    expect(JSON.parse(lastInit().body as string)).toEqual({ label: "laptop" });
  });

  it("renameMyCredential faz PATCH com id escapado, corpo e CSRF", async () => {
    document.cookie = "ai_memory_csrf=csrf-rename; path=/";
    fetchMock.mockResolvedValueOnce(response({ id: "a/b", label: "new-label" }));
    await expect(renameMyCredential("a/b", "new-label")).resolves.toEqual({
      id: "a/b",
      label: "new-label",
    });
    expect(lastUrl()).toBe("/management/v1/credentials/a%2Fb");
    expect(lastInit().method).toBe("PATCH");
    expect(lastInit().credentials).toBe("include");
    expect(headers()["X-CSRF-Token"]).toBe("csrf-rename");
    expect(JSON.parse(lastInit().body as string)).toEqual({ label: "new-label" });
  });

  it("revokeMyCredential faz POST em /credentials/{id}/revoke, com id escapado", async () => {
    fetchMock.mockResolvedValueOnce(response({ revoked: true }));
    await revokeMyCredential("a/b");
    expect(lastUrl()).toBe("/management/v1/credentials/a%2Fb/revoke");
    expect(lastInit().method).toBe("POST");
  });
});

describe("sessões próprias", () => {
  it("myProjects lista GET /management/v1/projects", async () => {
    fetchMock.mockResolvedValueOnce(response({ projects: [{ project_id: "p1" }] }));
    expect(await myProjects()).toEqual([{ project_id: "p1" }]);
    expect(lastUrl()).toBe("/management/v1/projects");
  });

  it("mySessions monta workspace, project e offset na query", async () => {
    fetchMock.mockResolvedValueOnce(response({ sessions: [], page_size: 50 }));
    await mySessions("ws a", "proj", 50);
    expect(lastUrl()).toBe("/management/v1/sessions?workspace=ws+a&project=proj&offset=50");
  });

  it("mySessions sem offset usa 0", async () => {
    fetchMock.mockResolvedValueOnce(response({ sessions: [], page_size: 50 }));
    await mySessions("w", "p");
    expect(lastUrl()).toBe("/management/v1/sessions?workspace=w&project=p&offset=0");
  });

  it("mySessionObservations monta a rota por id com escopo e offset", async () => {
    fetchMock.mockResolvedValueOnce(
      response({ records: [], total: 0, elided_other_scope: 0, page_size: 50 }),
    );
    await mySessionObservations("s/1", "w", "p", 100);
    expect(lastUrl()).toBe(
      "/management/v1/sessions/s%2F1/observations?workspace=w&project=p&offset=100",
    );
  });

  it("purgeMySession com dry_run manda só workspace/project/dry_run", async () => {
    fetchMock.mockResolvedValueOnce(response({ dry_run: true, observations_deleted: 3 }));
    await purgeMySession("s1", { workspace: "w", project: "p", dry_run: true });
    expect(lastUrl()).toBe("/management/v1/sessions/s1/purge");
    expect(lastInit().method).toBe("POST");
    expect(JSON.parse(lastInit().body as string)).toEqual({
      workspace: "w",
      project: "p",
      dry_run: true,
    });
  });

  it("purgeMySession com confirm manda confirm:true", async () => {
    fetchMock.mockResolvedValueOnce(response({ dry_run: false }));
    await purgeMySession("s1", { workspace: "w", project: "p", confirm: true });
    expect(JSON.parse(lastInit().body as string)).toEqual({
      workspace: "w",
      project: "p",
      confirm: true,
    });
  });
});

describe("sessão, CSRF e bearer", () => {
  it("sempre usa credentials=include e nunca Authorization", async () => {
    fetchMock.mockResolvedValueOnce(response({ credentials: [] }));
    await myCredentials();
    expect(lastInit().credentials).toBe("include");
    expect(headers().Authorization).toBeUndefined();
  });

  it("CSRF só em mutação: POST leva X-CSRF-Token, GET não", async () => {
    document.cookie = "ai_memory_csrf=csrf123; path=/";
    fetchMock.mockResolvedValueOnce(response({ credentials: [] }));
    await myCredentials();
    expect(headers()["X-CSRF-Token"]).toBeUndefined();

    fetchMock.mockResolvedValueOnce(response({ id: "c1", token: "aim_x" }));
    await createMyCredential("laptop");
    expect(headers()["X-CSRF-Token"]).toBe("csrf123");
  });
});

describe("isManagementRouteMissing (recurso desligado)", () => {
  it("404 genérico (rota ausente) conta como desligado", () => {
    expect(isManagementRouteMissing(new ApiError(404, "404 Not Found"))).toBe(true);
    expect(isManagementRouteMissing(new ApiError(404, "not found"))).toBe(true);
    expect(isManagementRouteMissing(new ApiError(405, "Method Not Allowed"))).toBe(true);
  });

  // Na raiz do domínio, o engine responde a rota desligada com a página da SPA.
  it("200 com a página do site conta como desligado, e não como JSON inválido", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response("<!doctype html><html></html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
      ),
    );
    const error = await myProjects().catch((caught: unknown) => caught);
    expect(isManagementRouteMissing(error)).toBe(true);
  });

  it("404 com error de escopo NÃO conta como desligado (vira erro comum)", () => {
    expect(isManagementRouteMissing(new ApiError(404, "project not found"))).toBe(false);
    expect(isManagementRouteMissing(new ApiError(404, "session not found"))).toBe(false);
    expect(isManagementRouteMissing(new ApiError(404, "credential not found"))).toBe(false);
  });

  it("não-404 e não-ApiError não contam como desligado", () => {
    expect(isManagementRouteMissing(new ApiError(403, "project access denied"))).toBe(false);
    expect(isManagementRouteMissing(new ApiError(500, "boom"))).toBe(false);
    expect(isManagementRouteMissing(new Error("404 Not Found"))).toBe(false);
    expect(isManagementRouteMissing(null)).toBe(false);
  });
});

describe("propostas de páginas", () => {
  const proposal = {
    id: "p1",
    action: "write_page" as const,
    workspace: "default",
    project: "scratch",
    path: "notes/x.md",
    summary: "criar",
    body: { content: "# X", create_only: true },
  };

  it("usa somente a rota fixa da ação, envia o body intacto e CSRF", async () => {
    document.cookie = "ai_memory_csrf=csrf-proposal; path=/";
    fetchMock.mockResolvedValueOnce(response({ page_id: "page-1" }));
    await confirmPageProposal(proposal);
    expect(lastUrl()).toBe("/management/v1/pages/write");
    expect(lastInit().method).toBe("POST");
    expect(lastInit().credentials).toBe("include");
    expect(headers()["X-CSRF-Token"]).toBe("csrf-proposal");
    expect(JSON.parse(lastInit().body as string)).toEqual(proposal.body);
  });

  it("mapeia patch e delete sem aceitar uma URL vinda do modelo", async () => {
    for (const [action, route] of [
      ["patch_page", "/management/v1/pages/patch"],
      ["delete_page", "/management/v1/pages/delete"],
    ] as const) {
      fetchMock.mockResolvedValueOnce(response({}));
      await confirmPageProposal({ ...proposal, action, body: { edits: [] } });
      expect(lastUrl()).toBe(route);
      expect(JSON.parse(lastInit().body as string)).toEqual({ edits: [] });
    }
  });

  it("404 decide pelo code JSON; texto livre de proxy mantém rota ausente", async () => {
    fetchMock.mockResolvedValueOnce(response({ error: "not_found" }, { status: 404 }));
    const jsonError = await confirmPageProposal(proposal).catch((error: unknown) => error);
    expect(isManagementRouteMissing(jsonError)).toBe(false);

    fetchMock.mockResolvedValueOnce(response(null, { status: 404, text: "404 page not found" }));
    const plainError = await confirmPageProposal(proposal).catch((error: unknown) => error);
    expect(isManagementRouteMissing(plainError)).toBe(true);
  });

  it("404 de texto puro mantém o comportamento antigo de sessions/credentials", async () => {
    fetchMock.mockResolvedValueOnce(response(null, { status: 404, text: "404 page not found" }));
    const credentialsError = await myCredentials().catch((reason: unknown) => reason);
    expect(isManagementRouteMissing(credentialsError)).toBe(true);

    fetchMock.mockResolvedValueOnce(response(null, { status: 404, text: "404 page not found" }));
    const sessionsError = await mySessions("default", "scratch").catch((reason: unknown) => reason);
    expect(isManagementRouteMissing(sessionsError)).toBe(true);
  });
});

describe("mapeamento de erro", () => {
  it("404 (recurso desligado) lança ApiError com status 404 e payload.error", async () => {
    fetchMock.mockResolvedValueOnce(response({ error: "not found" }, { status: 404 }));
    await expect(myCredentials()).rejects.toBeInstanceOf(ApiError);
    fetchMock.mockResolvedValueOnce(response({ error: "not found" }, { status: 404 }));
    await expect(myCredentials()).rejects.toMatchObject({ status: 404, message: "not found" });
  });

  it("409 (limite de 20) preserva a mensagem do engine", async () => {
    fetchMock.mockResolvedValueOnce(
      response({ error: "too many active credentials" }, { status: 409 }),
    );
    await expect(createMyCredential("x")).rejects.toMatchObject({
      status: 409,
      message: "too many active credentials",
    });
  });

  it("403 must_change_password preserva status e mensagem", async () => {
    fetchMock.mockResolvedValueOnce(
      response({ error: "password change required" }, { status: 403 }),
    );
    await expect(myProjects()).rejects.toMatchObject({
      status: 403,
      message: "password change required",
    });
  });

  it("texto puro (401 do host) vira a mensagem aparada", async () => {
    fetchMock.mockResolvedValueOnce(response(null, { status: 401, text: "auth required\n" }));
    await expect(myCredentials()).rejects.toMatchObject({ status: 401, message: "auth required" });
  });
});
