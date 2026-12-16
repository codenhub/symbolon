import type { Provider } from "@codenhub/oidc/provider";
import type {
  Appearance,
  Config,
  Logger,
  PasswordHasher,
  Permission,
  SecretBox,
  SendSmtp,
  Signer,
  Store,
} from "@symbolon/core";

import type { Account } from "../accounts";
import type { Branding } from "../branding";
import type { Locale, Translate } from "../i18n";
import type { SigningKeys } from "../signing-keys";
import type { Route } from "./router";

/** What every handler shares, made once per handler. */
export interface Services {
  readonly config: Config;
  readonly store: Store;
  readonly logger: Logger;
  readonly hasher: PasswordHasher;
  /** Signs and checks CSRF tokens. */
  readonly csrf: Signer;
  /** Signs and checks the cookies of browsers that signed in before. */
  readonly devices: Signer;
  /** Digests recovery codes, so a leaked database alone does not reveal them. */
  readonly recoveryCodes: Signer;
  /** Encrypts what the server must read back, such as authenticators' secrets, under the master secret. */
  readonly box: SecretBox;
  /** Shows the operator a message meant for them alone, such as a setup token. */
  readonly announce: (message: string) => void;
  /**
   * A hash of a random password, made by {@link Services.hasher}, to check a password against when the account
   * is missing, so the response takes as long as when it exists (invariant 3).
   */
  readonly dummyHash: string;
  /** The current time in seconds. */
  readonly now: () => number;
  /** The stylesheet's path, which changes with its content so browsers can cache it for good. */
  readonly stylesheet: string;
  /** The instance's signing keys. */
  readonly keys: SigningKeys;
  /** The OpenID Provider for the current signing keys. */
  readonly provider: () => Promise<Provider>;
  /**
   * Sends the requests Symbolon makes itself: back-channel logouts, to the URIs admins registered, and mail, to
   * the provider the operator configured.
   */
  readonly fetch: typeof fetch;
  /** Sends mail through an SMTP server, on a runtime that can; `undefined` elsewhere. */
  readonly smtp: SendSmtp | undefined;
}

/** One request, as a handler sees it. */
export interface Context {
  readonly services: Services;
  readonly request: Request;
  /** The request's URL, on the issuer's origin. */
  readonly url: URL;
  /** The route's path parameters, not decoded. */
  readonly params: Readonly<Record<string, string>>;
  /** The time the request arrived, in seconds. */
  readonly now: number;
  /** The client's IP address, if known. */
  readonly ip: string | undefined;
  readonly locale: Locale;
  readonly direction: "ltr" | "rtl";
  readonly t: Translate;
  /**
   * The account the request acts as, the one at {@link Context.position} in {@link Context.accounts}, when the
   * browser holds one there.
   */
  readonly signedIn: Account | undefined;
  /** Every account signed in in this browser, in the order they signed in; empty when signed out. */
  readonly accounts: readonly Account[];
  /** The position, in {@link Context.accounts}, of the account the request acts as: the path's `/u/<n>`, or 0. */
  readonly position: number;
  /** What the user's roles grant; empty when signed out. */
  readonly permissions: ReadonlySet<Permission>;
  /** The token every form on the page carries. */
  readonly csrfToken: string;
  /**
   * The CSRF cookie's value, which identifies the browser across sign-ins: flows are bound to it. Secret: keep
   * only its digest.
   */
  readonly browser: string;
  /** The `POST` body's fields, read and size-checked; empty on `GET`. */
  readonly form: URLSearchParams;
  /** The files a `multipart/form-data` body sent, by field, on a route that takes one; empty otherwise. */
  readonly files: ReadonlyMap<string, File>;
  /** How the instance presents itself: its name, accent color and logo. */
  readonly branding: Branding;
  /** The appearance used for visitors and inherited by accounts. */
  readonly instanceAppearance: Appearance;
  /** `Set-Cookie` values the response gets, whatever handler or step added them. */
  readonly cookies: string[];
  /**
   * Runs work after the response, which does not wait for it. The work must handle its own failures:
   * `afterResponse` in `mail.ts` logs them.
   */
  readonly defer: (work: () => Promise<void>) => void;
}

/** A route of Symbolon's table. */
export type AppRoute = Route<Context>;
