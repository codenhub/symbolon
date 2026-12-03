import type { Store } from "@symbolon/core";

import { ACCENT_PATTERN } from "./branding-colors";

/** The instance setting that holds the name, the accent color, and which logo is current. */
export const BRANDING_SETTING = "branding";
/** The instance setting that holds the logo's bytes, read only to serve it. */
export const LOGO_SETTING = "branding_logo";
/** The name pages show when an administrator chose none. */
export const DEFAULT_NAME = "Symbolon";
export const MAX_INSTANCE_NAME_LENGTH = 60;
/** The largest logo accepted, in bytes. */
export const MAX_LOGO_BYTES = 100 * 1024;

/** The image types a logo may be. Not SVG: an SVG served from the instance can carry script. */
export type LogoType = "image/png" | "image/jpeg" | "image/webp";

/** How the pages present the instance. */
export interface Branding {
  /** The name in the header and each page's title. */
  readonly name: string;
  /** The accent color, as `#rrggbb`; `undefined` keeps the stylesheet's, Symbolon's verdigris. */
  readonly accent?: string | undefined;
  /** The current logo's version, which its URL carries; `undefined` when there is none. */
  readonly logo?: string | undefined;
}

/** The logo as stored under {@link LOGO_SETTING}. */
export interface StoredLogo {
  readonly version: string;
  readonly type: LogoType;
  /** The bytes, base64url. */
  readonly data: string;
}

export const DEFAULT_BRANDING: Branding = { name: DEFAULT_NAME };

const VERSION_PATTERN = /^[\w-]{16}$/;

function field(stored: object, key: string): unknown {
  return key in stored ? (stored as Record<string, unknown>)[key] : undefined;
}

/**
 * Reads the branding an administrator set, keeping only what is valid.
 *
 * @param store - The store.
 * @returns The branding, the defaults for anything unset.
 */
export async function readBranding(store: Store): Promise<Branding> {
  const stored = await store.settings.get(BRANDING_SETTING);
  if (typeof stored !== "object" || stored === null) {
    return DEFAULT_BRANDING;
  }
  const name = field(stored, "name");
  const accent = field(stored, "accent");
  const logo = field(stored, "logo");
  return {
    name: typeof name === "string" && name !== "" && name.length <= MAX_INSTANCE_NAME_LENGTH ? name : DEFAULT_NAME,
    accent: typeof accent === "string" && ACCENT_PATTERN.test(accent) ? accent : undefined,
    logo: typeof logo === "string" && VERSION_PATTERN.test(logo) ? logo : undefined,
  };
}

/**
 * Reads a stored logo.
 *
 * @param store - The store.
 * @returns The logo, or `undefined` when there is none.
 */
export async function readLogo(store: Store): Promise<StoredLogo | undefined> {
  const stored = await store.settings.get(LOGO_SETTING);
  if (typeof stored !== "object" || stored === null) {
    return undefined;
  }
  const version = field(stored, "version");
  const type = field(stored, "type");
  const data = field(stored, "data");
  return typeof version === "string" && typeof data === "string" && logoTypes.includes(type as LogoType)
    ? { version, type: type as LogoType, data }
    : undefined;
}

const logoTypes: readonly LogoType[] = ["image/png", "image/jpeg", "image/webp"];

const startsWith = (bytes: Uint8Array, prefix: readonly number[], at = 0): boolean =>
  prefix.every((byte, index) => bytes[at + index] === byte);

/**
 * Finds an image's type from its first bytes, never from the name or type the browser sent.
 *
 * @param bytes - The file.
 * @returns The type, or `undefined` for anything but a PNG, JPEG or WebP image.
 */
export function sniffLogoType(bytes: Uint8Array): LogoType | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }
  // "RIFF", a length, then "WEBP".
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    return "image/webp";
  }
  return undefined;
}
