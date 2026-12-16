import { describe, expect, it } from "vitest";

import type { EmbeddingTripleCount, ProviderRoleHealthSnapshot } from "~/lib/admin-types";

import { tripleSituation } from "./config";

const embedding: ProviderRoleHealthSnapshot = {
  provider: "openai",
  model: "m1",
  dim: 3,
} as ProviderRoleHealthSnapshot;

function triple(over: Partial<EmbeddingTripleCount> = {}): EmbeddingTripleCount {
  return { provider: "openai", model: "m1", dim: 3, count: 5, ...over } as EmbeddingTripleCount;
}

describe("config: situação explícita da tripla de embedding", () => {
  it("tripla igual à atual é current (Em dia)", () => {
    expect(tripleSituation(triple(), embedding)).toBe("current");
  });

  it("provider/modelo/dim diferente é stale (Obsoleto)", () => {
    expect(tripleSituation(triple({ provider: "other" }), embedding)).toBe("stale");
    expect(tripleSituation(triple({ model: "m0" }), embedding)).toBe("stale");
    expect(tripleSituation(triple({ dim: 2 }), embedding)).toBe("stale");
  });

  it("sem provider atual configurado, nada é marcado obsoleto", () => {
    const none = { provider: null, model: null, dim: null } as unknown as ProviderRoleHealthSnapshot;
    expect(tripleSituation(triple({ provider: "x" }), none)).toBe("current");
  });
});
