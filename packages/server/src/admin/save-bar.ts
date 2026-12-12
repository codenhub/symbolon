import { button, toast } from "../pages/ui";
import type { Context } from "../web/context";
import { html, type Html } from "../web/html";

/**
 * The end of a settings form, with its one Save. Without the script it is a button at the end of the form. The
 * script (browser/enhance.ts, "save bar") turns it into a bar above the bottom edge that appears only
 * once the form differs from what was loaded, says so, and offers to discard the changes.
 *
 * @param context - The request.
 * @returns The markup, the form's last child.
 */
export function saveBar(context: Context): Html {
  const { t } = context;
  return html`
    <div class="save-bar" data-save-bar>
      <p class="save-bar-saved">
        <i class="ic-phosphor-check" aria-hidden="true"></i>
        ${t("common.savedButton")}
      </p>
      <p class="save-bar-text">${t("saveBar.unsaved")}</p>
      <div class="save-bar-actions">
        <button class="btn secondary ghost save-bar-discard" type="reset">
          <span>${t("saveBar.discard")}</span>
        </button>
        ${button({ label: t("common.save"), icon: "ic-phosphor-check", kind: "primary", type: "submit" })}
      </div>
    </div>
  `;
}

/**
 * The toast a change left, named for what changed, such as "App saved". The dashboard's own notices are generic;
 * these keys are not among them, so it shows nothing for them.
 *
 * @param context - The request, whose `done` parameter names the change.
 * @param texts - The text of each key this page knows.
 * @returns The toast, or nothing.
 */
export function doneToast(context: Context, texts: Readonly<Record<string, string>>): Html | false {
  const done = context.url.searchParams.get("done") ?? "";
  const text = Object.hasOwn(texts, done) ? texts[done] : undefined;
  return text !== undefined && toast(context, { intent: "success", text });
}
