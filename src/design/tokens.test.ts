import { describe, expect, it } from "vitest";
import css from "./tokens.css?raw";

function themeColors(block: string) {
  const colors: Record<string, string> = {};
  for (const [, name, hex] of block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/giu))
    colors[name] = hex;
  return colors;
}
const [lightBlock, darkBlock] = css.split("@media (prefers-color-scheme: dark)");
const light = themeColors(lightBlock);
const themes = { light, dark: { ...light, ...themeColors(darkBlock) } };

function luminance(hex: string) {
  const [r, g, b] = (hex.slice(1).match(/../gu) ?? []).map((pair) => {
    const value = parseInt(pair, 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const backgrounds = ["canvas", "surface", "raised"];
const textTokens = [
  "ink",
  "text",
  "muted",
  "faint",
  "priority-high",
  "priority-medium",
  "priority-low",
];

describe.each(Object.entries(themes))("%s theme", (_name, colors) => {
  it.each(textTokens)("%s text meets WCAG AA (4.5:1) on every background", (token) => {
    for (const background of backgrounds) {
      expect(
        contrast(colors[token], colors[background]),
        `${token} on ${background}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("control boundaries meet the 3:1 non-text minimum", () => {
    for (const background of ["canvas", "surface"]) {
      expect(contrast(colors.control, colors[background])).toBeGreaterThanOrEqual(3);
    }
  });
});
