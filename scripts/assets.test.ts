import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ASSETS, WORDMARK, animatedMark, generate } from "./assets.ts";
import { MARKS, lockup, markPath, parseWordmark, translatePath } from "./logo.ts";

const files = generate(readFileSync(WORDMARK, "utf8"));

describe("generate", () => {
  it.each([...files.keys()])("matches the committed assets/%s", (path) => {
    // Run `pnpm assets` when this fails after a change to scripts/logo.ts or scripts/assets.ts.
    expect(readFileSync(join(ASSETS, path), "utf8")).toBe(files.get(path));
  });

  it.each([...files.keys()].filter((path) => !path.startsWith("motion/")))(
    "writes assets/%s as solid fills, with no text, stroke or transform",
    (path) => {
      expect(files.get(path)).not.toMatch(/<text|stroke|transform|<style/);
    },
  );
});

describe("markPath", () => {
  /** Reads every x, y pair of a subpath, ignoring the arc's radii and flags. */
  const points = (subpath: string) =>
    [...subpath.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);

  it.each(Object.keys(MARKS) as (keyof typeof MARKS)[])(
    "draws the %s mark's halves as the same shape turned 180°",
    (size) => {
      const d = markPath(MARKS[size], { x: 0, y: 0, size: 44 });
      const [upper, lower] = d.split(/(?=M)/) as [string, string];
      const turned = points(upper).map(([x, y]) => [44 - x, 44 - y]);
      points(lower).forEach(([x, y], i) => {
        expect(x).toBeCloseTo(turned[i]![0]!, 2);
        expect(y).toBeCloseTo(turned[i]![1]!, 2);
      });
    },
  );
});

describe("lockup", () => {
  it("matches the logo the interface draws inline on an instance its operator has not branded", () => {
    const logo = lockup(parseWordmark(readFileSync(WORDMARK, "utf8")), { mark: "", text: "" });
    const [mark, letters] = [...logo.body.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);

    // Read from the source: the scripts project cannot import the server's modules, which resolve differently.
    const layout = readFileSync(join(import.meta.dirname, "../packages/server/src/pages/layout.ts"), "utf8");
    const drawn = /LOGO = \{\s*viewBox: "([^"]+)",\s*mark:\s*"([^"]+)",\s*letters:\s*"([^"]+)"/.exec(layout);

    expect(drawn?.slice(1)).toEqual([`0 0 ${logo.width} ${logo.height}`, mark, letters]);
    // The small mark the account button draws at 20 px.
    expect(/smallMark:\s*"([^"]+)"/.exec(layout)?.[1]).toBe(markPath(MARKS.small, { x: 0, y: 0, size: 44 }));
  });

  it("sets the disc from the ascender to the baseline, each passed by the overshoot", () => {
    const wordmark = parseWordmark('<svg viewBox="0 -74.3 100 97.45"><path d="M0 0Z"/></svg>');
    const logo = lockup(wordmark, { mark: "#000", text: "#111" });
    // Diameter 74.3 + 2 × 1.2 = 76.7; the baseline 75.5 down; the letters 1.09 diameters from the left edge.
    expect(logo.height).toBe(98.65);
    expect(logo.width).toBe(183.603);
    expect(logo.body).toContain('fill="#111" d="M83.603 75.5Z"');
  });
});

describe("parseWordmark", () => {
  it("refuses an outline with relative or curved commands it cannot move", () => {
    expect(() => parseWordmark('<svg viewBox="0 0 1 1"><path d="M0 0c1 1 2 2 3 3Z"/></svg>')).toThrow(/absolute/);
  });
});

describe("animatedMark", () => {
  it("names its keyframes after the file, so two files on one page keep their own", () => {
    expect(animatedMark("in", "#000")).toContain("@keyframes symbolon-in-upper");
    expect(animatedMark("loop", "#000")).toContain("@keyframes symbolon-loop-upper");
  });

  it("stops moving when reduced motion is requested", () => {
    expect(animatedMark("loop", "#000")).toContain("@media (prefers-reduced-motion:reduce)");
  });
});

describe("translatePath", () => {
  it("moves every number, including those written without a leading zero or with a trailing dot", () => {
    expect(translatePath("M.5 -.5L1. 2Z", 1, 10)).toBe("M1.5 9.5L2 12Z");
  });
});
