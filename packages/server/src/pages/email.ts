import { email, object, pipe, searchParams, string } from "@codenhub/validation";
import { randomId, randomToken, sha256, StoreError, type AuditEntry } from "@symbolon/core";

import {
  changeEmail,
  CONFIRM_LINK_SECONDS,
  confirmEmail,
  emailChangedEmail,
  emailedTo,
  instanceLink,
  recipientLanguage,
} from "../emails";
import { mayMailAddress } from "../limits";
import { afterResponse, mailSettings, sendMail } from "../mail";
import type { SignedIn } from "../sessions";
import type { AppRoute, Context } from "../web/context";
import { html } from "../web/html";
import { redirect } from "../web/responses";
import { csrfField, field, fieldErrors, formAlert, type FieldErrors } from "./forms";
import { error as errorIllustration, expired, mailSent, success } from "./illustrations";
import { errorPage, outcome, page } from "./layout";
import { MAX_EMAIL_LENGTH } from "./setup";
import { tile } from "./ui";

const MAX_TOKEN_LENGTH = 128;

const emailForm = searchParams(
  object({ email: pipe(string({ trim: true, case: "lower", min: 1, max: MAX_EMAIL_LENGTH }), email()) }),
);
const tokenForm = searchParams(object({ token: string({ trim: true, min: 1, max: MAX_TOKEN_LENGTH }) }));

// The account routes are behind `signed-in`, which guarantees a session.
function me(context: Context): SignedIn {
  if (context.signedIn === undefined) {
    throw new Error("An account page was reached without a session.");
  }
  return context.signedIn;
}

function entry(context: Context, action: string, userId: string, actor: AuditEntry["actor"]): AuditEntry {
  return { id: randomId(), at: context.now, action, actor, targetType: "user", targetId: userId, ip: context.ip };
}

function changePage(
  context: Context,
  state: { email?: string | undefined; errors?: FieldErrors; status?: number } = {},
): Response {
  const { t } = context;
  return page(context, {
    title: t("emailChange.title"),
    description: t("emailChange.intro"),
    lead: tile("ic-phosphor-envelope-simple", "blue", "lg"),
    place: "account",
    back: { href: "/", label: t("account.title") },
    status: state.status,
    body: html`
      ${formAlert(state.errors === undefined ? undefined : t("common.problems"))}
      <form class="form-panel" method="post" action="/account/email" novalidate>
        ${csrfField(context)}
        ${field({
          name: "email",
          label: t("emailChange.new"),
          type: "email",
          autocomplete: "email",
          value: state.email,
          error: state.errors?.["email"],
          maxLength: MAX_EMAIL_LENGTH,
          hasFocus: true,
        })}
        <div class="form-actions">
          <button class="btn primary" type="submit">${t("emailChange.submit")}</button>
          <a class="btn secondary ghost" href="/">${t("common.cancel")}</a>
        </div>
      </form>
    `,
  });
}

function invalidLinkPage(context: Context): Response {
  const { t } = context;
  return page(context, {
    title: t("confirmEmail.invalidTitle"),
    illustration: expired(),
    status: 400,
    isFocused: true,
    hasSignOut: false,
    // The account page sends a new link.
    body: outcome(
      t("confirmEmail.invalid"),
      html`
        <a class="btn primary" href="/">
          <i class="btn-icon ic-phosphor-user-circle" aria-hidden="true"></i>
          <span>${t("error.account")}</span>
        </a>
      `,
    ),
  });
}

// Whether a link could confirm or change an address now, by the checks its button makes, without spending it:
// opening a link that cannot work says so at once. The token is too long to guess, so the answer tells nothing to
// someone who does not already hold a link.
async function isLiveLink(context: Context, token: string): Promise<boolean> {
  const { store } = context.services;
  const found = await store.oneTimeTokens.find(await sha256(token), "email_verification", context.now);
  const sentTo = emailedTo(found?.data);
  const owner = found?.userId === undefined ? undefined : await store.users.findById(found.userId);
  if (owner === undefined || sentTo === undefined || owner.user.status === "disabled") {
    return false;
  }
  return sentTo.from === undefined ? sentTo.email === owner.user.email : sentTo.from === owner.user.email;
}

// The end of a confirmation link, opened from an email by someone who may not be signed in.
function donePage(context: Context, title: string, message: string, status = 200): Response {
  return page(context, {
    title,
    illustration: status === 200 ? success() : errorIllustration(),
    status,
    isFocused: true,
    body: outcome(
      message,
      html`
        <a class="btn primary" href="/">
          <i class="btn-icon ic-phosphor-user-circle" aria-hidden="true"></i>
          <span>${context.t("account.back")}</span>
        </a>
      `,
    ),
  });
}

/**
 * Confirming an account's email address, and changing it. Both mail a link to the address, which proves the
 * user receives mail there: `email_verified` in tokens means that (docs/architecture.md, "Mail").
 */
export const emailRoutes: readonly AppRoute[] = [
  {
    method: "POST",
    path: "/account/email/confirm",
    access: "signed-in",
    async handle(context) {
      const { store } = context.services;
      const { user } = me(context);
      const settings = await mailSettings(context.services);
      if (user.isEmailVerified) {
        return redirect("/");
      }
      if (settings === undefined) {
        return errorPage(context, 409, context.t("emailChange.unavailable"), context.t("emailChange.title"));
      }
      if (!(await mayMailAddress(context, user.email))) {
        return redirect("/?done=confirmationSent");
      }
      const token = randomToken();
      await store.oneTimeTokens.create(
        {
          hash: await sha256(token),
          purpose: "email_verification",
          userId: user.id,
          data: JSON.stringify({ email: user.email }),
          createdAt: context.now,
          expiresAt: context.now + CONFIRM_LINK_SECONDS,
        },
        undefined,
      );
      afterResponse(context, "email_confirmation_failed", async () => {
        const language = await recipientLanguage(context, user);
        await sendMail(
          context.services,
          settings,
          confirmEmail(language, context, user.email, instanceLink(context, "/email/confirm", token)),
        );
      });
      return redirect("/?done=confirmationSent");
    },
  },
  {
    method: "GET",
    path: "/account/email",
    access: "signed-in",
    recent: true,
    async handle(context) {
      if ((await mailSettings(context.services)) === undefined) {
        return errorPage(context, 409, context.t("emailChange.unavailable"), context.t("emailChange.title"));
      }
      return changePage(context);
    },
  },
  {
    method: "POST",
    path: "/account/email",
    access: "signed-in",
    recent: true,
    async handle(context) {
      const { t } = context;
      const { store } = context.services;
      const { user } = me(context);
      const settings = await mailSettings(context.services);
      if (settings === undefined) {
        return errorPage(context, 409, t("emailChange.unavailable"), t("emailChange.title"));
      }
      const parsed = emailForm(context.form);
      if (!parsed.ok) {
        return changePage(context, {
          email: context.form.get("email")?.slice(0, MAX_EMAIL_LENGTH),
          errors: fieldErrors(context, parsed.error),
          status: 400,
        });
      }
      const address = parsed.value.email;
      if (address === user.email) {
        return changePage(context, { email: address, errors: { email: t("emailChange.same") }, status: 400 });
      }
      // Whether another account has the address is not shown: the link goes only to a free address, after the
      // response, which reads the same either way, as it does when the address got too many emails lately.
      const mayMail = await mayMailAddress(context, address);
      afterResponse(context, "email_change_failed", async () => {
        if (!mayMail || (await store.users.findByEmail(address)) !== undefined) {
          return;
        }
        const token = randomToken();
        await store.oneTimeTokens.create(
          {
            hash: await sha256(token),
            purpose: "email_verification",
            userId: user.id,
            data: JSON.stringify({ email: address, from: user.email }),
            createdAt: context.now,
            expiresAt: context.now + CONFIRM_LINK_SECONDS,
          },
          entry(context, "user.email_change_requested", user.id, { type: "user", id: user.id }),
        );
        const language = await recipientLanguage(context, user);
        await sendMail(
          context.services,
          settings,
          changeEmail(language, context, address, instanceLink(context, "/email/confirm", token)),
        );
      });
      return page(context, {
        title: t("emailChange.sentTitle"),
        illustration: mailSent(),
        place: "account",
        back: { href: "/", label: t("account.title") },
        body: outcome(
          t("emailChange.sent", { email: address, current: user.email, hours: CONFIRM_LINK_SECONDS / 3600 }),
          html`
            <a class="btn primary" href="/">${t("account.back")}</a>
          `,
          t("common.checkSpam"),
        ),
      });
    },
  },
  {
    method: "GET",
    path: "/email/confirm",
    access: "public",
    async handle(context) {
      const { t } = context;
      const token = context.url.searchParams.get("token") ?? "";
      if (token === "" || token.length > MAX_TOKEN_LENGTH || !(await isLiveLink(context, token))) {
        return invalidLinkPage(context);
      }
      // Confirmed by a button, not by opening the link: mail scanners open links.
      return page(context, {
        title: t("confirmEmail.title"),
        description: t("confirmEmail.intro"),
        lead: tile("ic-phosphor-envelope-simple-open", "accent"),
        isFocused: true,
        body: html`
          <form class="stack" method="post" action="/email/confirm">
            ${csrfField(context)}
            <input type="hidden" name="token" value="${token}" />
            <div class="form-actions">
              <button class="btn primary" type="submit">${t("confirmEmail.submit")}</button>
            </div>
          </form>
        `,
      });
    },
  },
  {
    method: "POST",
    path: "/email/confirm",
    access: "public",
    async handle(context) {
      const { t } = context;
      const { store } = context.services;
      const parsed = tokenForm(context.form);
      if (!parsed.ok) {
        return invalidLinkPage(context);
      }
      const spent = await store.oneTimeTokens.consume(
        await sha256(parsed.value.token),
        "email_verification",
        context.now,
      );
      const sentTo = emailedTo(spent?.data);
      const found = spent?.userId === undefined ? undefined : await store.users.findById(spent.userId);
      if (found === undefined || sentTo === undefined || found.user.status === "disabled") {
        return invalidLinkPage(context);
      }
      const { user } = found;
      const actor = { type: "user", id: user.id } as const;
      if (sentTo.from === undefined) {
        // A confirmation of the address the account still has.
        if (sentTo.email !== user.email) {
          return invalidLinkPage(context);
        }
        if (!user.isEmailVerified) {
          await store.users.update(
            user.id,
            { isEmailVerified: true },
            context.now,
            entry(context, "user.email_verified", user.id, actor),
          );
        }
        return donePage(context, t("confirmEmail.confirmedTitle"), t("confirmEmail.confirmed"));
      }
      // A change, which applies only to the address it was asked from.
      if (sentTo.from !== user.email) {
        return invalidLinkPage(context);
      }
      try {
        await store.users.update(
          user.id,
          { email: sentTo.email, isEmailVerified: true },
          context.now,
          entry(context, "user.email_changed", user.id, actor),
        );
      } catch (error) {
        if (error instanceof StoreError && error.code === "email_taken") {
          return donePage(context, t("confirmEmail.invalidTitle"), t("confirmEmail.taken"), 409);
        }
        throw error;
      }
      const settings = await mailSettings(context.services);
      if (settings !== undefined) {
        // The old address learns of the change, in case it was not its owner who made it.
        afterResponse(context, "email_changed_notice_failed", async () => {
          const language = await recipientLanguage(context, user);
          await sendMail(context.services, settings, emailChangedEmail(language, context, user.email, sentTo.email));
        });
      }
      return donePage(context, t("confirmEmail.changedTitle"), t("confirmEmail.changed", { email: sentTo.email }));
    },
  },
];
