/// <reference types="node" />
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { buttonVariants } from "~/components/ui/button";

// O texto do botão destrutivo contra o próprio fundo, com os tokens de verdade.
// A conta é a do WCAG 2; o fundo translúcido senta no papel de cada tema.

type Triple = [number, number, number];
const css = readFileSync("src/solid-ui.css", "utf8");

function token(theme: ":root" | ".dark", name: string): Triple {
  const block = css.slice(css.search(new RegExp(`^\\${theme} \\{`, "m")));
  const [, l, c, h] = new RegExp(`--${name}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`).exec(block)!;
  const angle = (Number(h) * Math.PI) / 180;
  return [Number(l), Number(c) * Math.cos(angle), Number(c) * Math.sin(angle)];
}

const blend = (from: Triple, to: Triple, part: number) =>
  from.map((value, index) => value + (to[index]! - value) * part) as Triple;

function toSrgb([l, a, b]: Triple): Triple {
  const [x, y, z] = [
    (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    (l - 0.0894841775 * a - 1.291485548 * b) ** 3,
  ] as Triple;
  const linear = [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ].map((value) => Math.min(1, Math.max(0, value)));
  return linear.map((value) => (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055)) as Triple;
}

function luminance(color: Triple): number {
  const [r, g, b] = color.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)) as Triple;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Triple, b: Triple): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

const classes = buttonVariants({ variant: "destructive" });
/** Quanto do `destructive` tem o fundo, em cada estado. */
function wash(prefix: string): number {
  const found = new RegExp(`(?:^| )${prefix}bg-destructive/(\\d+)(?: |$)`).exec(classes);
  return Number(found![1]) / 100;
}
const mixed = /text-\[color-mix\(in_oklab,var\(--destructive\),var\(--foreground\)_(\d+)%\)\]/.exec(classes);

describe("the text of the destructive button can be read", () => {
  it.each([
    [":root", "", "background"],
    [":root", "hover:", "background"],
    [".dark", "dark:", "background"],
    [".dark", "dark:hover:", "background"],
    [".dark", "dark:", "card"],
    [".dark", "dark:hover:", "card"],
    // A caixa de conflito das escritas pendentes (`bg-active-item`).
    [":root", "", "sidebar-accent"],
    [":root", "hover:", "sidebar-accent"],
    [".dark", "dark:", "sidebar-accent"],
    [".dark", "dark:hover:", "sidebar-accent"],
  ] as const)("%s %s on %s", (theme, state, paper) => {
    const red = token(theme, "destructive");
    const text = toSrgb(blend(red, token(theme, "foreground"), Number(mixed?.[1] ?? 0) / 100));
    const behind = blend(toSrgb(token(theme, paper)), toSrgb(red), wash(state));
    expect(contrast(text, behind)).toBeGreaterThanOrEqual(4.5);
  });
});
