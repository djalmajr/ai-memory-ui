import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Grupo 7 da fatia B1 (r8-F4, r9-F9, J3-F8, J11-F13): o chip "ws/proj" da
// barra lateral levava para `/` (não-admin) ou `/workspaces` (admin) — o
// rótulo em forma de caminho saía do projeto. Para todos os perfis o chip
// leva à visão geral do escopo (`/s/<ws>/<proj>`) (decisão B1-7).

const h = vi.hoisted(() => ({
  root: true,
  links: [] as Array<{ params?: Record<string, string> | null; to?: string }>,
}));

vi.mock("~/components/parent-link", async () => ({ ParentLink: (await import("@tanstack/solid-router")).Link }));
vi.mock("@tanstack/solid-router", () => ({
  // O mock registra `to`/`params` de cada Link e renderiza âncora; a asserção
  // lê os atributos dados (o href resolvido exige o RouterProvider).
  Link: (props: { children?: JSX.Element; params?: Record<string, string>; to?: string }) => {
    h.links.push({ params: props.params ?? null, to: props.to });
    return (
      <a data-params={JSON.stringify(props.params ?? null)} data-to={props.to ?? ""}>
        {props.children}
      </a>
    );
  },
  useLocation: () => () => ({ pathname: "/s/e2e-ws/e2e-proj/overview" }),
  useNavigate: () => vi.fn(),
}));

vi.mock("~/lib/query", () => ({
  useQuery: () => ({
    data: undefined,
    error: null,
    isError: false,
    isPending: false,
    refetch: vi.fn(async () => undefined),
  }),
}));

vi.mock("~/lib/auth", () => ({
  beforeIdentityChange: () => () => undefined,
  onIdentityChange: () => () => undefined,
  authMe: () => ({ name: "Root Operator", username: "root" }),
  canManageUsers: () => h.root,
  isAdminTier: () => h.root,
  canAdminWrite: () => true,
  isRoot: () => h.root,
  signOut: vi.fn(async () => undefined),
  tier: () => (h.root ? "root" : "user"),
}));

vi.mock("~/lib/admin-api", () => ({
  adminStatus: vi.fn(async () => ({ version: "0.0.0" })),
}));

vi.mock("~/components/shell-search", () => ({
  useShellSearch: () => ({ open: () => undefined, palette: () => null }),
}));

import { Shell } from "~/components/shell";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

const SCOPE = { project: "e2e-proj", workspace: "e2e-ws" };

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
  h.links.length = 0;
  h.root = true;
});

function chipAnchors(): HTMLAnchorElement[] {
  return Array.from(document.querySelectorAll("a")).filter(
    (anchor) => (anchor.textContent ?? "").trim() === "e2e-ws/e2e-proj",
  );
}

describe("help-and-scope-breadcrumb: o chip leva a /s/<ws>/<proj>", () => {
  for (const root of [true, false]) {
    it(`perfil ${root ? "admin" : "user"}: o chip sai do escopo para /s/e2e-ws/e2e-proj`, async () => {
      h.root = root;
      const host = document.createElement("div");
      document.body.appendChild(host);
      const dispose = render(
        () => (
          <Shell heading={<span>x</span>} level="scope" scope={SCOPE} screen="Visão geral">
            <div />
          </Shell>
        ),
        host,
      );
      await tick();
      await tick();

      // O chip aparece duas vezes (sidebar móvel + desktop), ambas com o
      // mesmo destino — nenhuma leva para `/` ou `/workspaces`.
      const chips = chipAnchors();
      expect(chips.length).toBeGreaterThan(0);
      for (const chip of chips) {
        expect(chip.dataset.to).toBe("/s/$workspace/$project");
        expect(JSON.parse(chip.dataset.params ?? "null")).toEqual(SCOPE);
      }
      expect(h.links.some((link) => link.to === "/" )).toBe(false);

      // Decisão B1-9: o copiar da faixa de escopo diz "Copiar escopo"
      // (o conteúdo copiado continua `ws/proj`); o "Copiar caminho" do
      // leitor de página (path) não muda.
      const copy = document.querySelector('button[aria-label="Copy scope"]');
      expect(copy).not.toBeNull();
      expect(document.querySelector('button[aria-label="Copy path"]')).toBeNull();
      dispose();
    });
  }
});