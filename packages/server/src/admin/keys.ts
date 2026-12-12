import type { SigningKey } from "@symbolon/core";

import { csrfField } from "../pages/forms";
import { keyRotate } from "../pages/illustrations";
import {
  alert,
  button,
  copyButton,
  dialog,
  dialogTrigger,
  emptyState,
  propertyList,
  section,
  settingsGroup,
  settingsRow,
  statusBadge,
} from "../pages/ui";
import { KEY_PREPUBLISH_SECONDS, RETIRED_KEY_SECONDS } from "../signing-keys";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { admin, adminPage, storeError, time } from "./layout";

/** The current or upcoming signing key, with a copyable identifier. */
function keySection(context: Context, key: SigningKey): Html {
  const { t } = context;
  const isNext = key.state === "next";
  return section({
    id: `key-${key.kid}`,
    title: isNext ? t("keys.nextKey") : t("keys.currentKey"),
    // The title and the badge say what the current key does; only the next key's start time needs a line.
    description: isNext
      ? html`
          ${t("keys.startsSigning")} ${time(context, key.stateChangedAt + KEY_PREPUBLISH_SECONDS)}
        `
      : undefined,
    action: statusBadge({ tone: isNext ? "pending" : "active", label: t(`keys.state.${key.state}`) }),
    body: propertyList([
      {
        label: t("keys.kid"),
        value: html`
          <span class="record-id">
            <code class="code" title="${key.kid}">${key.kid}</code>
            ${copyButton(context, key.kid, { isIconOnly: true })}
          </span>
        `,
      },
      { label: t("keys.alg"), value: key.alg },
      { label: t("keys.created"), value: time(context, key.createdAt) },
    ]),
  });
}

/** What rotating does, said before it starts: the same words in the dialog and on the page without the script. */
function rotateText(context: Context): string {
  return context.t("keys.rotateText", { hours: KEY_PREPUBLISH_SECONDS / 3600 });
}

async function keysPage(context: Context, state: { alert?: string; status?: number } = {}): Promise<Response> {
  const { t } = context;
  const keys = await context.services.store.signingKeys.list();
  const active = keys.filter((key) => key.state === "active");
  const next = keys.filter((key) => key.state === "next");
  const retired = keys.filter((key) => key.state === "retired");
  const isRotating = next.length > 0;
  const rotate = button({
    label: t("keys.rotate"),
    icon: "ic-phosphor-arrows-clockwise",
    kind: "primary",
    type: "submit",
  });
  const previous =
    retired.length > 0 &&
    section({
      id: "keys-previous",
      title: t("keys.previous"),
      description: t("keys.previousText"),
      body: settingsGroup(
        retired.map((key) =>
          settingsRow({
            icon: "ic-phosphor-key",
            title: html`
              <code class="code" title="${key.kid}">${key.kid}</code>
            `,
            // A retired key stays published until the tokens it signed have expired, then leaves by itself.
            description: html`
              ${t("keys.unpublished")} ${time(context, key.stateChangedAt + RETIRED_KEY_SECONDS)}
            `,
            end: html`
              <span class="status-badge">${key.alg}</span>
              ${statusBadge({ tone: "inactive", label: t("keys.state.retired") })}
            `,
          }),
        ),
      ),
    });
  return adminPage(context, {
    width: "wide",
    title: t("keys.title"),
    description: t("keys.intro", { hours: KEY_PREPUBLISH_SECONDS / 3600 }),
    section: "keys",
    status: state.status,
    alert: state.alert,
    actions:
      isRotating || keys.length === 0
        ? undefined
        : dialogTrigger({
            dialog: "rotate-keys",
            href: "/admin/keys/rotate",
            label: t("keys.rotate"),
            icon: "ic-phosphor-arrows-clockwise",
            kind: "primary",
          }),
    body:
      keys.length === 0
        ? emptyState({ illustration: keyRotate(), title: t("keys.noneTitle"), text: t("keys.none") })
        : html`
            ${
              isRotating &&
              state.alert === undefined &&
              alert({ intent: "info", title: t("keys.rotatingTitle"), text: t("keys.rotatingText") })
            }
            ${active.map((key) => keySection(context, key))} ${next.map((key) => keySection(context, key))} ${previous}
            ${
              !isRotating &&
              dialog(context, {
                id: "rotate-keys",
                title: t("keys.rotateTitle"),
                description: rotateText(context),
                body: html`
                  <ul class="key-impact">
                    <li>
                      <i class="ic-phosphor-broadcast" aria-hidden="true"></i>
                      ${t("keys.impactPublished")}
                    </li>
                    <li>
                      <i class="ic-phosphor-users-three" aria-hidden="true"></i>
                      ${t("keys.impactSessions")}
                    </li>
                  </ul>
                `,
                action: "/admin/keys/rotate",
                actions: rotate,
              })
            }
          `,
  });
}

/** `/admin/keys`: the keys that sign ID tokens, and starting a rotation. */
export const keyRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/admin/keys",
    access: { permission: "keys:write" },
    recent: true,
    handle: (context) => keysPage(context),
  },
  {
    // What the Rotate button leads to without the script, which opens a dialog instead.
    method: "GET",
    path: "/admin/keys/rotate",
    access: { permission: "keys:write" },
    recent: true,
    async handle(context) {
      const { t } = context;
      return adminPage(context, {
        title: t("keys.rotateTitle"),
        illustration: keyRotate(),
        section: "keys",
        back: { href: "/admin/keys", label: t("keys.title") },
        body: html`
          <form class="stack confirm-panel" method="post" action="/admin/keys/rotate">
            ${csrfField(context)}
            <p class="text-body">${rotateText(context)}</p>
            <ul class="key-impact">
              <li>
                <i class="ic-phosphor-broadcast" aria-hidden="true"></i>
                ${t("keys.impactPublished")}
              </li>
              <li>
                <i class="ic-phosphor-users-three" aria-hidden="true"></i>
                ${t("keys.impactSessions")}
              </li>
            </ul>
            <div class="form-actions">
              ${button({ label: t("keys.rotate"), icon: "ic-phosphor-arrows-clockwise", kind: "primary", type: "submit" })}
              ${button({ label: t("common.cancel"), kind: "ghost", href: "/admin/keys" })}
            </div>
          </form>
        `,
      });
    },
  },
  {
    method: "POST",
    path: "/admin/keys/rotate",
    access: { permission: "keys:write" },
    recent: true,
    async handle(context) {
      try {
        await context.services.keys.rotate({ type: "user", id: admin(context).user.id }, context.ip);
      } catch (error) {
        if (storeError(error) !== "key_state_taken") {
          throw error;
        }
        return keysPage(context, { alert: context.t("keys.rotating"), status: 409 });
      }
      return redirect("/admin/keys?done=rotationStarted");
    },
  },
];
