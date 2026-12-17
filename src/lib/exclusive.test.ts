import { describe, expect, it } from "vitest";

import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/vitest";

import { exclusive } from "~/lib/exclusive";

// Contrato do helper (decisão 1 do brief): enquanto a promise da chamada
// anterior está pendente, novas chamadas são ignoradas e devolvem
// `undefined`; a trava solta no settle (sucesso ou rejeição) e a rejeição
// chega ao chamador da primeira chamada.

describe("exclusive: a trava síncrona", () => {
  it("duas chamadas no mesmo tick executam fn uma vez", async () => {
    let executions = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = exclusive(async () => {
      executions += 1;
      await gate;
    });

    const first = run();
    const second = run(); // mesmo tick: antes de qualquer microtask
    expect(first, "a primeira chamada executa").toBeDefined();
    expect(second, "a segunda é ignorada").toBeUndefined();
    expect(executions, "fn executou uma vez").toBe(1);

    release();
    await first;
    expect(executions, "uma execução ao todo").toBe(1);
  });

  it("depois de resolver, uma nova chamada executa", async () => {
    let executions = 0;
    const run = exclusive(async () => {
      executions += 1;
    });

    const first = run();
    expect(first).toBeDefined();
    await first;
    const second = run();
    expect(second, "a trava soltou após resolver").toBeDefined();
    await second;
    expect(executions).toBe(2);
  });

  it("depois de rejeitar, a trava solta e a rejeição chega ao chamador da primeira chamada", async () => {
    const boom = new Error("boom");
    let executions = 0;
    const run = exclusive(async () => {
      executions += 1;
      if (executions === 1) throw boom;
    });

    const first = run();
    await expect(first, "a rejeição chega ao chamador").rejects.toBe(boom);

    // A trava também solta na rejeição: a próxima chamada executa.
    const second = run();
    expect(second, "a trava soltou após rejeitar").toBeDefined();
    await second;
    expect(executions).toBe(2);
  });
});

// Propriedade Tear (estilo de `src/lib/sort.test.ts`): para qualquer
// sequência de chamadas e resoluções (cada `settle` libera a execução mais
// antiga em voo), `fn` nunca tem duas execuções em voo ao mesmo tempo, e
// toda chamada ou executa ou é ignorada — nada se perde.
propTest(
  "exclusive: nunca há duas execuções em voo",
  { seed: 20261217 },
  property(
    gen.array(gen.constantFrom("call", "settle"), { minLength: 1, maxLength: 16 }),
    async (ops) => {
      let executions = 0;
      let ignored = 0;
      let inFlight = 0;
      let completed = 0;
      const gates: Array<() => void> = [];
      const run = exclusive(async () => {
        executions += 1;
        inFlight += 1;
        await new Promise<void>((resolve) => gates.push(resolve));
        inFlight -= 1;
        completed += 1;
      });

      let calls = 0;
      for (const op of ops) {
        if (op === "call") {
          calls += 1;
          const pending = run();
          if (pending === undefined) ignored += 1;
        } else {
          gates.shift()?.();
        }
        // Invariante a cada passo: no máximo uma execução em voo. O
        // decremento de `inFlight` acontece em microtask (após o settle),
        // então o contador só atrasa — nunca passa de 1.
        expect(inFlight, "no-two-in-flight").toBeLessThanOrEqual(1);
      }

      // Drena as execuções em voo e aguarda as microtasks de conclusão.
      while (gates.length > 0) gates.shift()!();
      await Promise.resolve();
      await Promise.resolve();

      expect(inFlight, "tudo concluído no fim").toBe(0);
      expect(completed, "cada execução concluiu").toBe(executions);
      expect(executions + ignored, "toda chamada ou executa ou é ignorada").toBe(calls);
    },
  ),
);