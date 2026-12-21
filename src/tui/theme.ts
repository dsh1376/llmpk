/** Terminal background that a palette is made for. */
export type Theme = "dark" | "light";
/** Color roles. Chrome uses the grays; only status and providers carry a hue. */
export type Tone =
  | "text"
  | "strong"
  | "muted"
  | "rule"
  | "selected"
  | "tab"
  | "onTab"
  | "good"
  | "warn"
  | "info"
  | "error";
/** A source color. Without `light` its lightness is adapted to the background. */
export interface Swatch {
  dark: string;
  light?: string;
}
export type Ink = Tone | Swatch;

const PALETTES: Record<Theme, Record<Tone, string>> = {
  dark: {
    text: "#d6d6d3",
    strong: "#ffffff",
    muted: "#a0a09d",
    rule: "#50504e",
    selected: "#333436",
    tab: "#e8e8e6",
    onTab: "#161616",
    good: "#5fbf6b",
    warn: "#e3b341",
    info: "#6cb0f0",
    error: "#f0706a",
  },
  light: {
    text: "#2b2b2a",
    strong: "#000000",
    muted: "#62625d",
    rule: "#c4c4c0",
    selected: "#e4e4e1",
    tab: "#1f1f1e",
    onTab: "#ffffff",
    good: "#1a7f37",
    warn: "#8a5a00",
    info: "#0a66c2",
    error: "#c5322d",
  },
};
/** Common backgrounds: black, VS Code and One Dark; white and Solarized Light. */
export const BACKGROUNDS: Record<Theme, string[]> = {
  dark: ["#000000", "#1e1e1e", "#282c34"],
  light: ["#ffffff", "#fdf6e3"],
};

type Triple = [number, number, number];
const linear = (hex: string): Triple => {
  const channel = (at: number) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return [channel(1), channel(3), channel(5)];
};
const luminance = (hex: string) => {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio of two hex colors. */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function toOklab(hex: string): Triple {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
function fromOklab([light, a, b]: Triple): string {
  const l = (light + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (light - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (light - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const channels = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return `#${channels
    .map((value) => {
      const safe = Math.max(0, Math.min(1, value));
      const encoded = safe <= 0.0031308 ? 12.92 * safe : 1.055 * safe ** (1 / 2.4) - 0.055;
      return Math.round(encoded * 255)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;
}

const MIN_CONTRAST = 3;
/** Below this chroma a source color is a gray and carries no provider hue. */
const GRAY_CHROMA = 0.03;
const adapted = new Map<string, string>();
/** Keep the hue and move only the lightness until the color reads on every background. */
function adapt(hex: string, theme: Theme): string {
  const key = theme + hex;
  const known = adapted.get(key);
  if (known) return known;
  let [light, a, b] = toOklab(hex);
  let result = hex;
  const step = theme === "dark" ? 0.01 : -0.01;
  while (
    BACKGROUNDS[theme].some((background) => contrast(result, background) < MIN_CONTRAST) &&
    light > 0 &&
    light < 1
  ) {
    light += step;
    result = fromOklab([light, a, b]);
  }
  adapted.set(key, result);
  return result;
}
/** The hex color of an ink on a dark or light terminal. */
export function resolveInk(ink: Ink, theme: Theme): string {
  if (typeof ink === "string") return PALETTES[theme][ink];
  if (ink.light) return adapt(theme === "dark" ? ink.dark : ink.light, theme);
  const [, a, b] = toOklab(ink.dark);
  return Math.hypot(a, b) < GRAY_CHROMA ? PALETTES[theme].text : adapt(ink.dark, theme);
}
