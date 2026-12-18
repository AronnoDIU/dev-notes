const LIGHT = "#ffffff";
const DARK = "#1a1e22";

function luminance(hex: string) {
  const value = hex.replace("#", "");
  const full = value.length === 3 ? [...value].map((digit) => digit + digit).join("") : value;
  const channels = (full.match(/../gu) ?? ["00", "00", "00"]).map((pair) => {
    const channel = parseInt(pair, 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

/** The label color with the higher contrast on a user-picked accent fill. */
export function onAccentColor(accent: string) {
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/iu.test(accent)) return LIGHT;
  const fill = luminance(accent);
  const againstLight = (1 + 0.05) / (fill + 0.05);
  const againstDark = (fill + 0.05) / (luminance(DARK) + 0.05);
  return againstLight >= againstDark ? LIGHT : DARK;
}
