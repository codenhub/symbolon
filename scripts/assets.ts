// Writes every generated brand file under `assets/`: the logos, the app icons and favicon, and the animated
// marks, all from scripts/logo.ts. Run `pnpm assets` after changing the logo or a brand color; scripts/assets.test.ts
// fails while a committed file differs from what this would write. docs/guidelines/brand.md lists the files.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { MARK_SIZE, MARKS, appIcon, lockup, mark, markPath, parseWordmark, toSvg } from "./logo.ts";

/** The brand colors docs/guidelines/brand.md#colors records, as their sRGB hex values. */
export const COLORS = {
  verdigris: "#06726e",
  verdigrisLight: "#51cec7",
  ink: "#0a0a0a",
  paper: "#fafafa",
} as const;

// "dark" and "light" name the artwork's own color: dark artwork goes on a light ground.
const VERSIONS = {
  dark: { mark: COLORS.verdigris, text: COLORS.ink },
  light: { mark: COLORS.verdigrisLight, text: COLORS.paper },
  "mono-dark": { mark: COLORS.ink, text: COLORS.ink },
  "mono-light": { mark: COLORS.paper, text: COLORS.paper },
} as const;

/** The two halves of the regular mark, each a path of its own so they can move. */
function halves(): [string, string] {
  const d = markPath(MARKS.regular, { x: 0, y: 0, size: MARK_SIZE });
  const split = d.indexOf("M", 1);
  return [d.slice(0, split), d.slice(split)];
}

/**
 * Draws the animated mark. The halves move apart and back together sideways, the upper half to the left and the
 * lower one to the right. Each half hooks a tongue under the other's bar, so sideways is the only direction in
 * which they part without passing through each other, as the two pieces of a real token would.
 *
 * Its class and keyframe names carry the file's name, because a page that inlines two of these files shares one
 * set of names between them.
 *
 * @param kind - `in`, played once: the halves arrive from apart and meet. `loop`: they part a little and close.
 * @param fill - The color.
 * @returns The SVG document.
 */
export function animatedMark(kind: "in" | "loop", fill: string): string {
  const [upper, lower] = halves();
  const apart = kind === "in" ? 5 : 1.5;
  const u = `symbolon-${kind}-upper`;
  const l = `symbolon-${kind}-lower`;
  const away = (sign: 1 | -1) => `translate(${-sign * apart}px,0)`;
  const css =
    kind === "in"
      ? `@keyframes ${u}{from{transform:${away(1)};opacity:0}40%{opacity:1}to{transform:none}}` +
        `@keyframes ${l}{from{transform:${away(-1)};opacity:0}40%{opacity:1}to{transform:none}}` +
        `.${u}{animation:${u} .9s cubic-bezier(.22,1,.36,1) both}.${l}{animation:${l} .9s cubic-bezier(.22,1,.36,1) both}`
      : `@keyframes ${u}{0%,55%,to{transform:none}25%,35%{transform:${away(1)}}}` +
        `@keyframes ${l}{0%,55%,to{transform:none}25%,35%{transform:${away(-1)}}}` +
        `.${u}{animation:${u} 3.2s cubic-bezier(.65,0,.35,1) infinite}` +
        `.${l}{animation:${l} 3.2s cubic-bezier(.65,0,.35,1) infinite}`;
  // A margin as wide as the parting keeps the halves inside the file while they are apart.
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-apart} 0 ${MARK_SIZE + 2 * apart} ${MARK_SIZE}">` +
    `<style>${css}@media (prefers-reduced-motion:reduce){.${u},.${l}{animation:none}}</style>` +
    `<path class="${u}" fill="${fill}" d="${upper}"/><path class="${l}" fill="${fill}" d="${lower}"/></svg>
`
  );
}

/**
 * Builds every generated file.
 *
 * @param wordmarkSvg - The contents of scripts/wordmark-outlines.svg.
 * @returns The files' contents, by path under `assets/`.
 */
export function generate(wordmarkSvg: string): Map<string, string> {
  const wordmark = parseWordmark(wordmarkSvg);
  const files = new Map<string, string>();
  for (const [version, inks] of Object.entries(VERSIONS)) {
    files.set(`logo/logo-${version}.svg`, toSvg(lockup(wordmark, inks)));
    files.set(`logo/mark-${version}.svg`, toSvg(mark("regular", inks.mark)));
    files.set(`logo/mark-small-${version}.svg`, toSvg(mark("small", inks.mark)));
  }
  // Every icon is the light mark on the ink plate, the Coden family's app icon.
  const plate = { plate: COLORS.ink, mark: COLORS.verdigrisLight };
  files.set("icon/app-icon.svg", toSvg(appIcon("regular", plate)));
  files.set("icon/app-icon-small.svg", toSvg(appIcon("small", plate)));
  files.set("favicon/favicon.svg", toSvg(appIcon("small", plate)));
  for (const version of ["dark", "light"] as const) {
    files.set(`motion/mark-in-${version}.svg`, animatedMark("in", VERSIONS[version].mark));
    files.set(`motion/mark-loop-${version}.svg`, animatedMark("loop", VERSIONS[version].mark));
  }
  return files;
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const ASSETS = join(ROOT, "assets");
export const WORDMARK = join(ROOT, "scripts", "wordmark-outlines.svg");

if (import.meta.main) {
  for (const [path, contents] of generate(readFileSync(WORDMARK, "utf8"))) {
    mkdirSync(dirname(join(ASSETS, path)), { recursive: true });
    writeFileSync(join(ASSETS, path), contents);
  }
}
