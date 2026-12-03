// Draws the Symbolon logo from numbers: the mark's geometry and the lockup's proportions. `pnpm assets` writes
// every logo file from here; docs/guidelines/brand.md#logo explains the construction.

/** A drawing and the size of the box it sits in, with its origin at 0, 0. */
export interface Logo {
  width: number;
  height: number;
  /** The SVG elements that draw it, in its own coordinates. */
  body: string;
}

/** The mark's construction: the disc and the squared S that splits it. All values are grid units. */
export interface MarkGeometry {
  /** The y of the centre line of the S's upper bar on the 48-unit grid; the disc's top is at 2. */
  bar: number;
  /** The x of the centre line of the S's left upright on the 48-unit grid; the disc's left edge is at 2. */
  upright: number;
  /** Width of the gap the S cuts. */
  gap: number;
}

/** The disc: radius 22 around 24, 24, on a 48-unit grid. The mark's box is the disc's, 44 units square. */
const CENTRE = 24;
const RADIUS = 22;
export const MARK_SIZE = 2 * RADIUS;

/** The regular mark, and the small one for 24 px and below, whose wider gap stays open at 16 px. */
export const MARKS = {
  regular: { bar: 13, upright: 16, gap: 4.5 },
  small: { bar: 11, upright: 14, gap: 7 },
} as const satisfies Record<string, MarkGeometry>;

export type MarkSize = keyof typeof MARKS;

/**
 * Newsreader's ascender, the height of the "b" and "l", at the size `wordmark-outlines.svg` was outlined at.
 * The mark is sized from it.
 */
const ASCENDER = 74.3;
/** How far the disc passes the ascender line above and the baseline below, as round letters do. */
const OVERSHOOT = 1.2;
/**
 * In the lockup, the gap between the mark and "ymbolon", as a multiple of the mark's diameter: a letter's spacing,
 * because the mark stands for the S.
 */
const LOCKUP_GAP = 0.09;

/** Rounds to three decimals, which keeps the files short and changes nothing visible. */
export const round = (n: number): number => Math.round(n * 1000) / 1000;

/** Where the mark's box goes: its top-left corner and its side, in the output's units. */
interface Placement {
  x: number;
  y: number;
  size: number;
}

/**
 * Draws the two halves of the mark as one path, placed in a box.
 *
 * The S's gap runs from the disc's edge along the upper bar, down the left upright, across the middle, down
 * the right upright and along the lower bar to the opposite edge. The lower half is the upper half turned
 * 180° about the centre, so the two halves are identical, like the two pieces of a broken token.
 *
 * @param geometry - The S's construction.
 * @param place - Where the mark's 44-unit box goes and how large it is.
 * @returns The path data, absolute coordinates only.
 */
export function markPath(geometry: MarkGeometry, place: Placement): string {
  const { bar, upright, gap } = geometry;
  const k = place.size / MARK_SIZE;
  const h = gap / 2;
  const at = (x: number, y: number) =>
    `${round(place.x + (x - CENTRE + RADIUS) * k)} ${round(place.y + (y - CENTRE + RADIUS) * k)}`;
  const turn = (x: number, y: number): [number, number] => [2 * CENTRE - x, 2 * CENTRE - y];
  const arc = `A${round(RADIUS * k)} ${round(RADIUS * k)} 0 0 1 `;

  // The upper half's outline: along the gap's upper edge, then back along the disc's edge.
  const top = bar - h;
  const bottom = 2 * CENTRE - bar - h;
  const right = CENTRE + Math.sqrt(RADIUS ** 2 - (top - CENTRE) ** 2);
  const left = CENTRE - Math.sqrt(RADIUS ** 2 - (bottom - CENTRE) ** 2);
  const half: [number, number][] = [
    [right, top],
    [upright - h, top],
    [upright - h, CENTRE + h],
    [2 * CENTRE - upright - h, CENTRE + h],
    [2 * CENTRE - upright - h, bottom],
    [left, bottom],
  ];
  const draw = (points: [number, number][]) =>
    `M${at(...points[0]!)}` +
    points
      .slice(1)
      .map((p) => `L${at(...p)}`)
      .join("") +
    `${arc}${at(...points[0]!)}Z`;
  return draw(half) + draw(half.map((p) => turn(...p)));
}

/**
 * Draws the mark in a 44-unit square.
 *
 * @param size - `regular`, or `small` for 24 px and below.
 * @param fill - The color.
 * @returns The mark.
 */
export function mark(size: MarkSize, fill: string): Logo {
  return {
    width: MARK_SIZE,
    height: MARK_SIZE,
    body: `<path fill="${fill}" d="${markPath(MARKS[size], { x: 0, y: 0, size: MARK_SIZE })}"/>`,
  };
}

/** The letters "ymbolon", outlined: their path and the box they were outlined in, baseline at y = 0. */
export interface Wordmark {
  x: number;
  y: number;
  width: number;
  height: number;
  d: string;
}

/**
 * Reads `scripts/wordmark-outlines.svg`: one path of absolute `M`, `L`, `Q` and `Z` commands.
 *
 * @param svg - The file's contents.
 * @returns The outline and its box.
 * @throws {Error} When the file has no viewBox or no path, or the path uses another command.
 */
export function parseWordmark(svg: string): Wordmark {
  const viewBox = /viewBox="([-\d. ]+)"/.exec(svg);
  const path = / d="([^"]+)"/.exec(svg);
  if (!viewBox || !path) {
    throw new Error("The wordmark outline needs a viewBox and one path.");
  }
  if (/[^MLQZ\d\s.-]/.test(path[1]!)) {
    throw new Error("The wordmark outline may use only absolute M, L, Q and Z commands.");
  }
  const [x, y, width, height] = viewBox[1]!.split(" ").map(Number) as [number, number, number, number];
  return { x, y, width, height, d: path[1]! };
}

/**
 * Moves a path of absolute commands, so the files need no `transform`.
 *
 * @param d - Path data whose numbers are all x, y pairs.
 * @param dx - Horizontal offset.
 * @param dy - Vertical offset.
 * @returns The moved path.
 */
export function translatePath(d: string, dx: number, dy: number): string {
  let index = 0;
  return d.replace(/-?(?:\d+(?:\.\d*)?|\.\d+)/g, (n) => String(round(Number(n) + (index++ % 2 === 0 ? dx : dy))));
}

/**
 * Draws the logo: the mark standing in for the S, then "ymbolon". The disc spans the letters' ascender to their
 * baseline, the height of Newsreader's capital S, and passes each by the overshoot of a round letter.
 *
 * @param wordmark - The outlined "ymbolon".
 * @param inks - The mark's color and the letters' color.
 * @param inks.mark - The mark's color.
 * @param inks.text - The letters' color.
 * @returns The logo, its box from the disc's top to the descender of the "y".
 */
export function lockup(wordmark: Wordmark, inks: { mark: string; text: string }): Logo {
  const diameter = ASCENDER + 2 * OVERSHOOT;
  const baseline = ASCENDER + OVERSHOOT;
  const left = diameter + LOCKUP_GAP * diameter;
  const descent = wordmark.y + wordmark.height;
  return {
    width: round(left + wordmark.width),
    height: round(baseline + descent),
    body:
      `<path fill="${inks.mark}" d="${markPath(MARKS.regular, { x: 0, y: 0, size: diameter })}"/>` +
      `<path fill="${inks.text}" d="${translatePath(wordmark.d, left - wordmark.x, baseline)}"/>`,
  };
}

/**
 * Draws the app icon: the mark on a dark plate with rounded corners.
 *
 * @param size - `regular`, or `small` for the favicon and icons of 24 px and below.
 * @param inks - The plate's color and the mark's color.
 * @param inks.plate - The plate's color.
 * @param inks.mark - The mark's color.
 * @returns A 1024-unit square.
 */
export function appIcon(size: MarkSize, inks: { plate: string; mark: string }): Logo {
  const side = 1024;
  // The family's plate: corners at 22.5% of the side; the mark at 62%, or 72% for the small one.
  const markSide = side * (size === "small" ? 0.72 : 0.62);
  const offset = (side - markSide) / 2;
  return {
    width: side,
    height: side,
    body:
      `<rect width="${side}" height="${side}" rx="${round(side * 0.225)}" fill="${inks.plate}"/>` +
      `<path fill="${inks.mark}" d="${markPath(MARKS[size], { x: offset, y: offset, size: markSide })}"/>`,
  };
}

/**
 * Wraps a logo in a standalone SVG document.
 *
 * @param logo - The logo.
 * @returns The file's contents.
 */
export function toSvg(logo: Logo): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${logo.width} ${logo.height}">${logo.body}</svg>\n`;
}
