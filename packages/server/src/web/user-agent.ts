/** What kind of device a browser runs on, as far as its user agent says. */
export type DeviceKind = "desktop" | "phone" | "tablet" | "unknown";

/** A browser and system named from a user agent, for people to recognize a session by; never for a decision. */
export interface Device {
  /** The browser, such as `Chrome`, if recognized. */
  readonly browser: string | undefined;
  /** The operating system, such as `macOS`, if recognized. */
  readonly os: string | undefined;
  readonly kind: DeviceKind;
}

// Checked in order: a browser built on another names that one too, as Edge names Chrome and Chrome names Safari.
const BROWSERS: readonly (readonly [string, readonly string[]])[] = [
  ["Edge", ["Edg/", "EdgA/", "EdgiOS/"]],
  ["Opera", ["OPR/", "OPiOS/"]],
  ["Samsung Internet", ["SamsungBrowser/"]],
  ["Vivaldi", ["Vivaldi/"]],
  ["Firefox", ["Firefox/", "FxiOS/"]],
  ["Chrome", ["Chrome/", "CriOS/"]],
  ["Safari", ["Safari/"]],
];

// Checked in order: Android and ChromeOS also say Linux, and iOS says "like Mac OS X".
const SYSTEMS: readonly (readonly [string, DeviceKind, readonly string[]])[] = [
  ["iPadOS", "tablet", ["iPad"]],
  ["iOS", "phone", ["iPhone", "iPod"]],
  ["Android", "phone", ["Android"]],
  ["ChromeOS", "desktop", ["CrOS"]],
  ["Windows", "desktop", ["Windows"]],
  ["macOS", "desktop", ["Macintosh", "Mac OS X"]],
  ["Linux", "desktop", ["Linux"]],
];

// A user agent longer than any real browser's is read only this far.
const MAX_LENGTH = 512;

/**
 * Names the browser and system a user agent claims, recognizing only the common ones; anything else is left out
 * rather than guessed. Sent by the client, so it is only a hint for the user, as easily faked as any header.
 *
 * @param userAgent - The `User-Agent` header, if any.
 * @returns The device.
 */
export function parseUserAgent(userAgent: string | undefined): Device {
  const text = (userAgent ?? "").slice(0, MAX_LENGTH);
  const browser = BROWSERS.find(([, marks]) => marks.some((mark) => text.includes(mark)))?.[0];
  const system = SYSTEMS.find(([, , marks]) => marks.some((mark) => text.includes(mark)));
  if (system === undefined) {
    return { browser, os: undefined, kind: "unknown" };
  }
  const [os, found] = system;
  // An Android tablet's browser leaves out "Mobile".
  const kind = os === "Android" && !text.includes("Mobile") ? "tablet" : found;
  return { browser, os, kind };
}

/**
 * Whether a name is one {@link parseUserAgent} gives a browser, such as `Chrome`.
 *
 * @param name - The name.
 * @returns Whether it is.
 */
export function isBrowserName(name: string): boolean {
  return BROWSERS.some(([known]) => known === name);
}

/**
 * Whether a name is one {@link parseUserAgent} gives an operating system, such as `macOS`.
 *
 * @param name - The name.
 * @returns Whether it is.
 */
export function isSystemName(name: string): boolean {
  return SYSTEMS.some(([known]) => known === name);
}
