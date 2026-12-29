/// <reference types="node" />
import { readFileSync, readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

// `--on-muted` against `--muted`, with the real tokens. The jsdom cannot
// compute `color-mix`, so the mix is computed here in Oklab, as the browser
// does, and the contrast is the WCAG 2 ratio.

type Triple = [number, number, number];
const files = ["src/solid-ui.css", "src/index.css"].map((path) => readFileSync(path, "utf8"));
const indexCss = files[1]!;

function token(theme: ":root" | ".dark", name: string): Triple {
  for (const css of files) {
    for (const [, block] of css.matchAll(new RegExp(`^\\${theme} \\{([^}]*)\\}`, "gm"))) {
      const found = new RegExp(`--${name}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)(?: / [\\d.]+%)?\\)`).exec(block!);
      if (!found) continue;
      const angle = (Number(found[3]) * Math.PI) / 180;
      return [Number(found[1]), Number(found[2]) * Math.cos(angle), Number(found[2]) * Math.sin(angle)] as Triple;
    }
  }
  throw new Error(`no token ${name} in ${theme}`);
}

function toSrgb([l, a, b]: Triple): Triple {
  const [x, y, z] = [
    (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    (l - 0.0894841775 * a - 1.291485548 * b) ** 3,
  ] as Triple;
  return [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ]
    .map((value) => Math.min(1, Math.max(0, value)))
    .map((value) => (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055)) as Triple;
}

function luminance(color: Triple): number {
  const [r, g, b] = color.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)) as Triple;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(fore: Triple, back: Triple): number {
  const [low, high] = [luminance(toSrgb(fore)), luminance(toSrgb(back))].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** The `--on-muted` formula as written in `src/index.css`, as a foreground share. */
function onMutedForegroundShare(): number {
  const [, block] = /^:root \{([^}]*)\}/m.exec(indexCss) ?? [];
  const found = /--on-muted:\s*color-mix\(\s*in oklab\s*,\s*var\(--muted-foreground\)\s*,\s*var\(--foreground\)\s*(\d+(?:\.\d+)?)%\s*\)/.exec(block ?? "");
  if (!found) throw new Error("--on-muted is not the color-mix of muted-foreground and foreground in :root");
  return Number(found[1]) / 100;
}

describe("--on-muted on --muted", () => {
  it.each([":root", ".dark"] as const)("%s can be read (at least 4.5:1)", (theme) => {
    const share = onMutedForegroundShare();
    const mixed = token(theme, "muted-foreground").map((value, at) => value * (1 - share) + token(theme, "foreground")[at]! * share) as Triple;
    expect(contrast(mixed, token(theme, "muted"))).toBeGreaterThanOrEqual(4.5);
  });

  it("muted-foreground alone fails in the light theme, so the old value would fail", () => {
    expect(contrast(token(":root", "muted-foreground"), token(":root", "muted"))).toBeLessThan(4.5);
  });

  it("is wired as a utility and as the action-card alias", () => {
    expect(indexCss).toContain("--color-on-muted: var(--on-muted);");
    expect(indexCss).toContain("--asking-muted-foreground: var(--on-muted);");
  });
});

describe("fixed bg-muted does not pair with text-muted-foreground", () => {
  it("no class string in src/**/*.tsx carries both", () => {
    const offenders: string[] = [];
    for (const file of readdirSync("src", { recursive: true, encoding: "utf8" }).filter(
      (path) => path.endsWith(".tsx") && path !== "on-muted.test.ts",
    )) {
      const source = readFileSync(`src/${file}`, "utf8");
      for (const match of source.matchAll(/"([^"]*)"|'([^']*)'|`([^`]*)`/g)) {
        const tokens = (match[1] ?? match[2] ?? match[3] ?? "").split(/\s+/);
        // Exact tokens only: `hover:bg-muted`, `bg-muted/50` and
        // `dark:hover:bg-muted` are not the fixed background.
        if (tokens.includes("bg-muted") && tokens.includes("text-muted-foreground")) {
          offenders.push(`src/${file}: ${match[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
