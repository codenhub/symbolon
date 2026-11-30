// Workaround for codenhub/codenhub#709: `@codenhub/oidc` checks a client's URLs only when it reads the record,
// and throws on every sign-in when one breaks its rules, without exporting the check. These copy its rules
// (`isRedirectUri` and `isHttpsUrl` of 0.1.0), so the dashboard refuses such a URL before storing it.

const FORBIDDEN_SCHEMES = new Set(["javascript:", "data:", "vbscript:", "file:"]);
const SPECIAL_SCHEMES = new Set(["http:", "https:", "ws:", "wss:", "ftp:"]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The longest URL the dashboard stores. */
export const MAX_URL_LENGTH = 2000;

// Visible ASCII only, without a backslash: the URL parser rewrites anything else, so the stored string would not
// be the URL a browser goes to.
function hasOnlyVisibleAscii(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 33 || code > 126 || code === 92) {
      return false;
    }
  }
  return true;
}

// A special scheme must be followed by exactly `//`, which the parser would otherwise add or collapse.
function hasExactSlashes(value: string, url: URL): boolean {
  const end = url.protocol.length;
  return (
    !SPECIAL_SCHEMES.has(url.protocol) ||
    (value.toLowerCase().startsWith(url.protocol) &&
      value.slice(end, end + 2) === "//" &&
      value.charAt(end + 2) !== "/")
  );
}

function parse(value: string): URL | undefined {
  if (value.length > MAX_URL_LENGTH || value.includes("#") || !hasOnlyVisibleAscii(value) || !URL.canParse(value)) {
    return undefined;
  }
  const url = new URL(value);
  return hasExactSlashes(value, url) && url.username === "" && url.password === "" ? url : undefined;
}

/**
 * Whether a URL may be registered as an app's redirect URI: what the provider accepts, and `http` only on the
 * app's own machine, since a code sent over plain HTTP elsewhere can be read on the way. Native apps' custom
 * schemes, such as `com.example.app:/callback`, are accepted.
 *
 * @param value - The URL as typed.
 * @returns Whether it is acceptable, byte for byte as stored.
 */
export function isAcceptableRedirectUri(value: string): boolean {
  const url = parse(value);
  if (url === undefined || FORBIDDEN_SCHEMES.has(url.protocol)) {
    return false;
  }
  return url.protocol !== "http:" || LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * Whether a URL is an absolute `https` URL the provider accepts, as a back-channel logout URI must be.
 *
 * @param value - The URL as typed.
 * @returns Whether it is acceptable.
 */
export function isHttpsUrl(value: string): boolean {
  return parse(value)?.protocol === "https:";
}
