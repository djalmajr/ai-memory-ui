import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Grupo 8 da fatia B1 (r4-F2, r8-F1, r9-F11): o breadcrumb do leitor começava
// direto pelo workspace — sem a raiz "Workspaces" que a lista tem. Para quem é
// admin a raiz aparece (igual à lista); para os demais o trilho começa pelo
// workspace, sem link para `/workspaces` (decisão B1-8).

const h = vi.hoisted(() => ({
  admin: true,
}));

vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: JSX.Element; params?: Record<string, string>; to?: string }) => (
    <a data-params={JSON.stringify(props.params ?? null)} data-to={props.to ?? ""}>
      {props.children}
    </a>
  ),
  useLocation: () => () => ({ pathname: "/s/e2e-ws/e2e-proj/pages/notes/a.md" }),
  useNavigate: () => vi.fn(),
}));

vi.mock("~/lib/auth", () => ({
  isAdminTier: () => h.admin,
  canAdminWrite: () => true,
  tier: () => (h.admin ? "root" : "user"),
}));

import { PagePathBreadcrumb } from "~/components/page-reader";

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
  h.admin = true;
});

function anchors(): HTMLAnchorElement[] {
  return Array.from(document.querySelectorAll("a"));
}

function mountBreadcrumb(): void {
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(
    () => (
      <PagePathBreadcrumb path="notes/a.md" project="e2e-proj" workspace="e2e-ws" />
    ),
    host,
  );
}

describe("scope-page-reader: o breadcrumb tem a raiz certa para cada perfil", () => {
  it("admin: a raiz 'Workspaces' abre o trilho, ligada para /workspaces", () => {
    h.admin = true;
    mountBreadcrumb();

    const root = anchors().find((anchor) => (anchor.textContent ?? "").trim() === "Workspaces");
    expect(root).toBeDefined();
    expect(root?.dataset.to).toBe("/workspaces");
    // O workspace continua linkado ao detalhe (não à raiz).
    const ws = anchors().find(
      (anchor) => (anchor.textContent ?? "").trim() === "e2e-ws" && anchor.dataset.to === "/workspaces/$workspace",
    );
    expect(ws).toBeDefined();
    const project = anchors().find((anchor) => (anchor.textContent ?? "").trim() === "e2e-proj");
    expect(project?.dataset.to).toBe("/s/$workspace/$project");
  });

  it("não-admin: o trilho começa pelo workspace, sem link para /workspaces", () => {
    h.admin = false;
    mountBreadcrumb();

    const root = anchors().find((anchor) => (anchor.textContent ?? "").trim() === "Workspaces");
    expect(root).toBeUndefined();
    expect(anchors().some((anchor) => anchor.dataset.to === "/workspaces")).toBe(false);
    const ws = anchors().find(
      (anchor) => (anchor.textContent ?? "").trim() === "e2e-ws" && anchor.dataset.to === "/workspaces/$workspace",
    );
    expect(ws).toBeDefined();
  });

  it("controle: o copiar do caminho da página mantém o rótulo 'Copy path'", () => {
    mountBreadcrumb();
    const copy = document.querySelector('button[aria-label="Copy path"]');
    expect(copy).not.toBeNull();
  });
});