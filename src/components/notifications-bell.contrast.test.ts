/// <reference types="node" />
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { DOT, READ_TEXT, TONES } from "~/components/notifications-bell";

// O ícone do aviso contra o quadro dele, com os tokens de verdade. A conta é a do
// WCAG 2; o quadro translúcido senta no papel do painel (`popover`).

type Triple = [number, number, number];
const files = ["src/solid-ui.css", "src/index.css"].map((path) => readFileSync(path, "utf8"));

/** O token no tema, em Oklab, e quanto dele se vê. */
function oklab(theme: ":root" | ".dark", name: string): { alpha: number; lab: Triple } {
  const blocks = (at: string) =>
    files.flatMap((css) => [...css.matchAll(new RegExp(`^\\${at} \\{([^}]*)\\}`, "gm"))].map(([, block]) => block!));
  for (const block of blocks(theme)) {
    const found = new RegExp(`--${name}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)(?: / ([\\d.]+)%)?\\)`).exec(block);
    if (!found) continue;
    const angle = (Number(found[3]) * Math.PI) / 180;
    const chroma = Number(found[2]);
    return {
      alpha: Number(found[4] ?? 100) / 100,
      lab: [Number(found[1]), chroma * Math.cos(angle), chroma * Math.sin(angle)],
    };
  }
  // A mistura fica só no `:root`: as cores dela é que mudam com o tema.
  for (const block of blocks(":root")) {
    const mix = new RegExp(`--${name}: color-mix\\(in oklab, var\\(--([a-z-]+)\\), var\\(--([a-z-]+)\\) ([\\d.]+)%\\)`).exec(block);
    if (!mix) continue;
    const [base, other] = [oklab(theme, mix[1]!).lab, oklab(theme, mix[2]!).lab];
    const share = Number(mix[3]) / 100;
    return { alpha: 1, lab: base.map((value, at) => value * (1 - share) + other[at]! * share) as Triple };
  }
  throw new Error(`no token ${name} in ${theme}`);
}

/** O token no tema, em sRGB, e quanto dele se vê. */
function token(theme: ":root" | ".dark", name: string): { alpha: number; rgb: Triple } {
  const { alpha, lab } = oklab(theme, name);
  return { alpha, rgb: toSrgb(lab) };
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

/** A classe que vale no tema: a do escuro, se houver. */
function part(classes: string, theme: ":root" | ".dark", kind: "bg" | "text"): { name: string; wash: number } {
  const found = (prefix: string) => new RegExp(`(?:^| )${prefix}${kind}-([a-z-]+)(?:/(\\d+))?(?: |$)`).exec(classes);
  const [, name, wash] = (theme === ".dark" ? found("dark:") : null) ?? found("")!;
  return { name: name!, wash: Number(wash ?? 100) / 100 };
}

describe("the icon of a notice can be seen on its square", () => {
  it.each(
    ([":root", ".dark"] as const).flatMap((theme) => (["error", "warning", "suggestion"] as const).map((severity) => [theme, severity] as const)),
  )("%s %s", (theme, severity) => {
    const icon = part(TONES[severity], theme, "text");
    const square = part(TONES[severity], theme, "bg");
    const paper = token(theme, "popover").rgb;
    const color = token(theme, square.name);
    const behind = paper.map((value, at) => value + (color.rgb[at]! - value) * color.alpha * square.wash) as Triple;
    const [low, high] = [luminance(token(theme, icon.name).rgb), luminance(behind)].sort((x, y) => x - y) as [number, number];
    expect((high + 0.05) / (low + 0.05)).toBeGreaterThanOrEqual(3);
  });
});

describe("the dot of an unread notice can be seen on the panel", () => {
  it.each([":root", ".dark"] as const)("%s", (theme) => {
    const seen = luminance(token(theme, part(DOT, theme, "bg").name).rgb);
    const [low, high] = [seen, luminance(token(theme, "popover").rgb)].sort((x, y) => x - y) as [number, number];
    expect((high + 0.05) / (low + 0.05)).toBeGreaterThanOrEqual(3);
  });
});

describe("the text of a read notice is dimmer and can still be read", () => {
  it.each([":root", ".dark"] as const)("%s", (theme) => {
    const { name, wash } = part(READ_TEXT, theme, "text");
    const paper = token(theme, "popover").rgb;
    const full = token(theme, name).rgb;
    const contrast = (alpha: number) => {
      const seen = paper.map((value, at) => value + (full[at]! - value) * alpha) as Triple;
      const [low, high] = [luminance(seen), luminance(paper)].sort((x, y) => x - y) as [number, number];
      return (high + 0.05) / (low + 0.05);
    };
    expect(contrast(wash)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(wash)).toBeLessThan(contrast(1) * 0.7);
  });
});
