import { describe, expect, it } from "vitest";

import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/vitest";

import {
  formatDateTime,
  formatRelative,
  fromMicros,
  fromRfc3339,
  fromUnixSeconds,
} from "~/lib/datetime";

// Testes das regras puras de tempo (camada /pbt, dentro do `npm test`).
// Domínio lido dos chamadores antes de fixar os geradores:
// - o engine manda µs como inteiro (i64; access.tsx, users.tsx);
// - checkpoints mandam segundos inteiros (backups.tsx, server-ops.tsx), mas o
//   gerador cobre segundos fracionários como classe hostil;
// - RFC 3339 vem como string (scope-sessions.tsx, audit.tsx);
// - formatDateTime/formatRelative recebem o que os construtores devolvem:
//   `Date` válido ou `null` (os construtores nunca devolvem Invalid Date).

const NOW_MICROS = 1_765_929_600_000_000; // 2025-12-17T00:00:00Z exato
const DAY_MICROS = 86_400_000_000;

// Ruídos de string para fromRfc3339: vazia, lixo e data impossível. (Sem
// caso "sem fuso": o parser de Date aceita `2026-08-29T12:00:00` como hora
// local — é um instante válido, não ruído.)
const badRfc3339Gen = gen.constantFrom(
  "",
  "lixo",
  "2026-13-45T99:99:99Z",
  null,
  undefined,
);

// Inputs de formatRelative: o que os chamadores passam (Date dos construtores
// e string de handoff) + números epoch finitos. NaN/±Infinity cobrem a classe
// hostil de `number`.
const relativeInputGen = gen.oneOf(
  gen.int(1_600_000_000_000, 1_900_000_000_000).map((ms) => new Date(ms)),
  gen.constant(new Date(0)),
  gen.constant(new Date(8.64e15)),
  gen.constant(new Date(-8.64e15)),
  gen.constant(null),
  gen.constant(undefined),
  gen.int(1_600_000_000_000, 1_900_000_000_000),
  gen.constant(Number.NaN),
  gen.constant(Number.POSITIVE_INFINITY),
  gen.constant(Number.NEGATIVE_INFINITY),
  gen.constant("2026-10-12T14:00:00Z"),
  gen.constant("lixo"),
  gen.constant(""),
);

describe("datetime: casos determinísticos", () => {
  it("os três construtores leem o mesmo instante (µs, s, RFC 3339)", () => {
    const micros = fromMicros(1_765_929_600_000_000);
    const seconds = fromUnixSeconds(1_765_929_600);
    const rfc = fromRfc3339("2025-12-17T00:00:00.000Z");
    expect(micros?.valueOf()).toBe(1_765_929_600_000);
    expect(seconds?.valueOf()).toBe(1_765_929_600_000);
    expect(rfc?.valueOf()).toBe(1_765_929_600_000);
  });

  it("nulos e não finitos devolvem null", () => {
    expect(fromMicros(null)).toBeNull();
    expect(fromMicros(undefined)).toBeNull();
    expect(fromMicros(Number.NaN)).toBeNull();
    expect(fromMicros(Number.POSITIVE_INFINITY)).toBeNull();
    expect(fromUnixSeconds(Number.NEGATIVE_INFINITY)).toBeNull();
    expect(fromRfc3339("lixo")).toBeNull();
    expect(fromRfc3339("")).toBeNull();
    expect(fromRfc3339(null)).toBeNull();
  });

  it("nulo vira travessão nos formatadores", () => {
    expect(formatDateTime(null)).toBe("—");
    expect(formatRelative(null)).toBe("—");
    expect(formatRelative(undefined)).toBe("—");
  });

  it("±Infinity em formatRelative não lança (contraexemplo da propriedade; antes: RangeError)", () => {
    // O guard de NaN existia; ±Infinity vazava para Intl.RelativeTimeFormat,
    // que lança RangeError. Corrigido com !Number.isFinite (mesmo ramo do NaN).
    expect(formatRelative(Number.POSITIVE_INFINITY)).toBe("Infinity");
    expect(formatRelative(Number.NEGATIVE_INFINITY)).toBe("-Infinity");
  });
});

// --- Propriedades Tear (/pbt) ------------------------------------------------

propTest(
  "os três construtores concordam no mesmo instante (s inteiro => µs, s e RFC 3339)",
  { seed: 20261217 },
  property(gen.int(-(2 ** 31), 2 ** 31), (seconds) => {
    const fromUs = fromMicros(seconds * 1_000_000);
    const fromSec = fromUnixSeconds(seconds);
    const fromRfc = fromRfc3339(new Date(seconds * 1000).toISOString());
    expect(fromUs, `fromMicros(${seconds})`).not.toBeNull();
    expect(fromSec, `fromUnixSeconds(${seconds})`).not.toBeNull();
    expect(fromRfc, `fromRfc3339(${seconds})`).not.toBeNull();
    expect(fromUs!.valueOf()).toBe(fromSec!.valueOf());
    expect(fromUs!.valueOf()).toBe(fromRfc!.valueOf());
  }),
);

propTest(
  "segundos fracionários: fromUnixSeconds fica a ≤ 2 ms do instante em µs",
  { seed: 20261217 },
  property(gen.int(NOW_MICROS - DAY_MICROS, NOW_MICROS), (micros) => {
    const fromUs = fromMicros(micros);
    const fromSec = fromUnixSeconds(micros / 1_000_000);
    expect(fromUs).not.toBeNull();
    expect(fromSec).not.toBeNull();
    // Truncamento de ms + arredondamento de dupla em µs/1e6*1000 ficam abaixo
    // de 1 ms; a tolerância de 2 ms ainda reprime qualquer troca de unidade
    // (µs↔s↔ms erram por 3 ordens de grandeza).
    expect(Math.abs(fromUs!.valueOf() - fromSec!.valueOf()), `µs=${micros}`).toBeLessThanOrEqual(2);
  }),
);

propTest(
  "nulos e não finitos devolvem null sem exceção (µs, s e RFC 3339)",
  { seed: 20261217 },
  property(
    gen.oneOf(
      // 9e18 µs (= 9e15 ms) passa do teto de Date => Invalid => null.
      gen.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 9e18),
      gen.constant(null),
      gen.constant(undefined),
    ),
    gen.oneOf(
      gen.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 9e21),
      gen.constant(null),
      gen.constant(undefined),
    ),
    badRfc3339Gen,
    (badNumber, badNullable, badString) => {
      expect(() => fromMicros(badNumber as number)).not.toThrow();
      expect(() => fromUnixSeconds(badNumber as number)).not.toThrow();
      expect(fromMicros(badNumber as number)).toBeNull();
      expect(fromUnixSeconds(badNumber as number)).toBeNull();

      expect(() => fromMicros(badNullable as number)).not.toThrow();
      expect(() => fromUnixSeconds(badNullable as number)).not.toThrow();
      expect(fromMicros(badNullable as number)).toBeNull();
      expect(fromUnixSeconds(badNullable as number)).toBeNull();

      expect(() => fromRfc3339(badString as string)).not.toThrow();
      expect(fromRfc3339(badString as string)).toBeNull();
    },
  ),
);

propTest(
  "formatDateTime/formatRelative não lançam para nenhuma entrada do domínio",
  { seed: 20261217 },
  property(relativeInputGen, (value) => {
    // formatDateTime só recebe o que os construtores produzem: Date válido ou null.
    if (value instanceof Date) {
      expect(() => formatDateTime(value)).not.toThrow();
    }
    expect(() => formatRelative(value)).not.toThrow();
  }),
);

propTest(
  "formatDateTime não lança para Date válido ou null (domínio dos construtores)",
  { seed: 20261217 },
  property(
    gen.oneOf(
      gen.int(-(2 ** 31), 2 ** 31).map((s) => new Date(s * 1000)),
      gen.constant(new Date(0)),
      gen.constant(new Date(8.64e15)),
      gen.constant(new Date(-8.64e15)),
      gen.constant(null),
    ),
    (date) => {
      const out = formatDateTime(date);
      expect(typeof out).toBe("string");
      expect(out.length).toBeGreaterThan(0);
    },
  ),
);