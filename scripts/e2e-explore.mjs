#!/usr/bin/env node
// Uma rodada do `e2e explore` por jornada do catálogo, com a sessão da persona:
//   node scripts/e2e-explore.mjs <flow-id> [--print]
// Lê `docs/e2e/flows/**/<flow-id>.md` e a lente da persona, cria um projeto
// próprio com as páginas da jornada e monta o objetivo (o CLI aceita até 2.000
// letras). Só contra o engine descartável do harness.
import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const GOAL_MAX = 2000;
const [id, ...flags] = process.argv.slice(2);
const file = globSync("docs/e2e/flows/**/*.md").find((path) => basename(path) === `${id}.md`);
if (!file) throw new Error(`jornada desconhecida: ${id}`);

const flow = readFileSync(file, "utf8");
const field = (name) => new RegExp(`^${name}: *"?([^"\\n]*)"?$`, "m").exec(flow)?.[1] ?? "";
const section = (text, title) =>
  (text.split(new RegExp(`^## ${title}.*$`, "m"))[1] ?? "").split(/^## /m)[0].trim();
const plain = (text) => text.replaceAll("**", "").replaceAll("`", "").replace(/\s+/g, " ").trim();
const persona = readFileSync(join("docs/e2e/personas", `${field("persona")}.md`), "utf8");
const session = { "common-user": "common", "read-only-member": "reader", "root-admin": "root" }[
  field("persona")
];

const seeded = JSON.parse(
  readFileSync(process.env.AIMUI_E2E_CREDENTIALS ?? ".tmp/e2e-engine/credentials.json", "utf8"),
);
const base = seeded.baseUrl.replace(/\/?web\/?$/, "");
if (new URL(base).hostname !== "127.0.0.1") throw new Error(`não é o engine local: ${base}`);

// O que as pré-condições das jornadas do assistente pedem.
const PAGES = {
  "decisions/caixa-azul.md": "# Caixa azul\n\nO contrato fica na caixa azul.\n",
  "decisions/prazo-de-entrega.md": "# Prazo de entrega\n\nO prazo é de 5 dias.\n",
  "notes/chave-do-armario.md": "# Chave do armário\n\nA chave fica com a recepção.\n",
  "notes/contatos-a.md": "# Contatos\n\nO fornecedor de papel é a Papelmar.\n",
  "notes/contatos-b.md": "# Contatos\n\nA portaria atende das 7h às 19h.\n",
};

async function createProject(project) {
  const send = async (path, body, headers = {}) => {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return response;
  };
  const { password, username } = seeded.users.root;
  const login = await send("/auth/login", { password, username });
  const cookies = login.headers.getSetCookie().map((entry) => entry.split(";")[0]);
  const csrf = cookies.find((entry) => entry.startsWith("ai_memory_csrf="))?.split("=")[1] ?? "";
  for (const [path, content] of Object.entries(PAGES)) {
    await send(
      "/admin/write-page",
      { workspace: seeded.workspace, project, path, body: content, tier: "semantic" },
      { Cookie: cookies.join("; "), "X-CSRF-Token": csrf },
    );
  }
}

const project =
  session === "reader" ? "e2e-readonly" : `explora-${id.replace(/^assistant-/, "")}`.slice(0, 40);
const goal = [
  `Jornada ${id}. Comece em ${base}/s/${seeded.workspace}/${project} (projeto próprio desta rodada).`,
  `Objetivo da pessoa: ${plain(section(flow, "User goal"))}`,
  `Como ela julga: ${[...section(persona, "Lente").matchAll(/^- \*\*(.+?)\*\*/gm)].map((m) => m[1]).join(" ")}`,
  `Resultado esperado: ${plain(section(flow, "Expected result"))}`,
  "Depois do caminho principal, varie: campo vazio, desistir e voltar, recarregar, janela de 390 px, pergunta sem resposta na memória. Quem responde é um modelo real: o texto varia e leva até 30 s; espere o botão Enviar voltar antes de julgar. Confira se a resposta bate com a página citada.",
  `Passos: ${plain(section(flow, "Steps").replace(/ → /g, " => "))}`,
]
  .join("\n")
  .slice(0, GOAL_MAX);

if (flags.includes("--print")) {
  console.log(goal);
} else {
  if (session !== "reader") await createProject(project);
  const run = spawnSync(
    "npx",
    ["e2e", "explore", "--config", "e2e.explore.config.ts", "--session", session, "--max-steps", "20",
      "--timeout", "3600000", "--output", `.e2e/explore/${id}`, goal],
    { stdio: "inherit" },
  );
  process.exit(run.status ?? 1);
}
