import { describe, expect, it } from "vitest";

import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/vitest";

import { exclusive, exclusiveBy } from "~/lib/exclusive";

// Contrato do helper (decisão 1 do brief): enquanto a promise da chamada
// anterior está pendente, novas chamadas são ignoradas e devolvem
// `undefined`; a trava solta no settle (sucesso ou rejeição) e a rejeição
// chega ao chamador da primeira chamada.
//
// `exclusiveBy` (revisão F1): a trava é um `Set` de chaves — chamadas com
// chaves diferentes rodam em paralelo (ações por linha de grade, em que a UI
// só desabilita os botões da própria linha), e a trava solta por chave.

describe("exclusiveBy: a trava por chave", () => {
  it("mesma chave em voo ignora a segunda chamada", async () => {
    let executions = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = exclusiveBy(
      async (_key: string) => {
        executions += 1;
        await gate;
      },
      (key) => key,
    );

    const first = run("alice");
    const second = run("alice"); // mesma chave, mesmo tick
    expect(first, "a primeira chamada executa").toBeDefined();
    expect(second, "a segunda da mesma chave é ignorada").toBeUndefined();
    expect(executions, "fn executou uma vez").toBe(1);

    release();
    await first;
    const third = run("alice");
    expect(third, "a trava soltou após o settle da chave").toBeDefined();
    await third;
    expect(executions, "uma execução por ciclo").toBe(2);
  });

  it("chaves diferentes rodam em paralelo", async () => {
    const seen: string[] = [];
    const gates = new Map<string, () => void>();
    const run = exclusiveBy(
      async (key: string) => {
        seen.push(key);
        await new Promise<void>((resolve) => gates.set(key, resolve));
      },
      (key) => key,
    );

    const alice = run("alice");
    const bob = run("bob"); // chave diferente: roda enquanto alice está em voo
    expect(alice, "alice executa").toBeDefined();
    expect(bob, "bob roda em paralelo com alice").toBeDefined();
    expect(seen, "as duas chamadas entraram").toEqual(["alice", "bob"]);

    gates.get("alice")!();
    await alice;
    expect(bob, "bob ainda está em voo").toBeDefined();
    gates.get("bob")!();
    await bob;
  });

  it("a trava solta na rejeição, por chave, e a rejeição chega ao chamador", async () => {
    const boom = new Error("boom");
    let attempts = 0;
    const run = exclusiveBy(
      async (key: string) => {
        attempts += 1;
        if (attempts === 1 && key === "alice") throw boom;
      },
      (key) => key,
    );

    const first = run("alice");
    await expect(first, "a rejeição chega ao chamador").rejects.toBe(boom);

    const second = run("alice");
    expect(second, "a trava da chave soltou após rejeitar").toBeDefined();
    await second;
    const bob = run("bob");
    expect(bob, "outra chave nunca foi travada").toBeDefined();
    await bob;
  });
});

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

// Variante por chave (revisão F1): com chaves, a invariante é por chave —
// nunca duas execuções em voo da MESMA chave; chaves diferentes podem
// sobrepor. `settle` libera a execução em voo mais antiga (de qualquer
// chave), como na propriedade acima.
propTest(
  "exclusiveBy: nunca há duas execuções em voo da mesma chave",
  { seed: 20261218 },
  property(
    gen.array(
      gen.record({
        key: gen.constantFrom("alice", "bob", "carol"),
        op: gen.constantFrom("call", "settle"),
      }),
      { minLength: 1, maxLength: 24 },
    ),
    async (ops) => {
      let executions = 0;
      let ignored = 0;
      let completed = 0;
      const inFlight = new Map<string, number>();
      const gates: Array<{ key: string; resolve: () => void }> = [];
      const run = exclusiveBy(
        async (key: string) => {
          executions += 1;
          inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
          await new Promise<void>((resolve) => gates.push({ key, resolve }));
          inFlight.set(key, (inFlight.get(key) ?? 1) - 1);
          completed += 1;
        },
        (key) => key,
      );

      let calls = 0;
      for (const op of ops) {
        if (op.op === "call") {
          calls += 1;
          const pending = run(op.key);
          if (pending === undefined) ignored += 1;
        } else {
          gates.shift()?.resolve();
        }
        // Invariante a cada passo: nenhuma chave com duas execuções em voo.
        // O decremento acontece em microtask (após o settle), então o
        // contador só atrasa — nunca passa de 1.
        for (const [key, count] of inFlight) {
          expect(count, `same-key-in-flight:${key}`).toBeLessThanOrEqual(1);
        }
      }

      // Drena as execuções em voo e aguarda as microtasks de conclusão.
      while (gates.length > 0) gates.shift()!.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      let total = 0;
      for (const count of inFlight.values()) total += count;
      expect(total, "tudo concluído no fim").toBe(0);
      expect(completed, "cada execução concluiu").toBe(executions);
      expect(executions + ignored, "toda chamada ou executa ou é ignorada").toBe(calls);
    },
  ),
);