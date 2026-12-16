import { spawn, type ChildProcess } from "node:child_process";

import { expect, test, type Page } from "@playwright/test";


// Mapa do /graph num navegador de verdade (brief aimui-graph-impl): o jsdom
// não desenha canvas, então só aqui dá para provar que o mapa aparece. O
// servidor de fixtures da suíte só tem 1 aresta, então este spec sobe o seu
// próprio Vite dev (sem fixtures) e intercepta /auth/me e /api/v1/graph com
// um grafo sintético de 18 projetos — o mesmo tamanho do ambiente onde o
// branco foi observado. Regressões que este spec pega: host com altura 0
// (canvas nasce 1154×0), cor oklch rejeitada pelo Cytoscape (avisos
// `is invalid`/`deprecated` no console) e fit antes do layout terminar
// (nós empilhados num canto ou cortados).

const PROJECTS = Array.from({ length: 18 }, (_, i) => ({
  project: `proj-${String(i + 1).padStart(2, "0")}`,
  workspace: i < 9 ? "default" : "zomme",
}));

function edge(from: (typeof PROJECTS)[number], toProject: string, toWorkspace: string) {
  return {
    from_workspace: from.workspace,
    from_project: from.project,
    from_path: "notes/a.md",
    to_workspace: toWorkspace,
    to_project: toProject,
    to_path: "notes/b.md",
  };
}

const EDGES = [
  ...PROJECTS.slice(0, -1).map((p, i) => edge(p, PROJECTS[i + 1]!.project, PROJECTS[i + 1]!.workspace)),
  edge(PROJECTS[17]!, "proj-01", "default"),
  edge(PROJECTS[2]!, "proj-12", "zomme"),
  edge(PROJECTS[6]!, "proj-02", "default"),
];

const AUTH_ME = {
  username: "root",
  name: "Root Operator",
  role: "root",
  must_change_password: false,
  via: "session",
  capabilities: { normal_read: true, normal_write: true, admin: true, user_management: true },
};

interface PixelReport {
  distinct: number;
  h: number;
  nonTransparent: number;
  spanH: number;
  spanW: number;
  w: number;
}

// Conta pixels não-transparentes (e a caixa que ocupam) no canvas mais
// desenhado do Cytoscape. A caixa importa: a pilha inicial do fcose também
// tem pixels, mas ocupando um canto só.
async function pixelProbe(page: Page): Promise<PixelReport> {
  return page.evaluate(() => {
    let best = { distinct: 0, h: 0, nonTransparent: 0, spanH: 0, spanW: 0, w: 0 };
    for (const c of document.querySelectorAll("canvas")) {
      if (!c.width || !c.height) continue;
      const ctx = c.getContext("2d");
      if (!ctx) continue;
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let nonTransparent = 0;
      let minX = Infinity;
      let maxX = -1;
      let minY = Infinity;
      let maxY = -1;
      const seen = new Set<string>();
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < c.width; x++) {
          const i = (y * c.width + x) * 4;
          if (data[i + 3] !== 0) {
            nonTransparent++;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
          if ((x + y) % 4 === 0) seen.add(`${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`);
        }
      }
      if (nonTransparent > best.nonTransparent) {
        best = {
          distinct: seen.size,
          h: c.height,
          nonTransparent,
          spanH: maxY >= 0 ? maxY - minY : 0,
          spanW: maxX >= 0 ? maxX - minX : 0,
          w: c.width,
        };
      }
    }
    return best;
  });
}

let server: ChildProcess | undefined;
let origin = "";

test.beforeAll(async () => {
  // O hook sobe um Vite dev próprio e pode passar dos 30s sob carga.
  test.setTimeout(120_000);
  const env = { ...process.env };
  delete env.VITE_FIXTURES;
  // Porta base por worker; sem strictPort o Vite incrementa se estiver ocupada
  // e o endereço real sai da linha "Local:". `detached` permite matar o grupo
  // (npm → vite) no afterAll sem deixar órfão.
  const basePort = 5223 + (process.pid % 200);
  server = spawn("npm", ["run", "dev", "--", "--port", String(basePort)], {
    cwd: process.cwd(),
    detached: true,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  origin = await new Promise<string>((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(
      () => reject(new Error(`vite não subiu em 90s; saída: ${buffer.slice(-400)}`)),
      90_000,
    );
    server!.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString().replace(/\x1b\[[0-9;]*m/g, "");
      const match = buffer.match(/http:\/\/localhost:(\d+)\//);
      if (match) {
        clearTimeout(timer);
        resolve(`http://localhost:${match[1]}`);
      }
    });
    server!.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    server!.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`vite saiu com código ${code}`));
    });
  });
  // A linha "Local:" sai antes de o dev estar pronto para aceitar conexão.
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      const res = await fetch(`${origin}/`);
      if (res.ok) break;
    } catch {}
    if (Date.now() > deadline) throw new Error(`timeout esperando ${origin}/`);
    await new Promise((r) => setTimeout(r, 300));
  }
});

test.afterAll(async () => {
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      server.kill("SIGTERM");
    }
  }
  server = undefined;
});

async function openGraph(page: Page, theme: "dark" | "light"): Promise<string[]> {
  const warnings: string[] = [];
  if (theme === "dark") {
    await page.addInitScript(() => window.localStorage.setItem("ai-memory-ui-theme", "dark"));
  }
  page.on("console", (msg) => {
    if (msg.type() === "warning" || msg.type() === "error") warnings.push(msg.text());
  });
  await page.route("**/auth/me", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify(AUTH_ME) }),
  );
  await page.route("**/api/v1/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/graph")) {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ edges: EDGES }) });
    }
    return route.fulfill({ contentType: "application/json", body: "{}" });
  });
  await page.goto(`${origin}/graph`, { waitUntil: "load" });
  await page.waitForSelector("canvas", { timeout: 20_000 });
  return warnings;
}

async function expectMapDrawn(page: Page, warnings: string[], testInfo: { outputPath: (name: string) => string }, theme: string) {
  let pixels: PixelReport = { distinct: 0, h: 0, nonTransparent: 0, spanH: 0, spanW: 0, w: 0 };
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    pixels = await pixelProbe(page);
    if (
      pixels.nonTransparent > 2000 &&
      pixels.distinct > 10 &&
      pixels.spanW > pixels.w * 0.4 &&
      pixels.spanH > pixels.h * 0.4
    ) {
      break;
    }
    await page.waitForTimeout(500);
  }
  await page.screenshot({ path: testInfo.outputPath(`graph-${theme}.png`) });
  expect(pixels.h).toBeGreaterThan(0);
  expect(pixels.nonTransparent).toBeGreaterThan(2000);
  expect(pixels.spanW).toBeGreaterThan(pixels.w * 0.4);
  expect(pixels.spanH).toBeGreaterThan(pixels.h * 0.4);
  expect(warnings.filter((w) => /is invalid|deprecated/.test(w))).toEqual([]);
}

test("mapa do /graph desenha com 18 projetos (tema claro), sem avisos do Cytoscape", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const warnings = await openGraph(page, "light");
  await expect(page.getByText("18 projects · 20 links").first()).toBeVisible();
  await expectMapDrawn(page, warnings, testInfo, "light");
});

test("mapa do /graph desenha com 18 projetos (tema escuro), sem avisos do Cytoscape", async (
  { page },
  testInfo,
) => {
  test.setTimeout(120_000);
  const warnings = await openGraph(page, "dark");
  await expect(page.getByText("18 projects · 20 links").first()).toBeVisible();
  await expectMapDrawn(page, warnings, testInfo, "dark");
});
