import { array, json, object, oneOf, optional, string } from "@codenhub/validation";
import { permissionsOf, randomId, randomToken, sha256, type OneTimeToken, type Store } from "@symbolon/core";

import { mayGrant } from "./admin/guard";
import {
  alreadyRegisteredEmail,
  CONFIRM_LINK_SECONDS,
  instanceLink,
  INVITATION_LINK_SECONDS,
  invitationEmail,
  recipientLanguage,
  signUpEmail,
} from "./emails";
import { sendMail, type StoredMail } from "./mail";
import type { Context } from "./web/context";

/** The setting that holds the registration mode. */
export const REGISTRATION_SETTING = "registration";

/**
 * Who may bring a new account in. `closed`: admins with `users:write` add and invite users. `invite_only`: any
 * signed-in user may invite too. `open`: anyone may sign up at `/register`, confirming their address first.
 */
export const REGISTRATION_MODES = ["closed", "invite_only", "open"] as const;

/** A registration mode. */
export type RegistrationMode = (typeof REGISTRATION_MODES)[number];

/** The most roles an invitation carries. */
const MAX_INVITED_ROLES = 100;

const registrationModeOf = oneOf(REGISTRATION_MODES);

const invitationData = json(
  object({
    id: string({ min: 1, max: 64 }),
    email: string({ min: 1, max: 254 }),
    roles: optional(array(string({ min: 1, max: 64 }), { max: MAX_INVITED_ROLES })),
    // The sender, for the previous release, which kept it here rather than in the token's `createdBy`; never trusted.
    invitedBy: optional(string({ min: 1, max: 64 })),
  }),
);

/**
 * The registration mode, `closed` until an admin chooses another, so a new instance takes no sign-ups
 * (invariant 1).
 *
 * @param store - The store.
 * @returns The mode.
 */
export async function registrationMode(store: Store): Promise<RegistrationMode> {
  const parsed = registrationModeOf(await store.settings.get(REGISTRATION_SETTING));
  return parsed.ok ? parsed.value : "closed";
}

/**
 * A link that creates an account, stored as an `invitation` token: an invitation someone sent, or the link that
 * confirms the address of someone signing up, which no one sent. No account exists until it is used.
 */
export interface Invitation {
  /** Names the invitation in the dashboard and the audit log, which never show the address. */
  readonly id: string;
  /** The address the link was sent to, which the account gets. */
  readonly email: string;
  /** The roles the account gets, if the inviter may still grant them. */
  readonly roles: readonly string[];
  /** The user who sent it; `undefined` for a sign-up. */
  readonly invitedBy?: string | undefined;
  /** When it stops working. */
  readonly expiresAt: number;
}

/**
 * Reads an `invitation` token.
 *
 * @param token - The token.
 * @returns The invitation, or `undefined` when its data is not one.
 */
export function readInvitation(token: OneTimeToken): Invitation | undefined {
  const parsed = invitationData(token.data ?? "");
  if (!parsed.ok) {
    return undefined;
  }
  const { id, email, roles } = parsed.value;
  const invitedBy = token.createdBy;
  // A sign-up grants nothing, whatever its data says.
  return { id, email, roles: invitedBy === undefined ? [] : (roles ?? []), invitedBy, expiresAt: token.expiresAt };
}

/** A page of the invitations waiting, with their tokens and how many are waiting in all. */
export interface PendingInvitations {
  readonly items: readonly { readonly token: OneTimeToken; readonly invitation: Invitation }[];
  readonly total: number;
}

/**
 * The invitations someone sent that are still waiting, newest first, a page at a time. Sign-ups are left out:
 * anyone can start one, and it is not an invitation an admin would revoke.
 *
 * @param store - The store.
 * @param query - Whose invitations, if only one user's, and which page.
 * @param now - The current time.
 * @returns The page.
 */
export async function pendingInvitations(
  store: Store,
  query: { readonly sentBy?: string | undefined; readonly limit: number; readonly offset: number },
  now: number,
): Promise<PendingInvitations> {
  const { items, total } = await store.oneTimeTokens.listCreated(
    { purpose: "invitation", createdBy: query.sentBy, limit: query.limit, offset: query.offset },
    now,
  );
  return {
    items: items.flatMap((token) => {
      const invitation = readInvitation(token);
      return invitation === undefined ? [] : [{ token, invitation }];
    }),
    total,
  };
}

/**
 * The roles an invitation gives when it is used. The inviter must still be active, and may still invite: a user
 * without `users:write` only while registration is not closed. Each role is given only if it still exists and
 * the inviter could still grant it, so an invitation never outlives its sender's access.
 *
 * @param context - The request.
 * @param invitation - The invitation.
 * @returns The ids of the roles to give, or `undefined` when the invitation no longer works.
 */
export async function rolesToGive(context: Context, invitation: Invitation): Promise<readonly string[] | undefined> {
  const { store } = context.services;
  const mode = await registrationMode(store);
  if (invitation.invitedBy === undefined) {
    return mode === "open" ? [] : undefined;
  }
  const inviter = await store.users.findById(invitation.invitedBy);
  if (inviter === undefined || inviter.user.status !== "active") {
    return undefined;
  }
  const [held, roles] = await Promise.all([store.users.rolesOf(inviter.user.id), store.roles.list()]);
  if (!permissionsOf(held).has("users:write") && mode === "closed") {
    return undefined;
  }
  return roles.filter((role) => invitation.roles.includes(role.id) && mayGrant(held, [role])).map((role) => role.id);
}

/** Who asks for a link that creates an account, and what it gives. */
export interface LinkRequest {
  /** The address, already validated and lowercased. */
  readonly email: string;
  /** The ids of the roles the account gets. */
  readonly roles: readonly string[];
  /** The user inviting; `undefined` for someone signing up. */
  readonly invitedBy?: { readonly id: string; readonly email: string } | undefined;
}

/**
 * Mails a link that creates an account at an address or, when the address has an account, a note that says so
 * and how to sign in. Run after the response: what it finds is not for whoever asked (invariant 3).
 *
 * @param context - The request.
 * @param settings - The mail settings.
 * @param request - The address and what the account gets.
 */
export async function mailAccountLink(context: Context, settings: StoredMail, request: LinkRequest): Promise<void> {
  const { store } = context.services;
  const { invitedBy } = request;
  const existing = await store.users.findByEmail(request.email);
  if (existing !== undefined) {
    const language = await recipientLanguage(context, existing.user);
    await sendMail(
      context.services,
      settings,
      alreadyRegisteredEmail(language, context, request.email, invitedBy?.email),
    );
    return;
  }
  const token = randomToken();
  const id = randomId();
  const roles = invitedBy === undefined ? [] : request.roles;
  await store.oneTimeTokens.create(
    {
      hash: await sha256(token),
      purpose: "invitation",
      // `invitedBy` is kept for instances of the previous release during a rolling upgrade, which read the sender
      // only from the data; it can be dropped in a later release. This release never trusts it: the sender comes
      // only from `createdBy`.
      data: JSON.stringify({ id, email: request.email, roles, invitedBy: invitedBy?.id }),
      createdBy: invitedBy?.id,
      createdAt: context.now,
      expiresAt: context.now + (invitedBy === undefined ? CONFIRM_LINK_SECONDS : INVITATION_LINK_SECONDS),
    },
    // A sign-up is recorded when the account is created: anyone can ask for one.
    invitedBy === undefined
      ? undefined
      : {
          id: randomId(),
          at: context.now,
          action: "user.invited",
          actor: { type: "user", id: invitedBy.id },
          targetType: "invitation",
          targetId: id,
          ip: context.ip,
          details: { roles },
        },
  );
  const language = await recipientLanguage(context);
  const url = instanceLink(context, "/join", token);
  await sendMail(
    context.services,
    settings,
    invitedBy === undefined
      ? signUpEmail(language, context, request.email, url)
      : invitationEmail(language, context, request.email, url, invitedBy.email),
  );
}
