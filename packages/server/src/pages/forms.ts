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
  readonly type: "text" | "email" | "password" | "url" | "number" | "search";
  readonly autocomplete: string;
  /** What to fill it with; never a password. */
  readonly value?: string | undefined;
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
  readonly maxLength?: number | undefined;
  readonly isRequired?: boolean | undefined;
  readonly hasFocus?: boolean | undefined;
  /** The keyboard a touch screen shows, such as digits only. */
  readonly inputMode?: "numeric" | undefined;
  /**
   * Whether it takes a one-time code: the page sends the form as soon as the field holds six digits, whatever spaces
   * or dash they were typed with.
   */
  readonly isOneTimeCode?: boolean | undefined;
}

/**
 * A labelled input, with its hint and its error tied to it for screen readers. A password field gets a button that
 * shows what was typed and a line that says when Caps Lock is on.
 *
 * @param options - The input.
 * @returns The markup.
 */
export function field(options: FieldOptions): Html {
  const id = `field-${options.name}`;
  const hintId = options.hint === undefined ? undefined : `${id}-hint`;
  const errorId = options.error === undefined ? undefined : `${id}-error`;
  const describedBy = [hintId, errorId].filter((value) => value !== undefined).join(" ");
  const isPassword = options.type === "password";
  const input = html`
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
      ${
        options.inputMode === undefined
          ? ""
          : html`
              inputmode="${options.inputMode}"
            `
      }
      ${
        options.isOneTimeCode === true
          ? html`
              data-one-time-code spellcheck="false" autocapitalize="none"
            `
          : ""
      }
    />
  `;
  return html`
    <div class="field">
      <label class="label" for="${id}">${options.label}</label>
      ${
        isPassword
          ? html`
              <div class="password-field">
                ${input}
                <button class="btn ghost icon reveal" type="button" data-reveal="${id}" hidden>
                  <i class="ic-phosphor-eye" aria-hidden="true"></i>
                  <i class="ic-phosphor-eye-slash" aria-hidden="true"></i>
                </button>
              </div>
            `
          : input
      }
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
      ${
        isPassword &&
        html`
          <p class="hint caps-lock" data-caps-lock-for="${id}" aria-live="polite"></p>
        `
      }
    </div>
  `;
}

/**
 * A button that copies a text the page already shows, such as a key to type into an authenticator, exactly as given:
 * the page may show it grouped for reading. It shows only where the browser lets pages write to the clipboard.
 *
 * @param context - The request, for its language.
 * @param text - What it copies.
 * @returns The markup.
 */
export function copyButton(context: Context, text: string): Html {
  return html`
    <button
      class="btn secondary sm copy"
      type="button"
      data-copy="${text}"
      data-copied-label="${context.t("common.copied")}"
      hidden
    >
      <i class="ic-phosphor-copy" aria-hidden="true"></i>
      <i class="ic-phosphor-check" aria-hidden="true"></i>
      <span>${context.t("common.copy")}</span>
    </button>
  `;
}

/**
 * A listing's search input, which `/` focuses from anywhere on the page, with the key shown at its end.
 *
 * @param input - The input, `class="ipt"`, with `data-shortcut="/"` and a placeholder.
 * @returns The markup.
 */
export function searchField(input: Html): Html {
  return html`
    <div class="search-field">
      ${input}
      <kbd class="kbd shortcut-hint" data-shortcut-hint aria-hidden="true" hidden>/</kbd>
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
        <div class="flash" role="alert"><p class="alert destructive">${message}</p></div>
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

function describedBy(id: string, hint: string | undefined, error: string | undefined): string {
  return [hint === undefined ? undefined : `${id}-hint`, error === undefined ? undefined : `${id}-error`]
    .filter((value) => value !== undefined)
    .join(" ");
}

function hintAndError(id: string, hint: string | undefined, error: string | undefined): Html {
  return html`
    ${
      hint !== undefined &&
      html`
        <p class="hint" id="${id}-hint">${hint}</p>
      `
    }
    ${
      error !== undefined &&
      html`
        <p class="hint destructive" id="${id}-error">${error}</p>
      `
    }
  `;
}

/** A multi-line input. */
export interface TextareaOptions {
  readonly name: string;
  readonly label: string;
  readonly value?: string | undefined;
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
  readonly rows?: number | undefined;
  readonly maxLength?: number | undefined;
}

/**
 * A labelled multi-line input, such as a list with one entry per line.
 *
 * @param options - The input.
 * @returns The markup.
 */
export function textarea(options: TextareaOptions): Html {
  const id = `field-${options.name}`;
  const described = describedBy(id, options.hint, options.error);
  // The value is one interpolation, so formatting the template never changes what the field holds.
  return html`
    <div class="field">
      <label class="label" for="${id}">${options.label}</label>
      <textarea
        class="textarea"
        id="${id}"
        name="${options.name}"
        rows="${options.rows ?? 3}"
        ${
          options.maxLength !== undefined &&
          html`
            maxlength="${options.maxLength}"
          `
        }
        ${
          options.error !== undefined &&
          html`
            aria-invalid="true"
          `
        }
        ${
          described !== "" &&
          html`
            aria-describedby="${described}"
          `
        }
      >
${options.value ?? ""}</textarea>
      ${hintAndError(id, options.hint, options.error)}
    </div>
  `;
}

/** One choice of a {@link select} or a {@link checkboxes} group. */
export interface Choice {
  readonly value: string;
  readonly label: string;
  readonly isChosen?: boolean | undefined;
  /** Shown under a checkbox's label. */
  readonly hint?: string | undefined;
  readonly isDisabled?: boolean | undefined;
}

/**
 * A labelled drop-down.
 *
 * @param options - The field and its choices; the chosen one is selected.
 * @returns The markup.
 */
export function select(options: {
  readonly name: string;
  readonly label: string;
  readonly choices: readonly Choice[];
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
}): Html {
  const id = `field-${options.name}`;
  const described = describedBy(id, options.hint, options.error);
  return html`
    <div class="field">
      <label class="label" for="${id}">${options.label}</label>
      <select
        class="select"
        id="${id}"
        name="${options.name}"
        ${
          described !== "" &&
          html`
            aria-describedby="${described}"
          `
        }
      >
        ${options.choices.map(
          (choice) => html`
            <option
              value="${choice.value}"
              ${
                choice.isChosen === true &&
                html`
                  selected
                `
              }
            >
              ${choice.label}
            </option>
          `,
        )}
      </select>
      ${hintAndError(id, options.hint, options.error)}
    </div>
  `;
}

/**
 * One checkbox with its label.
 *
 * @param options - The checkbox; it posts `1` when checked, and nothing otherwise.
 * @returns The markup.
 */
export function checkbox(options: {
  readonly name: string;
  readonly label: string;
  readonly isChecked: boolean;
  readonly hint?: string | undefined;
}): Html {
  const id = `field-${options.name}`;
  return html`
    <div class="field">
      <label class="cluster tight">
        <input
          class="checkbox"
          type="checkbox"
          id="${id}"
          name="${options.name}"
          value="1"
          ${
            options.isChecked &&
            html`
              checked
            `
          }
          ${
            options.hint !== undefined &&
            html`
              aria-describedby="${id}-hint"
            `
          }
        />
        ${options.label}
      </label>
      ${hintAndError(id, options.hint, undefined)}
    </div>
  `;
}

/**
 * A group of checkboxes that post the same name, one value each.
 *
 * @param options - The group's legend and its choices; the chosen ones are checked.
 * @returns The markup.
 */
export function checkboxes(options: {
  readonly name: string;
  readonly legend: string;
  readonly choices: readonly Choice[];
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
}): Html {
  const id = `field-${options.name}`;
  return html`
    <fieldset class="stack tight">
      <legend class="label">${options.legend}</legend>
      ${options.choices.map(
        (choice) => html`
          <label class="cluster tight">
            <input
              class="checkbox"
              type="checkbox"
              name="${options.name}"
              value="${choice.value}"
              ${
                choice.isChosen === true &&
                html`
                  checked
                `
              }
              ${
                choice.isDisabled === true &&
                html`
                  disabled
                `
              }
            />
            <span>
              ${choice.label}
              ${
                choice.hint !== undefined &&
                html`
                  <span class="hint">${choice.hint}</span>
                `
              }
            </span>
          </label>
        `,
      )}
      ${hintAndError(id, options.hint, options.error)}
    </fieldset>
  `;
}
