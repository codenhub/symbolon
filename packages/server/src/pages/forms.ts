import type { ValidationFailure } from "@codenhub/validation";

import type { Context } from "../web/context";
import { CSRF_FIELD } from "../web/csrf";
import { html, type Html } from "../web/html";

/** The message each field shows, by field name. */
export type FieldErrors = Readonly<Record<string, string>>;

/** One input of a form. */
export interface FieldOptions {
  readonly name: string;
  readonly label: string;
  readonly type: "text" | "email" | "password";
  readonly autocomplete: string;
  /** What to fill it with; never a password. */
  readonly value?: string | undefined;
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
  readonly maxLength?: number | undefined;
  readonly isRequired?: boolean | undefined;
  readonly hasFocus?: boolean | undefined;
}

/**
 * A labelled input, with its hint and its error tied to it for screen readers.
 *
 * @param options - The input.
 * @returns The markup.
 */
export function field(options: FieldOptions): Html {
  const id = `field-${options.name}`;
  const hintId = options.hint === undefined ? undefined : `${id}-hint`;
  const errorId = options.error === undefined ? undefined : `${id}-error`;
  const describedBy = [hintId, errorId].filter((value) => value !== undefined).join(" ");
  return html`
    <div class="field">
      <label class="label" for="${id}">${options.label}</label>
      <input
        class="ipt"
        id="${id}"
        name="${options.name}"
        type="${options.type}"
        autocomplete="${options.autocomplete}"
        ${
          options.value === undefined
            ? ""
            : html`
                value="${options.value}"
              `
        }
        ${
          options.maxLength === undefined
            ? ""
            : html`
                maxlength="${options.maxLength}"
              `
        }
        ${
          options.isRequired === false
            ? ""
            : html`
                required
              `
        }
        ${
          options.hasFocus === true
            ? html`
                autofocus
              `
            : ""
        }
        ${
          errorId === undefined
            ? ""
            : html`
                aria-invalid="true"
              `
        }
        ${
          describedBy === ""
            ? ""
            : html`
                aria-describedby="${describedBy}"
              `
        }
      />
      ${
        hintId === undefined
          ? ""
          : html`
              <p class="hint" id="${hintId}">${options.hint}</p>
            `
      }
      ${
        errorId === undefined
          ? ""
          : html`
              <p class="hint destructive" id="${errorId}">${options.error}</p>
            `
      }
    </div>
  `;
}

/**
 * The hidden field with the CSRF token, which every `POST` form carries.
 *
 * @param context - The request.
 * @returns The markup.
 */
export function csrfField(context: Context): Html {
  return html`
    <input type="hidden" name="${CSRF_FIELD}" value="${context.csrfToken}" />
  `;
}

/**
 * An alert above a form, announced by screen readers when the page loads with it.
 *
 * @param message - The text, if any.
 * @returns The markup, or nothing.
 */
export function formAlert(message: string | undefined): Html {
  return message === undefined
    ? html``
    : html`
        <div role="alert"><p class="alert destructive">${message}</p></div>
      `;
}

/**
 * The message of each field that failed validation, the first issue of each.
 *
 * @param context - The request, for its language.
 * @param failure - What validation found.
 * @returns Messages by field name.
 */
export function fieldErrors(context: Context, failure: ValidationFailure): FieldErrors {
  const errors: Record<string, string> = {};
  for (const issue of failure.issues) {
    const [name] = issue.path;
    if (typeof name !== "string" || errors[name] !== undefined) {
      continue;
    }
    errors[name] =
      issue.code === "too_big"
        ? context.t("field.tooLong")
        : issue.code === "invalid_format"
          ? context.t("field.email")
          : context.t("field.required");
  }
  return errors;
}
