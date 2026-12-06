import type { ClientRecord, Provider } from "@codenhub/oidc/provider";

// `@codenhub/oidc` checks a client's URLs when it reads the record, and throws on every sign-in to an app whose
// stored record breaks its rules, so the dashboard asks the provider before storing one.

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The longest URL the dashboard stores. */
export const MAX_URL_LENGTH = 2000;

// A record the provider accepts, so a check of it with one member replaced fails only for that member.
const VALID_RECORD: ClientRecord = {
  clientId: "check",
  redirectUris: ["https://app.example/callback"],
  scopes: ["openid"],
  auth: { method: "none" },
};

/**
 * Whether a URL may be registered as an app's redirect URI: what the provider accepts, and `http` only on the
 * app's own machine, since a code sent over plain HTTP elsewhere can be read on the way. Native apps' custom
 * schemes, such as `com.example.app:/callback`, are accepted.
 *
 * @param provider - The provider whose rules the URL must meet.
 * @param value - The URL as typed.
 * @returns Whether it is acceptable, byte for byte as stored.
 */
export function isAcceptableRedirectUri(provider: Provider, value: string): boolean {
  if (value.length > MAX_URL_LENGTH || !provider.checkClient({ ...VALID_RECORD, redirectUris: [value] }).ok) {
    return false;
  }
  const url = new URL(value);
  return url.protocol !== "http:" || LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * Whether a URL is an absolute `https` URL the provider accepts, as a back-channel logout URI must be.
 *
 * @param provider - The provider whose rules the URL must meet.
 * @param value - The URL as typed.
 * @returns Whether it is acceptable.
 */
export function isHttpsUrl(provider: Provider, value: string): boolean {
  return (
    value.length <= MAX_URL_LENGTH &&
    provider.checkClient({ ...VALID_RECORD, backchannelLogout: { uri: value } }).ok &&
    new URL(value).protocol === "https:"
  );
}
