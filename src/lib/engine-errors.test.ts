import { describe, expect, it } from "vitest";

import { ApiError } from "~/lib/api";
import { classifyEngineError, engineErrorText, errorOriginalText, turnErrorText } from "~/lib/engine-errors";

// Fatia B2, grupo erros do engine (r4-F7, r6b-F5, r8-F7, r9-F5, r10-F5,
// r12-F10, r12-F13): as mensagens conhecidas do engine viram chaves i18n;
// uma mensagem desconhecida é preservada como original e rotulada como
// recusa do servidor só quando é `ApiError`.

describe("scope-page-reader: o mapeamento de erros do engine cobre conhecido e desconhecido", () => {
  it("classifica as mensagens conhecidas citadas nas jornadas", () => {
    // r4-F7: leitor 404.
    expect(classifyEngineError(new ApiError(404, "page not found")).key).toBe(
      "engine_error_page_not_found",
    );
    // r9-F2/r9-F5: workspace inexistente (case sensível como o engine).
    expect(classifyEngineError(new ApiError(404, "workspace 'E2E-WS' not found")).key).toBe(
      "engine_error_workspace_not_found",
    );
    // r6b-F5: projeto do Mover.
    expect(
      classifyEngineError(new ApiError(404, "project 'sess-move-test' not found in workspace 'e2e-ws'"))
        .key,
    ).toBe("engine_error_project_not_found");
    // r10-F5/r12-F13: recusa de mutação /admin/* para o perfil user.
    expect(
      classifyEngineError(new ApiError(403, "admin operation is root-only in multi-user mode")).key,
    ).toBe("engine_error_admin_root_only");
    // r12-F10: recovery com credencial errada (`recovery()` lança Error puro).
    expect(classifyEngineError(new Error("invalid credentials")).key).toBe(
      "engine_error_invalid_credentials",
    );
  });

  it("a mensagem de projeto vence a de workspace/página (padrões específicos primeiro)", () => {
    // "project 'x' not found in workspace 'y'" contém os outros padrões.
    const mapped = classifyEngineError(new ApiError(404, "project 'p' not found in workspace 'w'"));
    expect(mapped.key).toBe("engine_error_project_not_found");
    expect(mapped.original).toBe("project 'p' not found in workspace 'w'");
  });

  it("mensagem desconhecida: chave unknown com o original preservado", () => {
    const mapped = classifyEngineError(new ApiError(500, "walrus exceeded capacity"));
    expect(mapped.key).toBe("engine_error_unknown");
    expect(mapped.original).toBe("walrus exceeded capacity");
    // Erro sem mensagem de engine (rede/TypeError) também é unknown.
    expect(classifyEngineError(new TypeError("Failed to fetch")).key).toBe("engine_error_unknown");
  });

  it("engineErrorText: conhecida vira texto do catálogo; desconhecida de ApiError vira a recusa genérica (4xx anexa o original)", () => {
    // Locale padrão dos testes é o base (en).
    expect(engineErrorText(new ApiError(404, "page not found"))).toBe("Page not found.");
    expect(engineErrorText(new ApiError(403, "admin operation is root-only in multi-user mode"))).toBe(
      "Admin operation is root-only in multi-user mode.",
    );
    expect(engineErrorText(new ApiError(401, "invalid credentials"))).toBe("Invalid credentials.");
    // Desconhecida 5xx: o rótulo genérico, não o texto cru.
    expect(engineErrorText(new ApiError(500, "walrus exceeded capacity"))).toBe(
      "The server rejected the operation.",
    );
    // F5 (rodada 2): 4xx fora do mapa anexa o original ao rótulo — a causa
    // da recusa (validação, permissão) não se perde nos slots de string.
    expect(engineErrorText(new ApiError(400, "name is required"))).toBe(
      "The server rejected the operation. (name is required)",
    );
    // 403 fora do mapa (não root-only): o mesmo anexo.
    expect(engineErrorText(new ApiError(403, "credential too young"))).toBe(
      "The server rejected the operation. (credential too young)",
    );
    // Erro não-ApiError sem padrão conhecido mantém o texto original — não
    // é recusa do servidor (pode ser falha de rede/programação).
    expect(engineErrorText(new TypeError("Failed to fetch"))).toBe("Failed to fetch");
    // Error puro com mensagem de engine (como `recovery()` lança) mapeia.
    expect(engineErrorText(new Error("invalid credentials"))).toBe("Invalid credentials.");
  });

  it("errorOriginalText extrai a mensagem de ApiError, Error e valores estranhos", () => {
    expect(errorOriginalText(new ApiError(404, "page not found"))).toBe("page not found");
    expect(errorOriginalText(new Error("boom"))).toBe("boom");
    expect(errorOriginalText("texto")).toBe("texto");
    expect(errorOriginalText(null)).toBe("null");
  });
});

describe("assistant-ask-about-an-image: a recusa de imagem é traduzida", () => {
  it.each([
    ["images_unavailable", /not accepting images/],
    ["images_too_many", /too many images/],
    ["image_too_large", /too large/],
    ["image_type", /PNG, JPEG or WebP/],
    ["images_busy", /Wait a moment/],
    ["images_timeout", /Wait a moment/],
    ["image_invalid", /could not be opened|damaged/],
  ])("%s", (code, text) => {
    expect(turnErrorText(code, "engine text")).toMatch(text);
  });

  it("um código desconhecido mantém o texto do engine", () => {
    expect(turnErrorText("other", "engine text")).toBe("engine text");
    expect(turnErrorText(undefined, "engine text")).toBe("engine text");
  });
});
