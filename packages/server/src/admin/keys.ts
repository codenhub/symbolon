import type { SigningKeyState } from "@symbolon/core";

import { csrfField } from "../pages/forms";
import { KEY_PREPUBLISH_SECONDS, RETIRED_KEY_SECONDS } from "../signing-keys";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { admin, adminPage, storeError, table, time } from "./layout";

function stateBadge(context: Context, state: SigningKeyState) {
  const intent = state === "active" ? "success" : state === "next" ? "info" : "";
  return html`
    <span class="badge ${intent}">${context.t(`keys.state.${state}`)}</span>
  `;
}

function nextChange(what: string, when: Html): Html {
  return html`
    <div class="cell-main">
      <span>${what}</span>
      <span class="hint">${when}</span>
    </div>
  `;
}

async function keysPage(context: Context, state: { alert?: string; status?: number } = {}): Promise<Response> {
  const { t } = context;
  const keys = await context.services.store.signingKeys.list();
  const isRotating = keys.some((key) => key.state === "next");
  const rows = keys.map((key) => {
    // When the key moves on by itself: a next key starts signing, a retired one leaves the JWKS.
    const change =
      key.state === "next"
        ? nextChange(t("keys.startsSigning"), time(context, key.stateChangedAt + KEY_PREPUBLISH_SECONDS))
        : key.state === "retired"
          ? nextChange(t("keys.unpublished"), time(context, key.stateChangedAt + RETIRED_KEY_SECONDS))
          : "";
    return html`
      <tr>
        <td><code class="code" title="${key.kid}">${key.kid}</code></td>
        <td class="col-optional">${key.alg}</td>
        <td>${stateBadge(context, key.state)}</td>
        <td class="cell-nowrap col-optional">${time(context, key.createdAt)}</td>
        <td class="cell-nowrap">${change}</td>
      </tr>
    `;
  });
  return adminPage(context, {
    title: t("keys.title"),
    description: t("keys.intro", { hours: KEY_PREPUBLISH_SECONDS / 3600 }),
    section: "keys",
    status: state.status,
    alert: state.alert,
    actions: isRotating
      ? undefined
      : html`
          <form method="post" action="/admin/keys/rotate">
            ${csrfField(context)}
            <button class="btn secondary" type="submit">
              <i class="ic-phosphor-arrows-clockwise" aria-hidden="true"></i>
              ${t("keys.rotate")}
            </button>
          </form>
        `,
    body: html`
      ${table(
        t("keys.title"),
        [
          t("keys.kid"),
          { label: t("keys.alg"), class: "col-optional" },
          t("keys.stateLabel"),
          { label: t("keys.created"), class: "col-optional" },
          t("keys.next"),
        ],
        rows,
        t("keys.none"),
      )}
      ${
        isRotating &&
        html`
          <p class="text-body hint">${t("keys.rotating")}</p>
        `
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
