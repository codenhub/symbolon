import { email, number, object, oneOf, optional, pattern, pipe, string } from "@codenhub/validation";
import type { MailMessage, SmtpSecurity } from "@symbolon/core";

import type { Context, Services } from "./web/context";

/** The setting that holds how the instance sends mail. Absent until an admin sets it up. */
export const MAIL_SETTING = "mail";

/** The ways the instance can send mail: an SMTP server, or the HTTP API of a mail provider. */
export const MAIL_PROVIDERS = ["smtp", "resend", "postmark"] as const;
/** One of {@link MAIL_PROVIDERS}. */
export type MailProvider = (typeof MAIL_PROVIDERS)[number];

/** How long a provider or SMTP server has to accept a message. */
export const MAIL_TIMEOUT_MS = 10_000;

// What the SMTP password or the API key is sealed under: a sealed value only opens as what it was sealed as.
const SECRET_CONTEXT = "mail_secret";

/** The mail settings as stored. The secret, the SMTP password or the provider's API key, is sealed. */
export interface StoredMail {
  readonly provider: MailProvider;
  /** The sender's address. */
  readonly from: string;
  /** SMTP only. */
  readonly host?: string | undefined;
  readonly port?: number | undefined;
  readonly security?: SmtpSecurity | undefined;
  /** SMTP only; empty for a server that takes mail without signing in. */
  readonly username?: string | undefined;
  /** The SMTP password or the API key, sealed; absent for an SMTP server that takes mail without signing in. */
  readonly secret?: string | undefined;
}

/** The longest host name. */
export const MAX_HOST_LENGTH = 253;
/** The longest SMTP user name, API key or password the settings take. */
export const MAX_SECRET_LENGTH = 512;

/** A host name or an IPv4 address: letters, digits, dots and hyphens, starting and ending with a letter or digit. */
export const HOST_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;

const storedMail = object({
  provider: oneOf(MAIL_PROVIDERS),
  from: pipe(string({ min: 1, max: 254 }), email()),
  host: optional(string({ min: 1, max: MAX_HOST_LENGTH }, pattern(HOST_PATTERN))),
  port: optional(number({ int: true, min: 1, max: 65_535 })),
  security: optional(oneOf(["tls", "starttls", "none"] as const)),
  username: optional(string({ max: MAX_SECRET_LENGTH })),
  secret: optional(string({ min: 1, max: 4096 })),
});

/**
 * The instance's mail settings, when an admin set them up and they can be used on this runtime.
 *
 * @param services - The instance.
 * @returns The settings, or `undefined` when mail is not set up, the stored value does not read back, or it
 *   names SMTP on a runtime that cannot open connections.
 */
export async function mailSettings(services: Services): Promise<StoredMail | undefined> {
  const stored = await services.store.settings.get(MAIL_SETTING);
  if (stored === undefined || stored === null) {
    return undefined;
  }
  const parsed = storedMail(stored);
  if (!parsed.ok) {
    return undefined;
  }
  const settings = parsed.value as StoredMail;
  return isUsable(services, settings) ? settings : undefined;
}

function isUsable(services: Services, settings: StoredMail): boolean {
  if (settings.provider !== "smtp") {
    return settings.secret !== undefined;
  }
  return (
    services.smtp !== undefined &&
    settings.host !== undefined &&
    settings.port !== undefined &&
    settings.security !== undefined &&
    (settings.security !== "none" || services.config.isDevMode)
  );
}

/**
 * The providers this runtime can send through: SMTP needs a runtime that opens TCP connections.
 *
 * @param services - The instance.
 * @returns The providers, in the order the settings page lists them.
 */
export function availableProviders(services: Services): readonly MailProvider[] {
  return MAIL_PROVIDERS.filter((provider) => provider !== "smtp" || services.smtp !== undefined);
}

/**
 * Seals the SMTP password or API key for storage.
 *
 * @param services - The instance.
 * @param secret - The secret.
 * @returns The sealed value.
 */
export function sealMailSecret(services: Services, secret: string): Promise<string> {
  return services.box.seal(secret, SECRET_CONTEXT);
}

/** A message could not be sent. The message names the provider and what it answered, never a secret. */
export class MailError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "MailError";
  }
}

/** What a page asks to send: everything but the sender, which the settings hold. */
export type Mail = Omit<MailMessage, "from">;

/**
 * Sends one email with the instance's mail settings.
 *
 * @param services - The instance.
 * @param settings - The settings {@link mailSettings} returned.
 * @param mail - The email.
 * @throws {MailError} When the provider or the server refuses it or cannot be reached in time.
 */
export async function sendMail(services: Services, settings: StoredMail, mail: Mail): Promise<void> {
  const message: MailMessage = { ...mail, from: settings.from };
  const secret = settings.secret === undefined ? undefined : await services.box.open(settings.secret, SECRET_CONTEXT);
  if (settings.provider === "smtp") {
    const { smtp } = services;
    if (smtp === undefined || settings.host === undefined || settings.port === undefined) {
      throw new MailError("SMTP is not available on this runtime.");
    }
    try {
      await smtp(
        {
          host: settings.host,
          port: settings.port,
          security: settings.security ?? "tls",
          username: settings.username === "" ? undefined : settings.username,
          password: secret,
        },
        message,
      );
    } catch (error) {
      // SendSmtp's errors name no secret, so their message can be shown to the admin who tests the settings.
      throw new MailError(`The SMTP server: ${error instanceof Error ? error.message : "unknown error"}`, {
        cause: error,
      });
    }
    return;
  }
  if (secret === undefined) {
    throw new MailError(`The ${settings.provider} API key is missing.`);
  }
  const request = settings.provider === "resend" ? resendRequest(secret, message) : postmarkRequest(secret, message);
  let response: Response;
  try {
    response = await services.fetch(request, { signal: AbortSignal.timeout(MAIL_TIMEOUT_MS) });
  } catch (error) {
    throw new MailError(`${settings.provider} could not be reached.`, { cause: error });
  }
  // The body is not needed; reading it would only hold the connection.
  await response.body?.cancel();
  if (!response.ok) {
    throw new MailError(`${settings.provider} answered ${response.status}.`);
  }
}

/** Resend's `POST /emails` (https://resend.com/docs/api-reference/emails/send-email). */
function resendRequest(apiKey: string, message: MailMessage): Request {
  return new Request("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: message.from,
      to: [message.to],
      subject: message.subject,
      text: message.text,
      html: message.html,
    }),
  });
}

/** Postmark's `POST /email` (https://postmarkapp.com/developer/api/email-api). */
function postmarkRequest(serverToken: string, message: MailMessage): Request {
  return new Request("https://api.postmarkapp.com/email", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Postmark-Server-Token": serverToken,
    },
    body: JSON.stringify({
      From: message.from,
      To: message.to,
      Subject: message.subject,
      TextBody: message.text,
      HtmlBody: message.html,
      MessageStream: "outbound",
    }),
  });
}

/**
 * Runs work after the response is sent, such as looking an account up and mailing it, so the response takes as
 * long whether or not there was work to do (invariant 3). A failure is logged and never reaches the client.
 *
 * @param context - The request.
 * @param name - What the work is, for the log.
 * @param work - The work.
 */
export function afterResponse(context: Context, name: string, work: () => Promise<void>): void {
  context.defer(async () => {
    try {
      await work();
    } catch (error) {
      context.services.logger.error(name, { error: error instanceof MailError ? error.message : error });
    }
  });
}
