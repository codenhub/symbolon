import { object, searchParams, string } from "@codenhub/validation";
import { randomId, sha256, totpUri, type User } from "@symbolon/core";
import { encode } from "uqr";

import { beginCodeAttempt, checkSecondFactor, confirmTotp, openTotp, startTotp } from "../mfa";
import { deleteFlow, findFlow, saveFlow, type SignInFlow } from "../oidc/flows";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { loginFlow } from "./authorize";
import { copyButton, csrfField, field, formAlert } from "./forms";
import { shieldCheck } from "./illustrations";
import { errorPage, page } from "./layout";
import { accountsFullPage, afterSignIn, hasRoomFor, signInAs } from "./login";
import { tile } from "./ui";

/** The longest code accepted: a recovery code typed with spaces fits. */
const MAX_CODE_LENGTH = 64;

const codeForm = searchParams(
  object({
    sign_in: string({ max: 128 }),
    code: string({ trim: true, max: MAX_CODE_LENGTH }),
  }),
);

/**
 * Draws a QR code as inline SVG, black on white whatever the page's colours, so a phone's camera reads it.
 *
 * @param text - What it encodes.
 * @param label - What it is, for screen readers.
 * @returns The markup.
 */
export function qrCode(text: string, label: string): Html {
  const { data, size } = encode(text, { ecc: "M", border: 4 });
  let path = "";
  for (const [y, row] of data.entries()) {
    for (const [x, isDark] of row.entries()) {
      if (isDark) {
        path += `M${x} ${y}h1v1h-1z`;
      }
    }
  }
  return html`
    <svg
      class="qr"
      role="img"
      aria-label="${label}"
      viewBox="0 0 ${size} ${size}"
      width="${size * 5}"
      height="${size * 5}"
      shape-rendering="crispEdges"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width="${size}" height="${size}" fill="#fff" />
      <path d="${path}" fill="#000" />
    </svg>
  `;
}

/**
 * The form that adds an authenticator: the QR code, the key to type instead, and the field for its first code.
 *
 * @param context - The request.
 * @param options - Whose authenticator, its secret, where the form posts, the hidden fields it carries, whether it
 *   sits in a panel of the app rather than in a sheet, and buttons after "Turn on", such as "Cancel".
 * @returns The markup.
 */
export function totpSetup(
  context: Context,
  options: {
    readonly user: User;
    readonly secret: string;
    readonly action: string;
    readonly hidden?: Html | undefined;
    readonly error?: string | undefined;
    readonly actions?: Html | undefined;
  },
): Html {
  const { t } = context;
  const uri = totpUri({
    issuer: new URL(context.services.config.issuer).host,
    account: options.user.email,
    secret: options.secret,
  });
  const key = options.secret.match(/.{1,4}/g)?.join(" ") ?? options.secret;
  return html`
    <form class="stack" method="post" action="${options.action}" novalidate>
      ${csrfField(context)} ${options.hidden}
      <ol class="steps">
        <li class="step">
          <p class="step-title">${t("mfa.scanStep")}</p>
          <div class="totp-scan">
            <div class="qr-frame">${qrCode(uri, t("mfa.qrLabel"))}</div>
            <a class="totp-open" href="${uri}">
              <i class="ic-phosphor-device-mobile" aria-hidden="true"></i>
              <span>${t("mfa.openApp")}</span>
            </a>
          </div>
          <details class="disclosure totp-key-disclosure">
            <summary>${t("mfa.typeKey")}</summary>
            <div class="totp-key">
              <code id="totp-key">${key}</code>
              ${copyButton(context, options.secret, { isIconOnly: true })}
            </div>
          </details>
        </li>
        <li class="step">
          ${field({
            name: "code",
            label: t("mfa.firstCode"),
            type: "text",
            autocomplete: "one-time-code",
            inputMode: "numeric",
            isOneTimeCode: true,
            error: options.error,
            maxLength: MAX_CODE_LENGTH,
            hasFocus: options.error !== undefined,
          })}
        </li>
      </ol>
      <div class="form-actions">
        <button class="btn primary" type="submit">${t("mfa.turnOn")}</button>
        ${options.actions}
      </div>
    </form>
  `;
}

/**
 * Recovery codes, shown once: the page that shows them must not be cached. The page's description says what they
 * are for, with `mfa.recoveryIntro`.
 *
 * @param context - The request.
 * @param codes - The codes.
 * @returns The markup.
 */
export function recoveryCodeList(context: Context, codes: readonly string[]): Html {
  const { t } = context;
  // "Copy" takes them all, one per line, as a password manager's note keeps them.
  return html`
    <div class="recovery-codes">
      <ul class="code-list" id="recovery-codes">
        ${codes.map(
          (code) => html`
            <li><code class="code">${code}</code></li>
          `,
        )}
      </ul>
      <div class="recovery-codes-footer">
        <p class="hint recovery-codes-once">
          <i class="ic-phosphor-warning" aria-hidden="true"></i>
          <span>${t("mfa.recoveryOnce")}</span>
        </p>
        ${copyButton(context, codes.join("\n"))}
      </div>
    </div>
  `;
}

/** A sign-in waiting for its second step, with the user it is for, when they may still sign in. */
interface PendingSignIn {
  readonly id: string;
  readonly flow: SignInFlow;
  readonly expiresAt: number;
  readonly user: User;
  /** Where the forms of an authorization flow may end: the app's redirect URI. */
  readonly formTargets: readonly string[] | undefined;
  readonly appName: string | undefined;
}

async function findSignIn(
  context: Context,
  id: string | null,
  stage: SignInFlow["stage"],
): Promise<PendingSignIn | undefined> {
  const found = await findFlow(context, id);
  if (id === null || found === undefined || found.flow.kind !== "sign_in" || found.flow.stage !== stage) {
    return undefined;
  }
  const account = await context.services.store.users.findById(found.flow.userId);
  const user = account?.user;
  // A new password since the first step cuts off whoever knew the old one, as it ends their sessions.
  if (
    user === undefined ||
    user.status !== "active" ||
    account?.passwordHash === undefined ||
    (await sha256(account.passwordHash)) !== found.flow.passwordDigest
  ) {
    return undefined;
  }
  const authorize = await loginFlow(context, found.flow.authorizeFlow ?? null);
  return {
    id,
    flow: found.flow,
    expiresAt: found.expiresAt,
    user,
    formTargets: authorize === undefined ? undefined : [authorize.flow.interaction.redirectUri],
    appName: authorize?.appName,
  };
}

// The key this sign-in sets up, started the first time its page is shown and kept with the sign-in after that.
async function setupSecret(context: Context, signIn: PendingSignIn): Promise<string> {
  const sealed = signIn.flow.totpSecret ?? (await startTotp(context, signIn.user.id));
  if (signIn.flow.totpSecret === undefined) {
    await saveFlow(context, signIn.id, { ...signIn.flow, totpSecret: sealed }, signIn.expiresAt);
  }
  return openTotp(context, signIn.user.id, sealed);
}

function expired(context: Context): Response {
  return errorPage(context, 400, context.t("mfa.expired"), context.t("error.expiredTitle"));
}

function signInField(signIn: PendingSignIn): Html {
  return html`
    <input type="hidden" name="sign_in" value="${signIn.id}" />
  `;
}

/**
 * Where "Use another account" goes from the second step: the login page, for the same app or the same page. The
 * sign-in left behind expires on its own.
 */
function restartPath(signIn: PendingSignIn): string {
  const { authorizeFlow, next } = signIn.flow;
  return `/login?${new URLSearchParams(authorizeFlow === undefined ? { next } : { flow: authorizeFlow }).toString()}`;
}

function otherAccountLink(context: Context, signIn: PendingSignIn): Html {
  return html`
    <a href="${restartPath(signIn)}">${context.t("mfa.otherAccount")}</a>
  `;
}

function codePage(context: Context, signIn: PendingSignIn, error?: string, status?: number): Response {
  const { t } = context;
  const intro = t("mfa.codeIntro", { email: signIn.user.email });
  // The code from the app takes digits, and its field shows a keypad on a phone. A recovery code has letters, so it
  // has a form of its own, which posts the same field: the server takes either in either.
  return page(context, {
    title: t("mfa.codeTitle"),
    description: signIn.appName === undefined ? intro : `${t("authorize.loginFor", { app: signIn.appName })} ${intro}`,
    lead: tile("ic-phosphor-shield-check", "accent"),
    status,
    isFocused: true,
    formTargets: signIn.formTargets,
    links: otherAccountLink(context, signIn),
    body: html`
      ${formAlert(error)}
      <form class="stack" method="post" action="/login/code" novalidate>
        ${csrfField(context)} ${signInField(signIn)}
        ${field({
          name: "code",
          label: t("mfa.code"),
          type: "text",
          autocomplete: "one-time-code",
          inputMode: "numeric",
          isOneTimeCode: true,
          maxLength: MAX_CODE_LENGTH,
          hasFocus: true,
        })}
        <div class="form-actions"><button class="btn primary" type="submit">${t("login.submit")}</button></div>
      </form>
      <details class="disclosure recovery-disclosure">
        <summary>
          <i class="ic-phosphor-lifebuoy" aria-hidden="true"></i>
          ${t("mfa.useRecovery")}
        </summary>
        <form class="stack" method="post" action="/login/code" novalidate>
          ${csrfField(context)} ${signInField(signIn)}
          <div class="field">
            <label class="label" for="field-recovery-code">${t("mfa.recoveryCode")}</label>
            <input
              class="ipt"
              id="field-recovery-code"
              name="code"
              type="text"
              autocomplete="off"
              maxlength="${MAX_CODE_LENGTH}"
              required
              spellcheck="false"
              autocapitalize="none"
              aria-describedby="field-recovery-code-hint"
            />
            <p class="hint" id="field-recovery-code-hint">${t("mfa.recoveryCodeHint")}</p>
          </div>
          <div class="form-actions fill">
            <button class="btn secondary" type="submit">${t("login.submit")}</button>
          </div>
        </form>
      </details>
    `,
  });
}

function setupPage(context: Context, signIn: PendingSignIn, secret: string, error?: string): Response {
  const { t } = context;
  return page(context, {
    title: t("mfa.setupTitle"),
    description: t("mfa.requiredIntro"),
    lead: tile("ic-phosphor-shield-check", "accent"),
    status: error === undefined ? undefined : 400,
    isFocused: true,
    formTargets: signIn.formTargets,
    links: otherAccountLink(context, signIn),
    body: html`
      ${totpSetup(context, { user: signIn.user, secret, action: "/login/setup", hidden: signInField(signIn), error })}
    `,
  });
}

// Too many wrong codes: the sign-in ends, and the password must be typed again.
function tooMany(context: Context): Response {
  return errorPage(context, 429, context.t("mfa.locked"));
}

/** `/login/code` and `/login/setup`: the second step of a sign-in, after the password. */
export const mfaRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/login/code",
    access: "public",
    async handle(context) {
      const signIn = await findSignIn(context, context.url.searchParams.get("sign_in"), "verify");
      return signIn === undefined ? expired(context) : codePage(context, signIn);
    },
  },
  {
    method: "POST",
    path: "/login/code",
    access: "public",
    async handle(context) {
      const parsed = codeForm(context.form);
      const signIn = parsed.ok ? await findSignIn(context, parsed.value.sign_in, "verify") : undefined;
      if (!parsed.ok || signIn === undefined) {
        return expired(context);
      }
      const { user, flow } = signIn;
      const attempt = await beginCodeAttempt(context, user.id, signIn.id);
      if (attempt === undefined) {
        await deleteFlow(context, signIn.id);
        return tooMany(context);
      }
      const amr = await checkSecondFactor(context, user.id, parsed.value.code);
      if (amr === undefined) {
        if (!(await attempt.failed())) {
          await deleteFlow(context, signIn.id);
          return tooMany(context);
        }
        return codePage(context, signIn, context.t("mfa.wrongCode"), 401);
      }
      await attempt.succeeded();
      await deleteFlow(context, signIn.id);
      const position = await signInAs(context, user, amr, flow.authorizeFlow);
      return position === "full"
        ? accountsFullPage(context, { next: flow.next, flow: await loginFlow(context, flow.authorizeFlow ?? null) })
        : redirect(afterSignIn(flow.next, flow.authorizeFlow, position));
    },
  },
  {
    method: "GET",
    path: "/login/setup",
    access: "public",
    async handle(context) {
      const signIn = await findSignIn(context, context.url.searchParams.get("sign_in"), "enroll");
      return signIn === undefined ? expired(context) : setupPage(context, signIn, await setupSecret(context, signIn));
    },
  },
  {
    method: "POST",
    path: "/login/setup",
    access: "public",
    async handle(context) {
      const { t } = context;
      const parsed = codeForm(context.form);
      const signIn = parsed.ok ? await findSignIn(context, parsed.value.sign_in, "enroll") : undefined;
      if (!parsed.ok || signIn === undefined) {
        return expired(context);
      }
      const { user, flow } = signIn;
      if (flow.totpSecret === undefined) {
        return expired(context);
      }
      // Checked before enrolling: the recovery codes show once, on the page a full browser would not get.
      if (!(await hasRoomFor(context, user.email))) {
        await deleteFlow(context, signIn.id);
        return accountsFullPage(context, {
          next: flow.next,
          flow: await loginFlow(context, flow.authorizeFlow ?? null),
        });
      }
      const codes = await confirmTotp(context, {
        userId: user.id,
        sealed: flow.totpSecret,
        code: parsed.value.code,
        audit: {
          id: randomId(),
          at: context.now,
          action: "user.mfa_enabled",
          actor: { type: "user", id: user.id },
          targetType: "user",
          targetId: user.id,
          ip: context.ip,
        },
      });
      if (codes === "wrong") {
        return setupPage(context, signIn, await setupSecret(context, signIn), t("mfa.wrongCode"));
      }
      if (codes === "enrolled") {
        await deleteFlow(context, signIn.id);
        return expired(context);
      }
      await deleteFlow(context, signIn.id);
      const position = await signInAs(context, user, ["pwd", "otp", "mfa"], flow.authorizeFlow);
      if (position === "full") {
        return accountsFullPage(context, {
          next: flow.next,
          flow: await loginFlow(context, flow.authorizeFlow ?? null),
        });
      }
      const response = page(context, {
        title: t("mfa.recoveryTitle"),
        description: t("mfa.recoveryIntro"),
        illustration: shieldCheck(),
        isFocused: true,
        body: html`
          ${recoveryCodeList(context, codes)}
          <div class="form-actions fill">
            <a class="btn primary" href="${afterSignIn(flow.next, flow.authorizeFlow, position)}">
              <span>${t("mfa.continue")}</span>
              <i class="btn-icon ic-phosphor-arrow-right" aria-hidden="true"></i>
            </a>
          </div>
        `,
      });
      response.headers.set("Cache-Control", "no-store");
      return response;
    },
  },
];
