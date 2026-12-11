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
  section,
  settingsGroup,
  settingsRow,
  statusBadge,
  tile,
} from "../pages/ui";
import { KEY_PREPUBLISH_SECONDS, RETIRED_KEY_SECONDS } from "../signing-keys";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { admin, adminPage, storeError, time } from "./layout";

/** One fact of a key's card: its label over its value. */
function fact(label: string, value: Html | string): Html {
  return html`
    <div class="key-fact">
      <dt>${label}</dt>
      <dd>${value}</dd>
    </div>
  `;
}

/** The key that signs now, or the one about to, as a card with its id to copy. */
function keyCard(context: Context, key: SigningKey): Html {
  const { t } = context;
  const isNext = key.state === "next";
  return html`
    <article class="key-card ${isNext ? "key-card-next" : ""}" aria-labelledby="key-${key.kid}">
      <div class="key-card-head">
        ${isNext ? tile("ic-phosphor-hourglass-medium", "amber") : tile("ic-phosphor-key", "accent")}
        <div class="key-card-title">
          <h2 class="section-title" id="key-${key.kid}">${isNext ? t("keys.nextKey") : t("keys.currentKey")}</h2>
          <p class="hint">
            ${
              isNext
                ? html`
                    ${t("keys.startsSigning")} ${time(context, key.stateChangedAt + KEY_PREPUBLISH_SECONDS)}
                  `
                : t("keys.currentKeyText")
            }
          </p>
        </div>
        ${statusBadge({ tone: isNext ? "pending" : "active", label: t(`keys.state.${key.state}`) })}
      </div>
      <dl class="key-facts">
        ${fact(
          t("keys.kid"),
          html`
            <span class="key-kid">
              <code class="code" title="${key.kid}">${key.kid}</code>
              ${copyButton(context, key.kid, { isIconOnly: true })}
            </span>
          `,
        )}
        ${fact(t("keys.alg"), key.alg)} ${fact(t("keys.created"), time(context, key.createdAt))}
      </dl>
    </article>
  `;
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
      icon: "ic-phosphor-clock-counter-clockwise",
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
              <span class="badge">${key.alg}</span>
              ${statusBadge({ tone: "inactive", label: t("keys.state.retired") })}
            `,
          }),
        ),
      ),
    });
  return adminPage(context, {
    title: t("keys.title"),
    description: t("keys.intro", { hours: KEY_PREPUBLISH_SECONDS / 3600 }),
    section: "keys",
    status: state.status,
    alert: state.alert,
    isWide: false,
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
            <div class="key-cards">
              ${active.map((key) => keyCard(context, key))} ${next.map((key) => keyCard(context, key))}
            </div>
            ${previous}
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
        isWide: false,
        body: html`
          <form class="form-panel confirm-panel" method="post" action="/admin/keys/rotate">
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
