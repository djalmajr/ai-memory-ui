import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";
import { z } from "zod";

import { seededCredentials } from "./helpers";

// Contrato engine↔SPA: cada teste chama um endpoint do engine que a SPA
// consome nas telas cobertas por jornada (`docs/e2e/coverage.md`) e valida o
// corpo com `toMatchSchema` (node_modules/e2e/docs/api-testing.mdx). O schema
// de cada teste é escrito a partir do tipo TypeScript que a SPA espera
// (cítado no comentário do schema), não da resposta observada: o teste prova
// que o engine cumpre o que a SPA lê. Divergência do engine não se corrige
// em `src/`: registra-se no relatório e o teste fica pulado, com o motivo.
//
// Autenticação: as rotas abaixo exigem a sessão humana que a SPA usa
// (`credentials: "include"` em `src/lib/scope-api.ts`, `src/lib/admin-api.ts`
// e `src/lib/management-api.ts`); o fixture `request` não envia cookies do
// browser, então cada teste lê as cookies da sessão salva e as envia no
// header `cookie` — o mesmo caminho do browser (node_modules/e2e/docs/
// api-testing.mdx, "Signed-in requests"). GET não precisa de CSRF.
//
// As URLs montam a origem a partir de `app.baseUrl` (o alvo sob teste):
// quando `app.url` tem caminho (o SPA vive em `/web`), o caminho absoluto
// começa na origem — `/api/v1`, `/admin` e `/management` penduram na raiz do
// base path, como em `src/lib/base-path.ts` (`API_ROOT`) e
// `src/lib/admin-api.ts:28-48`.

const WorkspaceSummarySchema = z.object({
  // `src/lib/types.ts` WorkspaceSummary.
  workspace_name: z.string(),
  project_count: z.number(),
  page_count: z.number(),
  last_updated: z.string().nullable(),
  current: z.boolean().optional(),
});

const GraphResponseSchema = z.object({
  // `src/lib/types.ts` GraphResponse/CrossProjectEdge (GET /api/v1/graph).
  edges: z.array(
    z.object({
      from_workspace: z.string(),
      from_project: z.string(),
      from_path: z.string(),
      to_workspace: z.string(),
      to_project: z.string(),
      to_path: z.string(),
    }),
  ),
});

const SessionSummarySchema = z.object({
  // `src/lib/scope-api.ts` SessionSummary. Timestamps RFC3339; identidades
  // são chaves `user:…`/`oidc:…` (string ou null).
  session_id: z.string(),
  cwd: z.string().nullable(),
  agent_kind: z.string(),
  started_at: z.string(),
  ended_at: z.string().nullable(),
  observation_count: z.number(),
  actor_user: z.string().nullable(),
});

const SessionListResponseSchema = z.object({
  // `src/lib/scope-api.ts` SessionListResponse.
  sessions: z.array(SessionSummarySchema),
});

const ObservationRecordSchema = z.object({
  // `src/lib/scope-api.ts` ObservationRecord.
  id: z.string(),
  session_id: z.string(),
  kind: z.string(),
  title: z.string(),
  body: z.string(),
  importance: z.number(),
  created_at: z.string(),
  extension: z.string().nullable(),
  source_event: z.string().nullable(),
});

const SessionObservationsResponseSchema = z.object({
  // `src/lib/scope-api.ts` SessionObservationsResponse.
  session: SessionSummarySchema,
  observations: z.array(ObservationRecordSchema),
  total: z.number(),
  offset: z.number(),
  limit: z.number(),
  order: z.enum(["asc", "desc"]),
  elided_other_scope: z.number(),
  body_max_chars: z.number(),
});

const ApiHandoffEntrySchema = z.object({
  // `src/lib/scope-api.ts` ApiHandoffEntry; campos com `?` são omitidos pelo
  // servidor (`skip_serializing_if`), nunca null.
  id: z.string(),
  agent: z.string(),
  at: z.string(),
  state: z.string(),
  summary: z.string().optional(),
  open_questions: z.array(z.string()).optional(),
  next_steps: z.array(z.string()).optional(),
  redacted: z.boolean(),
  files_touched: z.array(z.string()),
  cwd: z.string().optional(),
  owner: z.string().optional(),
  accepted_by: z.string().optional(),
  accepted_at: z.string().optional(),
});

const HandoffListResponseSchema = z.object({
  // `src/lib/scope-api.ts` HandoffListResponse.
  handoffs: z.array(ApiHandoffEntrySchema),
});

const AdminUserSchema = z.object({
  // `src/lib/admin-types.ts` AdminUser (GET /admin/users).
  id: z.string(),
  username: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  role: z.enum(["root", "user"]),
  must_change_password: z.boolean(),
  has_password: z.boolean(),
  disabled_at: z.number().nullable(),
  created_at: z.number(),
  last_used_at: z.number().nullish(),
  last_seen_at: z.number().nullish(),
});

const MyCredentialSchema = z.object({
  // `src/lib/management-api.ts` MyCredential (GET /management/v1/credentials).
  id: z.string(),
  user_id: z.string(),
  label: z.string(),
  preview: z.string().nullish(),
  created_at: z.number(),
  last_used_at: z.number().nullish(),
  expires_at: z.number().nullish(),
  revoked_at: z.number().nullish(),
});

const MySessionSummarySchema = z.object({
  // `src/lib/management-api.ts` MySessionSummary.
  session_id: z.string(),
  cwd: z.string().nullable(),
  agent_kind: z.string(),
  started_at: z.string(),
  ended_at: z.string().nullable(),
  observation_count: z.number(),
  actor_user: z.string().nullable(),
  consolidation: z.unknown().optional(),
  usage: z.unknown().optional(),
});

const MySessionsResponseSchema = z.object({
  // `src/lib/management-api.ts` MySessionsResponse.
  sessions: z.array(MySessionSummarySchema),
  page_size: z.number(),
});

/** Cookies que o browser enviaria à URL, no header `cookie` (padrão da doc). */
function cookieHeader(cookies: ReadonlyArray<{ name: string; value: string }>): string {
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

describe("contract", { session: "root" }, () => {
  test("contract: GET /api/v1/workspaces returns the WorkspaceSummary list the SPA reads", async ({
    app,
    browser,
    request,
  }) => {
    await app.open();
    const url = `${new URL(app.baseUrl ?? "").origin}/api/v1/workspaces`;
    const response = await request.get(url, {
      headers: { cookie: cookieHeader(await browser.cookies(url)) },
    });
    expect(response).toBeOK();
    const workspaces = expect(await response.json()).toMatchSchema(z.array(WorkspaceSummarySchema));
    expect(workspaces.length).toBeGreaterThan(0);
  });

  test("contract: GET /api/v1/graph returns the GraphResponse the SPA reads", async ({
    app,
    browser,
    request,
  }) => {
    await app.open();
    const url = `${new URL(app.baseUrl ?? "").origin}/api/v1/graph`;
    const response = await request.get(url, {
      headers: { cookie: cookieHeader(await browser.cookies(url)) },
    });
    expect(response).toBeOK();
    // O seed cria a ligação entre projetos (`notes/e2e-link.md` →
    // `e2e-other`): a lista não pode ser vazia no engine semeado.
    const graph = expect(await response.json()).toMatchSchema(GraphResponseSchema);
    expect(graph.edges.length).toBeGreaterThan(0);
  });

  test("contract: GET scope sessions returns the SessionListResponse the SPA reads", async ({
    app,
    browser,
    request,
  }) => {
    const seeded = seededCredentials();
    await app.open();
    const url =
      `${new URL(app.baseUrl ?? "").origin}/api/v1/workspaces/${encodeURIComponent(seeded.workspace)}` +
      `/projects/${encodeURIComponent(seeded.project)}/sessions?limit=100&offset=0&include_open=true`;
    const response = await request.get(url, {
      headers: { cookie: cookieHeader(await browser.cookies(url)) },
    });
    expect(response).toBeOK();
    const body = expect(await response.json()).toMatchSchema(SessionListResponseSchema);
    // O seed cria sessões via hook e espera o handoff aberto: a lista não
    // pode ser vazia no engine semeado.
    expect(body.sessions.length).toBeGreaterThan(0);
  });

  test("contract: GET scope observations returns the SessionObservationsResponse the SPA reads", async ({
    app,
    browser,
    request,
  }) => {
    const seeded = seededCredentials();
    await app.open();
    const origin = new URL(app.baseUrl ?? "").origin;
    const scope = `${origin}/api/v1/workspaces/${encodeURIComponent(seeded.workspace)}` +
      `/projects/${encodeURIComponent(seeded.project)}`;
    const listHeaders = { cookie: cookieHeader(await browser.cookies(`${scope}/sessions`)) };
    const list = await request.get(`${scope}/sessions?limit=100&offset=0&include_open=true`, {
      headers: listHeaders,
    });
    expect(list).toBeOK();
    const { sessions } = expect(await list.json()).toMatchSchema(SessionListResponseSchema);
    expect(sessions.length).toBeGreaterThan(0);

    // Mesma query que a SPA usa ao abrir o painel (`src/lib/scope-api.ts`
    // listSessionObservations: defaults limit 50, order asc, body 4000).
    const url =
      `${scope}/sessions/${encodeURIComponent(sessions[0].session_id)}/observations` +
      "?limit=50&offset=0&order=asc&body_max_chars=4000";
    const response = await request.get(url, { headers: listHeaders });
    expect(response).toBeOK();
    const body = expect(await response.json()).toMatchSchema(SessionObservationsResponseSchema);
    expect(body.session.session_id).toBe(sessions[0].session_id);
    expect(body.observations.length).toBeLessThanOrEqual(body.limit);
  });

  test("contract: GET scope handoffs returns the HandoffListResponse the SPA reads", async ({
    app,
    browser,
    request,
  }) => {
    const seeded = seededCredentials();
    await app.open();
    // `all_owners=true`: a lista filtrada por dono do usuário atual fica
    // vazia por desenho (o handoff semeado pertence a outra identidade — é o
    // que a jornada scope-handoffs-empty-filter prova); o painel de handoffs
    // lê o mesmo endpoint no modo all-owners (`src/lib/scope-api.ts`
    // ListHandoffsOptions.all_owners).
    const url =
      `${new URL(app.baseUrl ?? "").origin}/api/v1/workspaces/${encodeURIComponent(seeded.workspace)}` +
      `/projects/${encodeURIComponent(seeded.project)}/handoffs?state=open&limit=50&all_owners=true`;
    const response = await request.get(url, {
      headers: { cookie: cookieHeader(await browser.cookies(url)) },
    });
    expect(response).toBeOK();
    const body = expect(await response.json()).toMatchSchema(HandoffListResponseSchema);
    // O seed espera o handoff aberto que o motor cria ao encerrar as sessões
    // semeadas (pré-condição determinística do catálogo): não pode ser vazio.
    expect(body.handoffs.length).toBeGreaterThan(0);
    expect(body.handoffs.every((handoff) => handoff.state === "open")).toBe(true);
  });

  test("contract: GET /admin/users returns the users list the SPA reads", async ({
    app,
    browser,
    request,
  }) => {
    await app.open();
    const url = `${new URL(app.baseUrl ?? "").origin}/admin/users`;
    const response = await request.get(url, {
      headers: { cookie: cookieHeader(await browser.cookies(url)) },
    });
    expect(response).toBeOK();
    // O engine omite `last_used_at` quando a credencial nunca foi usada; o
    // tipo `AdminUser` declara o campo opcional (`src/lib/admin-types.ts`).
    const body = expect(await response.json()).toMatchSchema(
      z.object({ users: z.array(AdminUserSchema) }),
    );
    expect(body.users.length).toBeGreaterThan(0);
  });
});

describe("contract", { session: "common" }, () => {
  test("contract: GET /management/v1/credentials returns the credentials the SPA reads", async ({
    app,
    browser,
    request,
  }) => {
    await app.open();
    const url = `${new URL(app.baseUrl ?? "").origin}/management/v1/credentials`;
    const response = await request.get(url, {
      headers: { cookie: cookieHeader(await browser.cookies(url)) },
    });
    expect(response).toBeOK();
    const body = expect(await response.json()).toMatchSchema(
      z.object({ credentials: z.array(MyCredentialSchema) }),
    );
    // A tela /access lê a lista direto (`myCredentials`,
    // `src/lib/management-api.ts`); o seed cria a chave de hook da usuária
    // comum, então a lista não pode ser vazia. O formato da prévia não é
    // parte do contrato do tipo (`preview?: string | null`); o prefixo `aim_`
    // da prévia é provado pela jornada determinística de /access.
    expect(body.credentials.length).toBeGreaterThan(0);
  });

  test("contract: GET /management/v1/sessions returns the sessions the SPA reads", async ({
    app,
    browser,
    request,
  }) => {
    const seeded = seededCredentials();
    await app.open();
    const url =
      `${new URL(app.baseUrl ?? "").origin}/management/v1/sessions` +
      `?workspace=${encodeURIComponent(seeded.workspace)}&project=${encodeURIComponent(seeded.project)}&offset=0`;
    const response = await request.get(url, {
      headers: { cookie: cookieHeader(await browser.cookies(url)) },
    });
    expect(response).toBeOK();
    const body = expect(await response.json()).toMatchSchema(MySessionsResponseSchema);
    // A jornada my-sessions filtra as sessões semeadas do projeto por
    // projeto; a lista do seed não pode ser vazia.
    expect(body.sessions.length).toBeGreaterThan(0);
    expect(body.page_size).toBeGreaterThan(0);
  });
});