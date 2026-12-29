import { render } from "@solidjs/web";
import { createEffect, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/vitest";

import { switchLocale, type Locale } from "~/lib/i18n";
import { cn, formatBytes, highlightSegments } from "~/lib/utils";

const LOCALES = ["en", "pt-BR", "es"] as const;

/** Troca o idioma, espera o flush do Solid 2 e restaura `en` ao fim. */
function withLocale<T>(locale: Locale, run: () => T): T {
  switchLocale(locale);
  flush();
  try {
    return run();
  } finally {
    switchLocale("en");
    flush();
  }
}

afterEach(() => {
  switchLocale("en");
  flush();
  document.body.innerHTML = "";
});

describe("cn", () => {
  it("junta nomes de classe", () => {
    expect(cn("a", "b")).toBe("a b");
  });

  it("ignora valores falsy (condicionais)", () => {
    expect(cn("a", false && "x", null, undefined, "", "c")).toBe("a c");
  });

  it("resolve conflitos do tailwind mantendo a última classe", () => {
    expect(cn("p-2", "p-4")).toBe("p-4");
    expect(cn("text-sm", "text-lg")).toBe("text-lg");
  });

  it("`text-on-muted` vence a cor de base do componente e não apaga o tamanho", () => {
    // O `Chip`/`Badge` entra com `text-secondary-foreground` + `text-xs`.
    expect(cn("text-xs text-secondary-foreground bg-secondary", "bg-muted text-on-muted")).toBe(
      "text-xs bg-muted text-on-muted",
    );
    expect(cn("text-muted-foreground", "text-on-muted")).toBe("text-on-muted");
  });

  it("aceita arrays e objetos (api do clsx)", () => {
    expect(cn(["a", "b"], { c: true, d: false })).toBe("a b c");
  });
});

describe("highlightSegments", () => {
  const marks = (q: string, t: string) =>
    highlightSegments(q, t)
      .filter((s) => s.match)
      .map((s) => s.text);

  it("highlights each query term independently across a path (the mcp-parity bug)", () => {
    // `mcp parity` is not a contiguous substring of the path, but both terms are.
    const segs = highlightSegments("mcp parity", "engine-cli-mcp-admin-parity.md");
    expect(marks("mcp parity", "engine-cli-mcp-admin-parity.md")).toEqual(["mcp", "parity"]);
    // Round-trips to the original text.
    expect(segs.map((s) => s.text).join("")).toBe("engine-cli-mcp-admin-parity.md");
  });

  it("is case-insensitive", () => {
    expect(marks("MCP", "the mcp surface")).toEqual(["mcp"]);
  });

  it("prefers the longer term when terms overlap", () => {
    expect(marks("ui ui-refresh", "ui-refresh-scroll")).toEqual(["ui-refresh"]);
  });

  it("returns the whole text as a single plain segment for an empty query", () => {
    expect(highlightSegments("   ", "abc")).toEqual([{ match: false, text: "abc" }]);
  });

  it("leaves non-matching text untouched", () => {
    expect(marks("zzz", "abc")).toEqual([]);
  });
});

describe("formatBytes: casos determinísticos", () => {
  it("en: B sem decimal, acima de 1024 com 1 decimal; degenerados viram travessão", () => {
    withLocale("en", () => {
      expect(formatBytes(0)).toBe("0 B");
      expect(formatBytes(1023)).toBe("1023 B");
      expect(formatBytes(1024)).toBe("1.0 KB");
      expect(formatBytes(1536)).toBe("1.5 KB");
      expect(formatBytes(null)).toBe("—");
      expect(formatBytes(-5)).toBe("—");
      expect(formatBytes(Number.NaN)).toBe("—");
    });
  });

  it.each(["pt-BR", "es"] as const)("%s: separador decimal é vírgula", (locale) => {
    withLocale(locale, () => {
      expect(formatBytes(1024)).toBe("1,0 KB");
      expect(formatBytes(1536)).toBe("1,5 KB");
    });
  });

  it("1023 fica `1023 B` nos três idiomas", () => {
    for (const locale of LOCALES) {
      withLocale(locale, () => expect(formatBytes(1023)).toBe("1023 B"));
    }
  });

  it("trocar de idioma com a tela aberta atualiza o número montado", () => {
    const host = document.body.appendChild(document.createElement("div"));
    function Size() {
      const element = document.createElement("p");
      createEffect(
        () => formatBytes(1536),
        (text) => {
          element.textContent = text;
        },
      );
      return element;
    }
    const dispose = render(() => Size(), host);
    try {
      withLocale("en", () => expect(host.textContent).toBe("1.5 KB"));
      withLocale("pt-BR", () => expect(host.textContent).toBe("1,5 KB"));
      withLocale("es", () => expect(host.textContent).toBe("1,5 KB"));
    } finally {
      dispose();
    }
  });
});

// --- formatBytes: propriedades Tear (/pbt) ------------------------------------

// Domínio lido dos chamadores (server-overview e afins): bytes do filesystem
// (inteiro ≥ 0) ou null (filesystem ilegível). Hostis entram como classe:
// NaN, ±Infinity, negativos, -0, MAX_VALUE e a fronteira exponencial de
// toFixed (≥ 1e21).
const bytesGen = gen.oneOf(
  gen.int(0, 1024 * 1024 * 2),
  gen.int(1024 * 1024 - 2, 1024 * 1024 + 2),
  gen.int(1024 ** 3 - 2, 1024 ** 3 + 2),
  gen.constantFrom(
    0,
    1,
    1023,
    1024,
    1025,
    1024 ** 2,
    1024 ** 3,
    1024 ** 4,
    1024 ** 5,
    1e21,
    Number.MAX_VALUE,
  ),
);

const unitOf = (s: string) => s.slice(s.lastIndexOf(" ") + 1);
// O separador decimal é o do idioma (vírgula em pt-BR/es): normaliza antes
// de ler, senão parseFloat("1,5") leria 1 e a monotonicidade perderia força.
const numOf = (s: string) => Number.parseFloat(s.slice(0, s.lastIndexOf(" ")).replace(",", "."));

propTest(
  "formatBytes: monotônico no valor numérico dentro da mesma unidade",
  { seed: 20261217 },
  property(
    // Pares próximos (delta 0..3): a monotonicidade só tem mordida em pares
    // vizinhos — transformações de escala/limite preservam a ordem e só um
    // mapeamento não-monotônico inverte.
    gen
      .tuple(bytesGen, gen.constantFrom(0, 1, 2, 3))
      .map(([base, delta]) => [base, base + delta] as const),
    ([a, b]) => {
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      for (const locale of LOCALES) {
        withLocale(locale, () => {
          const sLo = formatBytes(lo);
          const sHi = formatBytes(hi);
          if (unitOf(sLo) !== unitOf(sHi)) return; // mudou de unidade: numérico não compara
          expect(numOf(sLo), `${locale}: ${lo} vs ${hi} (${sLo} / ${sHi})`).toBeLessThanOrEqual(numOf(sHi));
        });
      }
    },
  ),
);

propTest(
  "formatBytes: nunca emite NaN/undefined; null, negativo e não finito viram travessão",
  { seed: 20261217 },
  property(
    gen.oneOf(
      bytesGen,
      gen.constantFrom(null, undefined, Number.NaN, Number.NEGATIVE_INFINITY, -1, -0.5, -0),
    ),
    (value) => {
      for (const locale of LOCALES) {
        withLocale(locale, () => {
          const out = formatBytes(value as number | null | undefined);
          expect(out).not.toContain("NaN");
          expect(out).not.toContain("undefined");
          const degenerate =
            value === null ||
            value === undefined ||
            typeof value !== "number" ||
            !Number.isFinite(value) ||
            value < 0;
          if (degenerate) {
            // Contrato do código atual: travessão. -0 não é < 0 => cai na forma.
            expect(out).toBe("—");
          } else {
            expect(out, `${locale}: formatBytes(${value})`).toMatch(
              /^(\d+([\.,]\d+)?|\d+([\.,]\d+)?e[+-]\d+) (B|KB|MB|GB|TB)$/,
            );
          }
        });
      }
    },
  ),
);
