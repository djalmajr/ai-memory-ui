import { describe, expect, it } from "vitest";

import { credentialPreview } from "./access";

// O engine guarda só `…XXXX` (os quatro últimos caracteres); todo segredo
// começa com `aim_`, então a prévia exibida é `aim_…XXXX`.
describe("prévia de credencial", () => {
  it("prefixa aim_ quando a prévia vem só com reticências", () => {
    expect(credentialPreview("…a1b2")).toBe("aim_…a1b2");
  });

  it("mantém como veio quando já começa com aim_", () => {
    expect(credentialPreview("aim_…a1b2")).toBe("aim_…a1b2");
    expect(credentialPreview("aim_xyz9")).toBe("aim_xyz9");
  });

  it("sem prévia, mantém o fallback atual", () => {
    expect(credentialPreview(null)).toBe("aim_…••••");
    expect(credentialPreview(undefined)).toBe("aim_…••••");
    expect(credentialPreview("")).toBe("aim_…••••");
  });
});
