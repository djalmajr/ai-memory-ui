import { describe, expect, it } from "vitest";

import { buildHelpCommands } from "./help";

const ORIGIN = "https://memory.example.com";

describe("help commands", () => {
  it("mounts the MCP commands with the given origin and the literal example key", () => {
    const commands = buildHelpCommands(ORIGIN);

    expect(commands.serverUrl).toBe(ORIGIN);
    expect(commands.mcpUrl).toBe(`${ORIGIN}/mcp`);
    expect(commands.claudeCode).toBe(
      `claude mcp add --transport http --scope user ai-memory ${ORIGIN}/mcp --header "Authorization: Bearer aim_…"`,
    );
    expect(commands.codex).toBe(
      `ai-memory install-mcp --client codex --server-url ${ORIGIN} --auth-token aim_… --apply`,
    );
    expect(commands.openCode).toBe(
      `ai-memory install-mcp --client open-code --server-url ${ORIGIN} --auth-token aim_… --apply`,
    );
    expect(commands.pi).toBe(
      `ai-memory install-mcp --client pi --server-url ${ORIGIN} --auth-token aim_… --apply`,
    );
  });

  it("mounts the install and hooks commands with the given origin", () => {
    const commands = buildHelpCommands(ORIGIN);

    expect(commands.installUnix).toBe(
      "curl -fsSL https://github.com/akitaonrails/ai-memory/releases/latest/download/install.sh | sh",
    );
    expect(commands.installWindows).toBe(
      "irm https://github.com/akitaonrails/ai-memory/releases/latest/download/install.ps1 | iex",
    );
    expect(commands.installHooks["claude-code"]).toBe(
      `ai-memory install-hooks --agent claude-code --server-url ${ORIGIN} --auth-token aim_… --apply`,
    );
    expect(commands.installHooks.codex).toBe(
      `ai-memory install-hooks --agent codex --server-url ${ORIGIN} --auth-token aim_… --apply`,
    );
    expect(commands.installHooks["open-code"]).toBe(
      `ai-memory install-hooks --agent open-code --server-url ${ORIGIN} --auth-token aim_… --apply`,
    );
     expect(commands.installHooks.pi).toBe(
      `ai-memory install-hooks --agent pi --server-url ${ORIGIN} --auth-token aim_… --apply`,
    );
  });

  it("keeps a base path under the origin instead of replacing it", () => {
    const commands = buildHelpCommands("https://example.com/ai-memory");

    expect(commands.mcpUrl).toBe("https://example.com/ai-memory/mcp");
    expect(commands.codex).toContain("--server-url https://example.com/ai-memory ");
  });

  it("normalizes trailing slashes so the MCP address has no double slash", () => {
    const commands = buildHelpCommands(`${ORIGIN}///`);

    expect(commands.serverUrl).toBe(ORIGIN);
    expect(commands.mcpUrl).toBe(`${ORIGIN}/mcp`);
    expect(commands.installHooks["claude-code"]).toContain(`--server-url ${ORIGIN} `);
  });
});
