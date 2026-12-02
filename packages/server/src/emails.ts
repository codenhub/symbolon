import { json, object, optional, string } from "@codenhub/validation";
import type { User } from "@symbolon/core";

import { createTranslator, type Translate } from "./i18n";
import type { Mail } from "./mail";
import type { Context } from "./web/context";
import { html } from "./web/html";

/** How long a password reset link works. */
export const RESET_LINK_SECONDS = 3600;
/** How long a link to confirm an email address works. */
export const CONFIRM_LINK_SECONDS = 86_400;
/** How long an invitation works: long enough to reach someone who is away for a weekend. */
export const INVITATION_LINK_SECONDS = 7 * 86_400;

interface Email {
  readonly subject: string;
  readonly paragraphs: readonly string[];
  readonly link?: { readonly url: string; readonly label: string } | undefined;
  readonly closing?: string | undefined;
}

/**
 * The translation an email to someone is written in: their own choice, or the language of the request that
 * sends it.
 *
 * @param context - The request.
 * @param recipient - The user it goes to, if any.
 * @returns The translation function.
 */
export async function recipientLanguage(context: Context, recipient?: Pick<User, "locale">): Promise<Translate> {
  const preferences = recipient?.locale === undefined ? [context.locale] : [recipient.locale, context.locale];
  return (await createTranslator(preferences)).t;
}

// Emails name the instance by its host, which is what the recipient sees in the link.
function site(context: Context): string {
  return new URL(context.services.config.issuer).host;
}

function hours(seconds: number): number {
  return seconds / 3600;
}

/** A link on the instance, absolute, since it leaves the browser. */
export function instanceLink(context: Context, path: string, token: string): string {
  const url = new URL(path, context.services.config.issuer);
  url.searchParams.set("token", token);
  return url.href;
}

function compose(t: Translate, context: Context, to: string, email: Email): Mail {
  const footer = t("mail.footer", { site: site(context) });
  const text = [
    ...email.paragraphs,
    email.link === undefined ? undefined : `${email.link.label}:\n${email.link.url}`,
    email.closing,
    `--\n${footer}`,
  ]
    .filter((part) => part !== undefined)
    .join("\n\n");
  // Every value is escaped by the template, the link included.
  const body = html`
    <!doctype html>
    <html>
      <body>
        ${email.paragraphs.map(
          (paragraph) => html`
            <p>${paragraph}</p>
          `,
        )}
        ${
          email.link !== undefined &&
          html`
            <p><a href="${email.link.url}">${email.link.label}</a></p>
            <p>${email.link.url}</p>
          `
        }
        ${
          email.closing !== undefined &&
          html`
            <p>${email.closing}</p>
          `
        }
        <p>${footer}</p>
      </body>
    </html>
  `;
  return { to, subject: email.subject, text, html: body.value };
}

/** The email with a link to choose a new password. */
export function passwordResetEmail(t: Translate, context: Context, to: string, url: string): Mail {
  return compose(t, context, to, {
    subject: t("mail.resetSubject"),
    paragraphs: [t("mail.reset", { site: site(context), hours: hours(RESET_LINK_SECONDS) })],
    link: { url, label: t("mail.resetLink") },
    closing: t("mail.resetIgnore"),
  });
}

/** The email with a link that confirms the account's current address. */
export function confirmEmail(t: Translate, context: Context, to: string, url: string): Mail {
  return compose(t, context, to, {
    subject: t("mail.confirmSubject"),
    paragraphs: [t("mail.confirm", { site: site(context), hours: hours(CONFIRM_LINK_SECONDS) })],
    link: { url, label: t("mail.confirmLink") },
  });
}

/** The email, to a new address, with a link that moves the account to it. */
export function changeEmail(t: Translate, context: Context, to: string, url: string): Mail {
  return compose(t, context, to, {
    subject: t("mail.changeSubject"),
    paragraphs: [t("mail.change", { site: site(context), hours: hours(CONFIRM_LINK_SECONDS) })],
    link: { url, label: t("mail.changeLink") },
    closing: t("mail.changeIgnore"),
  });
}

/** The email, to the old address, that tells its owner the account moved to another. */
export function emailChangedEmail(t: Translate, context: Context, to: string, newEmail: string): Mail {
  return compose(t, context, to, {
    subject: t("mail.changedSubject"),
    paragraphs: [t("mail.changed", { site: site(context), email: newEmail })],
    closing: t("mail.changedHelp", { site: site(context) }),
  });
}

/** The email, to someone signing up, with the link that confirms their address and creates the account. */
export function signUpEmail(t: Translate, context: Context, to: string, url: string): Mail {
  return compose(t, context, to, {
    subject: t("mail.signUpSubject", { site: site(context) }),
    paragraphs: [t("mail.signUp", { site: site(context), hours: hours(CONFIRM_LINK_SECONDS) })],
    link: { url, label: t("mail.signUpLink") },
    closing: t("mail.signUpIgnore"),
  });
}

/**
 * The email with an invitation. It names the inviter by their address, not their name: anyone may invite in
 * invite-only mode, and a name is free text that would go out under the instance's domain.
 */
export function invitationEmail(t: Translate, context: Context, to: string, url: string, inviter: string): Mail {
  return compose(t, context, to, {
    subject: t("mail.invitationSubject", { site: site(context) }),
    paragraphs: [t("mail.invitation", { site: site(context), inviter, days: INVITATION_LINK_SECONDS / 86_400 })],
    link: { url, label: t("mail.invitationLink") },
    closing: t("mail.invitationIgnore"),
  });
}

/** The email, to an address that has an account, that answers a sign-up or an invitation to it. */
export function alreadyRegisteredEmail(t: Translate, context: Context, to: string, inviter?: string): Mail {
  return compose(t, context, to, {
    subject: t("mail.registeredSubject", { site: site(context) }),
    paragraphs: [
      inviter === undefined
        ? t("mail.registeredSignUp", { site: site(context) })
        : t("mail.registeredInvited", { site: site(context), inviter }),
    ],
    link: { url: new URL("/login", context.services.config.issuer).href, label: t("mail.registeredLink") },
    closing: t("mail.registeredHelp"),
  });
}

/** The email an admin sends to check the mail settings. */
export function testEmail(t: Translate, context: Context, to: string): Mail {
  return compose(t, context, to, {
    subject: t("mail.testSubject", { site: site(context) }),
    paragraphs: [t("mail.test", { site: site(context) })],
  });
}

const tokenData = json(object({ email: string({ max: 254 }), from: optional(string({ max: 254 })) }));

/**
 * The addresses a one-time token that was emailed names: `email`, where it was sent, and for a change of
 * address, `from`, the address the account had when the change was asked for.
 *
 * @param data - The token's `data`.
 * @returns The addresses, or `undefined` for a token that was not emailed, such as a link an admin copied.
 */
export function emailedTo(data: string | undefined): { email: string; from?: string | undefined } | undefined {
  if (data === undefined) {
    return undefined;
  }
  const parsed = tokenData(data);
  return parsed.ok ? parsed.value : undefined;
}
