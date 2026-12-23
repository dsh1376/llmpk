import { access } from "node:fs/promises";
import { join } from "node:path";
import { clean, widthOf } from "./layout.ts";
import type { Line } from "./text.ts";
import { BACKGROUNDS, resolveInk, type Theme } from "./theme.ts";

const CELL = { width: 9, height: 18 };
const escapeXml = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c,
  );

const BLOCK = /^[▁-█▌░▒▓]$/;
/** Opacity of the shaded blocks. */
const SHADES: Record<string, number> = { "░": 0.25, "▒": 0.5, "▓": 0.75 };
/** Fonts leave gaps between block characters, so an image draws them as shapes. */
function block(character: string, x: number, y: number, color: string): string {
  const eighths = character <= "█" ? character.charCodeAt(0) - 0x2580 : 8;
  const height = (eighths * CELL.height) / 8;
  const width = character === "▌" ? CELL.width / 2 : CELL.width;
  const opacity = SHADES[character] ? ` fill-opacity="${SHADES[character]}"` : "";
  return `<rect x="${x * CELL.width}" y="${(y + 1) * CELL.height - height}" width="${width}" height="${height}" fill="${color}"${opacity} shape-rendering="crispEdges"/>`;
}

/** Draw terminal lines as an SVG image. Each run keeps its cell position in any font. */
export function linesToSvg(title: string, lines: Line[], theme: Theme): string {
  const width = Math.max(
    widthOf(title) + 2,
    ...lines.map((line) => line.reduce((sum, part) => sum + widthOf(part.text), 0)),
  );
  const shapes: string[] = [];
  const text = (x: number, y: number, value: string, color: string, bold?: boolean) =>
    shapes.push(
      `<text x="${x * CELL.width}" y="${y * CELL.height + 14}" fill="${color}"${bold ? ' font-weight="700"' : ""} textLength="${widthOf(value) * CELL.width}" lengthAdjust="spacingAndGlyphs">${escapeXml(value)}</text>`,
    );
  text(1, 0, title, resolveInk("strong", theme), true);
  for (const [row, line] of lines.entries()) {
    let x = 0;
    for (const part of line) {
      const value = clean(part.text);
      const cells = widthOf(value);
      if (part.bg)
        shapes.push(
          `<rect x="${x * CELL.width}" y="${(row + 2) * CELL.height}" width="${cells * CELL.width}" height="${CELL.height}" fill="${resolveInk(part.bg, theme)}"/>`,
        );
      const color = resolveInk(part.color ?? "text", theme);
      let at = x;
      for (const run of value.split(/([▁-█▌░▒▓]| {2,})/)) {
        if (BLOCK.test(run)) shapes.push(block(run, at, row + 2, color));
        else if (run.trim()) {
          const start = run.length - run.trimStart().length;
          text(at + start, row + 2, run.trim(), color, part.bold);
        }
        at += widthOf(run);
      }
      x += cells;
    }
  }
  const size = [width * CELL.width, (lines.length + 2) * CELL.height];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size.join(" ")}" width="${size[0]}" height="${size[1]}" font-family="Menlo, Consolas, 'DejaVu Sans Mono', monospace" font-size="15" xml:space="preserve">
<rect width="100%" height="100%" fill="${BACKGROUNDS[theme][0]}"/>
${shapes.join("\n")}
</svg>
`;
}

/** Write the image to the working directory under a free name and return the name. */
export async function saveImage(
  name: string,
  svg: string,
  directory = process.cwd(),
  prefix = "slopalytics",
) {
  for (let i = 1; ; i++) {
    const file = `${prefix}-${name}${i > 1 ? `-${i}` : ""}.svg`;
    const exists = await access(join(directory, file)).then(
      () => true,
      () => false,
    );
    if (exists) continue;
    await Bun.write(join(directory, file), svg);
    return file;
  }
}
