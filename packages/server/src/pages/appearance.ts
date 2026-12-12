import type { Appearance } from "@symbolon/core";

import { APPEARANCE_CHOICES } from "../appearance";
import type { Context } from "../web/context";
import { html, type Html } from "../web/html";
import { select, type FieldErrors } from "./forms";
import { hint } from "./ui";

type Theme = (typeof APPEARANCE_CHOICES.theme)[number];

function miniWindow(): Html {
  return html`
    <rect width="128" height="72" fill="var(--preview-ground)" />
    <rect x="10" y="9" width="108" height="59" rx="5" fill="var(--preview-sidebar)" />
    <rect x="47" y="13" width="67" height="51" rx="3" fill="var(--preview-paper)" />
    <circle cx="17" cy="17" r="1.5" fill="var(--preview-line)" />
    <circle cx="22" cy="17" r="1.5" fill="var(--preview-line)" />
    <circle cx="27" cy="17" r="1.5" fill="var(--preview-line)" />
    <rect x="15" y="25" width="26" height="7" rx="2" fill="var(--preview-highlight)" />
    <rect x="19" y="28" width="15" height="1.5" rx="0.75" fill="var(--preview-accent)" />
    <rect x="19" y="37" width="18" height="2" rx="1" fill="var(--preview-line)" />
    <rect x="19" y="44" width="13" height="2" rx="1" fill="var(--preview-line)" />
    <rect x="54" y="22" width="24" height="3" rx="1.5" fill="var(--preview-heading)" />
    <rect x="54" y="30" width="46" height="2" rx="1" fill="var(--preview-line)" />
    <rect x="54" y="36" width="34" height="2" rx="1" fill="var(--preview-line)" />
    <rect x="54" y="45" width="53" height="12" rx="2" fill="var(--preview-detail)" />
    <rect x="59" y="50" width="26" height="2" rx="1" fill="var(--preview-line)" />
  `;
}

function themePreview(theme: Theme): Html {
  const window = miniWindow();
  return html`
    <span class="theme-preview" aria-hidden="true">
      <svg viewBox="0 0 128 72" data-preview-theme="${theme}">
        ${window}
        ${
          theme === "system" &&
          html`
            <svg x="64" width="64" height="72" viewBox="64 0 64 72" data-preview-theme="dark">${window}</svg>
          `
        }
      </svg>
      <span class="theme-check"><i class="ic-phosphor-check"></i></span>
    </span>
  `;
}

export function appearanceChoices(
  context: Context,
  options: {
    readonly saved: Appearance | undefined;
    readonly fallback: "inherit" | "system";
    readonly errors: FieldErrors;
  },
): Html {
  const { t } = context;
  const choices = <T extends string>(values: readonly T[]) =>
    options.fallback === "inherit" ? (["inherit", ...values] as const) : values;
  const isInvalid = (name: keyof Appearance) => options.errors[name] !== undefined;
  const selected = (name: keyof Appearance) =>
    (isInvalid(name) ? null : context.form.get(name)) ?? options.saved?.[name] ?? options.fallback;
  const theme = selected("theme");
  const themeError = isInvalid("theme");

  // One group: the theme previews as its first row, then a row for each drop-down, the control at the end.
  return html`
    <div class="row-group appearance-choices">
      <fieldset class="theme-field">
        <legend class="label">${t("appearance.theme")}</legend>
        <div class="theme-choices">
          ${choices(APPEARANCE_CHOICES.theme).map(
            (value) => html`
              <label class="theme-choice">
                <input
                  class="visually-hidden"
                  type="radio"
                  name="theme"
                  value="${value}"
                  ${
                    value === theme &&
                    html`
                      checked
                    `
                  }
                  ${
                    themeError &&
                    html`
                      aria-invalid="true" aria-describedby="field-theme-error"
                    `
                  }
                />
                ${themePreview(value === "inherit" ? (context.instanceAppearance.theme ?? "system") : value)}
                <span>${t(`appearance.${value}`)}</span>
              </label>
            `,
          )}
        </div>
        ${
          themeError &&
          html`
            <p class="hint field-error" id="field-theme-error">${t("appearance.invalid")}</p>
          `
        }
      </fieldset>
      ${(["contrast", "motion"] as const).map(
        (name) => html`
          <div class="appearance-row">
            ${select({
              name,
              label: t(`appearance.${name}`),
              error: isInvalid(name) ? t("appearance.invalid") : undefined,
              choices: choices(APPEARANCE_CHOICES[name]).map((value) => ({
                value,
                label: t(`appearance.${value}`),
                isChosen: selected(name) === value,
              })),
            })}
            ${
              name === "motion" &&
              hint(context, { id: "motion-about", topic: t("appearance.motion"), text: t("appearance.motionHint") })
            }
          </div>
        `,
      )}
    </div>
  `;
}
