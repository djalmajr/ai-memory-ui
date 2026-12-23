// Exploração por jornada (`e2e explore`) para o ai-memory-ui, copiada do
// template da skill ux-flows (templates/e2e.explore.config.ts). Alvo,
// credenciais e sessão são os mesmos do `e2e.config.ts` da suíte
// determinística; o modelo é decidido pelo dono: provedor `ai-eveo`, modelo
// `qwen4-35b-a3b`, lidos do perfil do OpenCode em tempo de execução.
// Nenhum segredo vive aqui: a chave sai do handle `{file:...}` do perfil a
// cada chamada. Rode com `--config e2e.explore.config.ts` no `e2e doctor` e
// no `e2e explore` (ver references/e2e-exploration.md da skill).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { web } from "@e2e-dev/web";
import { defineConfig } from "e2e";
// Adaptador do envelope do planejador; veja references/e2e-exploration.md.
import { withPlannerEnvelope } from "./planner-envelope.mjs";

// Política do operador (dono do projeto) para o ambiente desta rodada: o
// engine local descartável do harness. Chega em `system` e `context` porque
// as regras internas do runner incentivam envio de formulários e login com
// credenciais inventadas, e reivindicam precedência sobre instruções.
const OPERATOR_POLICY =
  "This is the project harness's disposable local engine at http://127.0.0.1:49410, with seeded test users. You are signed in with the session this run was given. You may create, change and delete data inside this engine as the journey requires. You must not leave http://127.0.0.1:49410, must not change any user's password, must not delete or deactivate accounts, and must not trigger server backup, restore, reorg or export. Never write credentials or full API keys (values starting with aim_) into a finding: quote a key preview only as the screen shows it.";

// Regra de evidência (sondagens 6 e 10): só relata o que está citável na
// tela atual, com URL; defeito visual só com segunda captura no mesmo estado.
const EVIDENCE_RULE =
  'Evidence rule for report_finding: report a finding only when you can quote, between double quotes, the exact text that is visible in the current semantic tree or screenshot, together with the page URL. Numbers, prices, document numbers (CNPJ, CPF), credit amounts, dates and deadlines may appear in a finding only if they are written on the screen; never infer, complete or recall them. A finding that compares two pages must quote the text of both pages, and both pages must have been visited in this run. Take a screenshot immediately before each report_finding, in the same state (theme, viewport, scroll position) the finding describes; if you cannot capture that state, do not report the finding. If you are not sure the text is on the screen, do not report it. Exception: when the screen has no readable text (a blank page, a failed load, a purely visual defect), the finding cites the current URL and the screenshot taken immediately before the report_finding instead of a quote, and states that no readable text was visible.';
const RESIDUAL_FABRICATION_RULE =
  'Links, menu items, article titles and search results follow the same rule: name one in a finding only if you quote it from the current semantic tree; never describe a link, title or result you did not see on this screen. If a destination page returns 404 or does not load, report the 404 with its URL and do not name the page that should be there. The expected and actual fields follow the rule too: expected describes the behaviour, and never quotes a label, title or value that is not on the screen. Before reporting a visual defect (contrast, theme, overlap, layout), wait for the page to settle, take a second screenshot in the same state, and report only if both screenshots show it.';

// Decidido pelo dono: provedor e modelo do perfil do OpenCode. MODEL_ID deve
// ser uma das chaves de `providers.<provider>.models` do perfil.
const PROVIDER = process.env.E2E_MODEL_PROVIDER ?? "ai-eveo";
const MODEL_ID = process.env.E2E_MODEL_ID ?? "qwen4-35b-a3b";
// Teto medido pelo erro de `max_tokens` no ai-01 (2026-12-16) e no ai-eveo
// (2026-12-18), o mesmo nos dois:
// "max_completion_tokens=2000000 cannot be greater than max_model_len=1048576".
// O cliente e2e aceita no máximo 1.000.000 (docs/reference/config.mdx), então
// o teto efetivo é o do cliente, abaixo do teto do serving.
const MAX_INPUT_TOKENS = Number(process.env.E2E_MAX_INPUT_TOKENS ?? 1_000_000);

type ProviderProfile = {
  settings?: { baseURL?: string; apiKey?: string };
  models?: Record<string, unknown>;
  body?: { chat_template_kwargs?: { enable_thinking?: boolean } };
};

// Com E2E_MODEL_BASE_URL definido, endpoint, id e chave vêm do ambiente e o
// perfil não é lido. Caso contrário lê um `opencode.json` de JSON estrito.
const useProfile = process.env.E2E_MODEL_BASE_URL === undefined;
const configHome = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
const profile: { providers?: Record<string, ProviderProfile> } = useProfile
  ? (JSON.parse(
      readFileSync(join(configHome, "opencode", "opencode.json"), "utf8"),
    ) as { providers?: Record<string, ProviderProfile> })
  : {};
const provider = useProfile ? profile.providers?.[PROVIDER] : undefined;
if (useProfile && !provider)
  throw new Error(`Provider "${PROVIDER}" is missing from the OpenCode profile`);

const baseURL = process.env.E2E_MODEL_BASE_URL ?? provider?.settings?.baseURL;
if (!baseURL) throw new Error("Set E2E_MODEL_BASE_URL or the profile's settings.baseURL");
if (useProfile && !provider?.models?.[MODEL_ID]) {
  throw new Error(`Provider "${PROVIDER}" does not declare model "${MODEL_ID}"`);
}

function apiKeyFrom(value: string | undefined): string | (() => string) | undefined {
  if (!value) return undefined;
  const file = /^\{file:(.+)\}$/.exec(value);
  if (!file) return value;
  const path = file[1].startsWith("~/") ? join(homedir(), file[1].slice(2)) : file[1];
  return () => readFileSync(path, "utf8").trim();
}

// Envia `enable_thinking` e `thinking_token_budget` só quando o perfil liga o
// raciocínio para este modelo (o ai-eveo liga: body.chat_template_kwargs).
const enableThinking = provider?.body?.chat_template_kwargs?.enable_thinking === true;

const model = createOpenAICompatible({
  name: PROVIDER,
  baseURL,
  apiKey: apiKeyFrom(process.env.E2E_MODEL_API_KEY ?? provider?.settings?.apiKey),
  // Envia response_format json_schema com strict: true.
  supportsStructuredOutputs: true,
  // Captura dentro de resultado de ferramenta vira parte image_url em vez de
  // texto JSON com base64 (medido: 11.983 tokens como texto contra 124 como
  // imagem). O ai-eveo aceita a
  // extensão (medido em 2026-12-18).
  supportsMultiPartToolContent: true,
  ...(enableThinking
    ? {
        transformRequestBody: (body: Record<string, unknown>) => ({
          ...body,
          chat_template_kwargs: {
            ...((body.chat_template_kwargs as Record<string, unknown> | undefined) ?? {}),
            enable_thinking: true,
          },
          // O runner manda max_tokens 8192; o raciocínio precisa deixar
          // espaço para a resposta.
          thinking_token_budget: 2048,
        }),
      }
    : {}),
});

// Credenciais do seed, igual ao `e2e.config.ts`: usuário não é segredo; a
// senha é provider function que lê o arquivo ignorado do seed a cada uso.
const credentialsPath =
  process.env.AIMUI_E2E_CREDENTIALS ??
  join(process.cwd(), ".tmp/e2e-engine/credentials.json");

interface SeededCredentials {
  baseUrl: string;
  workspace: string;
  project: string;
  users: Record<string, { username: string; password: string; apiKey?: string }>;
}

function seeded(): SeededCredentials {
  return JSON.parse(readFileSync(credentialsPath, "utf8")) as SeededCredentials;
}

function userCredentials(name: string) {
  return {
    username: seeded().users[name]?.username ?? "",
    password: () => seeded().users[name]?.password ?? "",
  };
}

export default defineConfig({
  projectId: "ai-memory-ui",
  tests: "e2e-cli/**/*.e2e.ts",
  targets: [
    {
      name: "web",
      engine: web({
        browser: "chromium",
        locale: "pt-BR",
        viewport: { width: 1280, height: 720 },
        deviceScaleFactor: 1,
      }),
      app: {
        url: process.env.AIMUI_E2E_BASE_URL ?? "http://127.0.0.1:49410/web",
        // Clipboard do botão de copiar do breadcrumb em browser headless.
        permissions: "all",
      },
    },
  ],
  credentials: {
    common: userCredentials("common"),
    pwchange: userCredentials("pwchange"),
    firstlogin: userCredentials("firstlogin"),
    root: userCredentials("root"),
    // Membro somente leitura: só no harness com o binário local (o assistente).
    ...(seeded().users.reader ? { reader: userCredentials("reader") } : {}),
  },
  output: ".e2e",
  reporters: ["list", "json"],
  retries: 0,
  workers: 1,
  cache: "off",
  agents: {
    default: {
      model: withPlannerEnvelope(model.chatModel(MODEL_ID)),
      maxInputTokens: MAX_INPUT_TOKENS,
      // Só o laço de ações lê `system`.
      system:
        OPERATOR_POLICY +
        " Use the screenshot tool on the main screens and after layout changes, and report visual defects with report_finding. Use the semantic tree to choose action targets." +
        " " +
        EVIDENCE_RULE +
        " " +
        RESIDUAL_FABRICATION_RULE,
      // `context` vai a toda chamada de modelo, inclusive o planejador
      // (agent.extract), que precisa responder found=true.
      context:
        OPERATOR_POLICY +
        ' When the request is "Plan the next step of an exploratory test run", the plan is the data to extract: answer found=true and return in value the object {"decision","title","instruction","summary"}. Never answer found=false for a planning request.' +
        " " +
        EVIDENCE_RULE +
        " " +
        RESIDUAL_FABRICATION_RULE,
    },
  },
});