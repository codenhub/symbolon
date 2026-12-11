// The interface's building blocks, shared by every page: alerts and toasts, dialogs, menus, tabs, choice cards,
// settings rows, property lists, empty states, status badges, copy fields and buttons. Each renders markup that works
// without JavaScript; browser/enhance.ts adds what needs a script, such as opening a dialog or dismissing a toast.
//
// The stylesheet keeps only the classes it finds written whole in src/pages and src/admin, so every class a helper
// can render is spelled out here, never built from parts.

import type { Context } from "../web/context";
import { CSRF_FIELD } from "../web/csrf";
import { html, type Html } from "../web/html";

/** What a message is about, which picks its color and icon. */
export type Intent = "info" | "success" | "warning" | "destructive";

const INTENT_ICONS: Readonly<Record<Intent, string>> = {
  info: "ic-phosphor-info",
  success: "ic-phosphor-check-circle",
  warning: "ic-phosphor-warning",
  destructive: "ic-phosphor-warning-circle",
};

const INTENT_CLASSES: Readonly<Record<Intent, string>> = {
  info: "alert info",
  success: "alert success",
  warning: "alert warning",
  destructive: "alert destructive",
};

/**
 * A Phosphor icon, hidden from screen readers.
 *
 * @param name - The whole class, such as `ic-phosphor-users`, so the stylesheet keeps it.
 * @returns The markup.
 *
 * @example
 * ```ts
 * html`<a href="/admin/users">${icon("ic-phosphor-users")} Users</a>`;
 * ```
 */
export function icon(name: string): Html {
  return html`
    <i class="${name}" aria-hidden="true"></i>
  `;
}

function hiddenCsrf(context: Context): Html {
  return html`
    <input type="hidden" name="${CSRF_FIELD}" value="${context.csrfToken}" />
  `;
}

/** An alert's parts. */
export interface AlertOptions {
  readonly intent: Intent;
  /** A short line above the text, in the text's weight plus one. */
  readonly title?: string | undefined;
  readonly text: string | Html;
  /** A button or link at the end, such as "Try again". */
  readonly action?: Html | undefined;
  readonly id?: string | undefined;
  /** `alert` for a failure the reader must see now, `status` for news that can wait; none for a lasting note. */
  readonly role?: "alert" | "status" | undefined;
}

/**
 * A message in a tinted box with its intent's icon: a failure, a warning, news or a note.
 *
 * @param options - The message.
 * @returns The markup.
 *
 * @example
 * ```ts
 * alert({ intent: "warning", title: t("apps.secretOnce"), text: t("apps.secretOnceText") });
 * ```
 */
export function alert(options: AlertOptions): Html {
  return html`
    <div
      class="${INTENT_CLASSES[options.intent]}"
      ${
        options.id !== undefined &&
        html`
          id="${options.id}"
        `
      }
      ${
        options.role !== undefined &&
        html`
          role="${options.role}"
        `
      }
    >
      <i class="alert-icon ${INTENT_ICONS[options.intent]}" aria-hidden="true"></i>
      <div class="alert-body">
        ${
          options.title !== undefined &&
          html`
            <p class="alert-title">${options.title}</p>
          `
        }
        <p class="alert-text">${options.text}</p>
      </div>
      ${
        options.action !== undefined &&
        html`
          <div class="alert-action">${options.action}</div>
        `
      }
    </div>
  `;
}

/**
 * News about what the reader just did, such as "Saved". With the script it floats as a toast at the corner of the
 * window, which closes itself after a few seconds; without it, it is a banner at the top of the page.
 *
 * @param context - The request, for the close button's label.
 * @param options - The message, usually `success`.
 * @returns The markup, a live region so screen readers read it.
 *
 * @example
 * ```ts
 * const done = context.url.searchParams.get("done");
 * html`${done === "saved" && toast(context, { intent: "success", text: t("notice.saved") })}`;
 * ```
 */
export function toast(
  context: Context,
  options: { readonly intent: Intent; readonly title?: string | undefined; readonly text: string | Html },
): Html {
  return html`
    <div class="flash" role="status" data-toast>
      <div class="${INTENT_CLASSES[options.intent]} toast">
        <i class="alert-icon ${INTENT_ICONS[options.intent]}" aria-hidden="true"></i>
        <div class="alert-body">
          ${
            options.title !== undefined &&
            html`
              <p class="alert-title">${options.title}</p>
            `
          }
          <p class="alert-text">${options.text}</p>
        </div>
        <button
          class="btn secondary ghost icon sm toast-close"
          type="button"
          data-toast-close
          aria-label="${context.t("common.dismiss")}"
          hidden
        >
          <i class="ic-phosphor-x" aria-hidden="true"></i>
        </button>
      </div>
    </div>
  `;
}

/** A button's look. */
export type ButtonKind = "primary" | "secondary" | "ghost" | "destructive" | "destructive-quiet";

const BUTTON_CLASSES: Readonly<Record<ButtonKind, string>> = {
  primary: "btn primary",
  secondary: "btn secondary",
  ghost: "btn secondary ghost",
  destructive: "btn destructive",
  "destructive-quiet": "btn destructive ghost edged",
};

/** A button's parts. */
export interface ButtonOptions {
  readonly label: string;
  /** Its leading icon's whole class, such as `ic-phosphor-plus`. While its form is on its way, it turns into a spinner. */
  readonly icon?: string | undefined;
  readonly kind?: ButtonKind | undefined;
  readonly size?: "sm" | undefined;
  /** A link that looks like a button. */
  readonly href?: string | undefined;
  readonly type?: "submit" | "button" | undefined;
  readonly name?: string | undefined;
  readonly value?: string | undefined;
  /** The id of the form it submits, when it sits outside it. */
  readonly form?: string | undefined;
  /** Shows only the icon; the label becomes its accessible name. */
  readonly isIconOnly?: boolean | undefined;
}

/**
 * A button, or a link that looks like one, with an optional leading icon. A form's button shows a spinner in place of
 * its icon while the form is on its way (browser/enhance.ts marks it `aria-busy`), so its width does not change.
 *
 * @param options - The button.
 * @returns The markup.
 *
 * @example
 * ```ts
 * button({ label: t("users.invite"), icon: "ic-phosphor-user-plus", kind: "primary", href: "/admin/users/invite" });
 * button({ label: t("common.save"), kind: "primary", type: "submit" });
 * ```
 */
export function button(options: ButtonOptions): Html {
  const classes = `${BUTTON_CLASSES[options.kind ?? "secondary"]}${options.size === "sm" ? " sm" : ""}${
    options.isIconOnly === true ? " icon" : ""
  }`;
  const inner = html`
    ${
      options.icon !== undefined &&
      html`
        <i class="btn-icon ${options.icon}" aria-hidden="true"></i>
      `
    }
    ${
      options.isIconOnly === true
        ? ""
        : html`
            <span>${options.label}</span>
          `
    }
  `;
  const label =
    options.isIconOnly === true &&
    html`
      aria-label="${options.label}"
    `;
  if (options.href !== undefined) {
    return html`
      <a class="${classes}" href="${options.href}" ${label}>${inner}</a>
    `;
  }
  return html`
    <button
      class="${classes}"
      type="${options.type ?? "button"}"
      ${
        options.name !== undefined &&
        html`
          name="${options.name}"
        `
      }
      ${
        options.value !== undefined &&
        html`
          value="${options.value}"
        `
      }
      ${
        options.form !== undefined &&
        html`
          form="${options.form}"
        `
      }
      ${label}
    >
      ${inner}
    </button>
  `;
}

/** A dialog's parts. */
export interface DialogOptions {
  /** Unique on the page; what {@link dialogTrigger} opens. */
  readonly id: string;
  readonly title: string;
  readonly description?: string | Html | undefined;
  /** Fields or anything else between the description and the buttons. */
  readonly body?: Html | undefined;
  /** The buttons at the bottom, the main one last. A Cancel button is added before them. */
  readonly actions: Html;
  /** Makes the dialog a form that posts here, with the CSRF field, so its actions submit it. */
  readonly action?: string | undefined;
  /**
   * `destructive` for a dialog that confirms something that cannot be undone, such as deleting a user: it leads with
   * a red warning icon, and opens with focus on Cancel, so a stray Enter does not confirm it.
   */
  readonly intent?: "destructive" | undefined;
}

/**
 * A modal dialog, opened by {@link dialogTrigger}. It needs the script to open, so whatever it does must also be
 * reachable without it: the trigger is a link to a page that does the same.
 *
 * @param context - The request, for the CSRF field and the Cancel and Close labels.
 * @param options - The dialog.
 * @returns The markup, a closed `<dialog>`.
 *
 * @example
 * ```ts
 * dialog(context, {
 *   id: "delete-user",
 *   intent: "destructive",
 *   title: t("users.deleteTitle"),
 *   description: t("users.deleteText"),
 *   action: `/admin/users/${user.id}/delete`,
 *   actions: button({ label: t("users.delete"), kind: "destructive", type: "submit" }),
 * });
 * ```
 */
export function dialog(context: Context, options: DialogOptions): Html {
  const { t } = context;
  const titleId = `${options.id}-title`;
  const isDestructive = options.intent === "destructive";
  const content = html`
    ${
      isDestructive &&
      html`
        <span class="dialog-icon tile tile-red" aria-hidden="true">
          <i class="ic-phosphor-warning"></i>
        </span>
      `
    }
    <div class="dialog-head">
      <h2 class="dialog-title" id="${titleId}">${options.title}</h2>
      <button
        class="btn secondary ghost icon sm dialog-x"
        type="button"
        data-dialog-close
        aria-label="${t("common.close")}"
      >
        <i class="ic-phosphor-x" aria-hidden="true"></i>
      </button>
    </div>
    ${
      options.description !== undefined &&
      html`
        <p class="dialog-text">${options.description}</p>
      `
    }
    ${options.body}
    <div class="dialog-actions">
      <button
        class="btn secondary"
        type="button"
        data-dialog-close
        data-dialog-cancel
        ${
          isDestructive &&
          html`
            autofocus
          `
        }
      >
        ${t("common.cancel")}
      </button>
      ${options.actions}
    </div>
  `;
  return html`
    <dialog class="dialog" id="${options.id}" aria-labelledby="${titleId}" closedby="any">
      ${
        options.action === undefined
          ? html`
              <div class="dialog-panel">${content}</div>
            `
          : html`
              <form class="dialog-panel" method="post" action="${options.action}">
                ${hiddenCsrf(context)} ${content}
              </form>
            `
      }
    </dialog>
  `;
}

/**
 * What opens a {@link dialog}: a link to a page that does the same, which the script turns into opening the dialog in
 * place.
 *
 * @param options - The dialog's id, the page without the script, and the trigger's look.
 * @returns The markup.
 *
 * @example
 * ```ts
 * dialogTrigger({ dialog: "delete-user", href: `/admin/users/${id}/delete`, label: t("users.delete"),
 *   icon: "ic-phosphor-trash", kind: "destructive-quiet" });
 * ```
 */
export function dialogTrigger(options: {
  readonly dialog: string;
  readonly href: string;
  readonly label: string;
  readonly icon?: string | undefined;
  readonly kind?: ButtonKind | undefined;
  readonly size?: "sm" | undefined;
}): Html {
  const classes = `${BUTTON_CLASSES[options.kind ?? "secondary"]}${options.size === "sm" ? " sm" : ""}`;
  return html`
    <a class="${classes}" href="${options.href}" data-dialog="${options.dialog}" aria-haspopup="dialog">
      ${
        options.icon !== undefined &&
        html`
          <i class="btn-icon ${options.icon}" aria-hidden="true"></i>
        `
      }
      <span>${options.label}</span>
    </a>
  `;
}

/** One entry of a {@link menu}. */
export type MenuItem =
  | {
      readonly kind: "link";
      readonly href: string;
      readonly label: string;
      readonly icon?: string | undefined;
      readonly isDestructive?: boolean | undefined;
    }
  | {
      /** A button that posts to `action`, with the CSRF field and any hidden fields. */
      readonly kind: "post";
      readonly action: string;
      readonly label: string;
      readonly icon?: string | undefined;
      readonly isDestructive?: boolean | undefined;
      readonly fields?: Readonly<Record<string, string>> | undefined;
    }
  | {
      /** Opens a {@link dialog}; `href` is the page that does the same without the script. */
      readonly kind: "dialog";
      readonly dialog: string;
      readonly href: string;
      readonly label: string;
      readonly icon?: string | undefined;
      readonly isDestructive?: boolean | undefined;
    }
  | { readonly kind: "separator" }
  | { readonly kind: "header"; readonly body: Html };

function menuItem(context: Context, item: MenuItem): Html {
  if (item.kind === "separator") {
    return html`
      <hr class="menu-separator" />
    `;
  }
  if (item.kind === "header") {
    return html`
      <div class="menu-header">${item.body}</div>
    `;
  }
  const classes = item.isDestructive === true ? "menu-item menu-item-destructive" : "menu-item";
  const inner = html`
    ${
      item.icon !== undefined &&
      html`
        <i class="${item.icon}" aria-hidden="true"></i>
      `
    }
    <span>${item.label}</span>
  `;
  if (item.kind === "link") {
    return html`
      <a class="${classes}" href="${item.href}">${inner}</a>
    `;
  }
  if (item.kind === "dialog") {
    return html`
      <a class="${classes}" href="${item.href}" data-dialog="${item.dialog}" aria-haspopup="dialog">${inner}</a>
    `;
  }
  return html`
    <form class="menu-form" method="post" action="${item.action}">
      ${hiddenCsrf(context)}
      ${Object.entries(item.fields ?? {}).map(
        ([name, value]) => html`
          <input type="hidden" name="${name}" value="${value}" />
        `,
      )}
      <button class="${classes}" type="submit">${inner}</button>
    </form>
  `;
}

/** A menu's parts. */
export interface MenuOptions {
  /** Unique on the page. */
  readonly id: string;
  /** The trigger's accessible name, such as "More actions". */
  readonly label: string;
  /** What the trigger shows; by default a `…` icon. */
  readonly trigger?: Html | undefined;
  /** The trigger's classes; by default a quiet icon button. */
  readonly triggerClass?: string | undefined;
  /** Which edge of the trigger the menu lines up with. */
  readonly align?: "start" | "end" | undefined;
  readonly items: readonly MenuItem[];
}

/**
 * A button that opens a short list of actions over the page, such as a record's `…` menu. It is a popover, so it opens
 * and closes without the script, and Escape or a click outside closes it; the script adds arrow keys and positions it
 * under its trigger where the browser cannot.
 *
 * @param context - The request, for the CSRF field of a posting item.
 * @param options - The trigger and the items.
 * @returns The trigger and the menu.
 *
 * @example
 * ```ts
 * menu(context, {
 *   id: "user-actions",
 *   label: t("common.moreActions"),
 *   items: [
 *     { kind: "link", href: `/admin/users/${id}/edit`, label: t("users.edit"), icon: "ic-phosphor-pencil-simple" },
 *     { kind: "separator" },
 *     { kind: "dialog", dialog: "delete-user", href: `/admin/users/${id}/delete`, label: t("users.delete"),
 *       icon: "ic-phosphor-trash", isDestructive: true },
 *   ],
 * });
 * ```
 */
export function menu(context: Context, options: MenuOptions): Html {
  return html`
    <button
      class="${options.triggerClass ?? "btn secondary ghost icon menu-trigger"}"
      type="button"
      popovertarget="${options.id}"
      ${
        options.trigger === undefined &&
        html`
          aria-label="${options.label}"
        `
      }
    >
      ${
        options.trigger ??
        html`
          <i class="ic-phosphor-dots-three" aria-hidden="true"></i>
        `
      }
    </button>
    <div class="menu ${options.align === "start" ? "menu-start" : "menu-end"}" id="${options.id}" popover data-menu>
      ${options.items.map((item) => menuItem(context, item))}
    </div>
  `;
}

/** One tab of {@link tabs}. */
export interface Tab {
  readonly href: string;
  readonly label: string;
  readonly count?: number | undefined;
  readonly icon?: string | undefined;
  readonly isCurrent: boolean;
}

/**
 * Views of one page as links, such as a listing's "Users" and "Invitations". The current one is marked
 * `aria-current="page"` and underlined by an indicator that slides to the next tab when the page changes.
 *
 * @param options - The tabs and their accessible name.
 * @returns The markup.
 *
 * @example
 * ```ts
 * tabs({ label: t("users.views"), items: [
 *   { href: "/admin/users", label: t("users.title"), count: 42, isCurrent: true },
 *   { href: "/admin/users?view=invitations", label: t("invite.title"), count: 3, isCurrent: false },
 * ] });
 * ```
 */
export function tabs(options: { readonly label: string; readonly items: readonly Tab[] }): Html {
  return html`
    <nav class="tabs" aria-label="${options.label}">
      ${options.items.map(
        (item) => html`
          <a
            class="tab"
            href="${item.href}"
            ${
              item.isCurrent &&
              html`
                aria-current="page"
              `
            }
          >
            ${
              item.icon !== undefined &&
              html`
                <i class="${item.icon}" aria-hidden="true"></i>
              `
            }
            <span>${item.label}</span>
            ${
              item.count !== undefined &&
              html`
                <span class="tab-count">${item.count}</span>
              `
            }
            ${
              item.isCurrent &&
              html`
                <span class="tab-indicator" aria-hidden="true"></span>
              `
            }
          </a>
        `,
      )}
    </nav>
  `;
}

/** One row of a {@link choiceList}. */
export interface ChoiceCard {
  readonly value: string;
  readonly label: string;
  readonly description?: string | undefined;
  readonly icon?: string | undefined;
  readonly isChosen?: boolean | undefined;
  readonly isDisabled?: boolean | undefined;
  /** Why it cannot be changed, shown with a lock; implies disabled. */
  readonly lockedReason?: string | undefined;
}

/** Rows of a {@link choiceList} under a heading, such as the permissions on one kind of record. */
export interface ChoiceGroup {
  readonly heading: string;
  readonly choices: readonly ChoiceCard[];
}

function choiceRow(type: "checkbox" | "radio", name: string, inputId: string, choice: ChoiceCard): Html {
  const isDisabled = choice.isDisabled === true || choice.lockedReason !== undefined;
  const described = [
    choice.description !== undefined && `${inputId}-text`,
    choice.lockedReason !== undefined && `${inputId}-lock`,
  ]
    .filter(Boolean)
    .join(" ");
  return html`
    <label class="choice-card" for="${inputId}">
      ${
        choice.icon !== undefined &&
        html`
          <span class="choice-card-icon" aria-hidden="true">
            <i class="${choice.icon}"></i>
          </span>
        `
      }
      <span class="choice-card-text">
        <span class="choice-card-name" id="${inputId}-label">${choice.label}</span>
        ${
          choice.description !== undefined &&
          html`
            <span class="choice-card-description" id="${inputId}-text">${choice.description}</span>
          `
        }
        ${
          choice.lockedReason !== undefined &&
          html`
            <span class="choice-card-lock" id="${inputId}-lock">
              <i class="ic-phosphor-lock-simple" aria-hidden="true"></i>
              ${choice.lockedReason}
            </span>
          `
        }
      </span>
      <input
        class="${type === "radio" ? "radio" : "checkbox"}"
        id="${inputId}"
        type="${type}"
        name="${name}"
        aria-labelledby="${inputId}-label"
        value="${choice.value}"
        ${
          choice.isChosen === true &&
          html`
            checked
          `
        }
        ${
          isDisabled &&
          html`
            disabled
          `
        }
        ${
          described !== "" &&
          html`
            aria-describedby="${described}"
          `
        }
      />
    </label>
  `;
}

/**
 * Checkboxes or radio buttons as the rows of one inset panel, divided by hairlines, each with its name above a line
 * that describes it. The whole row is the control's label; a checked row takes a tint of the accent, and a locked one
 * is dimmed, with a lock and the reason. The control stays at the default size at the end of the row. With
 * `groups`, the rows sit in one panel per group, each under its heading.
 *
 * @param options - The group's legend, its name, the kind of input, and the rows, flat or grouped.
 * @returns The markup, a fieldset.
 *
 * @example
 * ```ts
 * choiceList({ name: "permissions", legend: t("roles.permissions"), type: "checkbox", groups: [
 *   { heading: t("permission.groupUsers"), choices: [
 *     { value: "users:read", label: t("permission.usersRead"), description: t("permission.usersReadHint"), isChosen: true },
 *   ] },
 *   { heading: t("permission.groupSettings"), choices: [
 *     { value: "settings:write", label: t("permission.settings"), lockedReason: t("roles.ownerOnly") },
 *   ] },
 * ] });
 * ```
 */
export function choiceList(options: {
  readonly name: string;
  readonly legend: string;
  readonly type: "checkbox" | "radio";
  /** The rows, in one panel. */
  readonly choices?: readonly ChoiceCard[] | undefined;
  /** The rows in panels under headings, in place of `choices`. */
  readonly groups?: readonly ChoiceGroup[] | undefined;
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
}): Html {
  const id = `field-${options.name}`;
  const described = [options.hint !== undefined && `${id}-hint`, options.error !== undefined && `${id}-error`]
    .filter(Boolean)
    .join(" ");
  // Ids run on across the groups, so each input's stays unique.
  let index = 0;
  const rows = (choices: readonly ChoiceCard[]): Html => html`
    <div class="choice-cards">
      ${choices.map((choice) => choiceRow(options.type, options.name, `${id}-${index++}`, choice))}
    </div>
  `;
  return html`
    <fieldset
      class="choice-list"
      ${
        described !== "" &&
        html`
          aria-describedby="${described}"
        `
      }
    >
      <legend class="label">${options.legend}</legend>
      ${
        options.hint !== undefined &&
        html`
          <p class="hint" id="${id}-hint">${options.hint}</p>
        `
      }
      ${
        options.groups === undefined
          ? rows(options.choices ?? [])
          : options.groups.map((group, groupIndex) => {
              const headingId = `${id}-group-${groupIndex}`;
              return html`
                <div class="choice-group" role="group" aria-labelledby="${headingId}">
                  <p class="choice-group-heading" id="${headingId}">${group.heading}</p>
                  ${rows(group.choices)}
                </div>
              `;
            })
      }
      ${
        options.error !== undefined &&
        html`
          <p class="hint field-error" id="${id}-error">
            <i class="ic-phosphor-warning-circle" aria-hidden="true"></i>
            ${options.error}
          </p>
        `
      }
    </fieldset>
  `;
}

/** The tint of a {@link settingsRow}'s icon tile. */
export type Tone = "neutral" | "accent" | "blue" | "green" | "amber" | "red" | "violet";

const TILE_CLASSES: Readonly<Record<Tone, string>> = {
  neutral: "tile tile-neutral",
  accent: "tile tile-accent",
  blue: "tile tile-blue",
  green: "tile tile-green",
  amber: "tile tile-amber",
  red: "tile tile-red",
  violet: "tile tile-violet",
};

/**
 * An icon on a small tinted square, as settings rows and detail headers lead with.
 *
 * @param name - The icon's whole class.
 * @param tone - The tint.
 * @param size - `lg` for a detail page's header.
 * @returns The markup, hidden from screen readers.
 */
export function tile(name: string, tone: Tone = "neutral", size?: "lg"): Html {
  return html`
    <span class="${TILE_CLASSES[tone]}${size === "lg" ? " tile-lg" : ""}" aria-hidden="true">
      <i class="${name}"></i>
    </span>
  `;
}

/**
 * A row of a settings list: an icon tile, what the row is and its state, and a value or buttons at the end. With
 * `href` the whole row is a link, ending in a chevron. Rows go in {@link settingsGroup}.
 *
 * @param options - The row.
 * @returns The markup.
 *
 * @example
 * ```ts
 * settingsGroup([
 *   settingsRow({ icon: "ic-phosphor-key", tone: "blue", title: t("account.password"),
 *     description: t("account.passwordChanged", { when }), href: "/password" }),
 * ]);
 * ```
 */
export function settingsRow(options: {
  readonly icon: string;
  readonly tone?: Tone | undefined;
  readonly title: string | Html;
  readonly description?: string | Html | undefined;
  readonly end?: Html | undefined;
  readonly href?: string | undefined;
  /** With `href`, the {@link dialog} the row opens with the script; `href` is the page that does the same without it. */
  readonly dialog?: string | undefined;
}): Html {
  const inner = html`
    ${tile(options.icon, options.tone)}
    <span class="settings-row-text">
      <span class="settings-row-title">${options.title}</span>
      ${
        options.description !== undefined &&
        html`
          <span class="settings-row-description">${options.description}</span>
        `
      }
    </span>
    ${
      options.end !== undefined &&
      html`
        <span class="settings-row-end">${options.end}</span>
      `
    }
  `;
  return options.href === undefined
    ? html`
        <div class="settings-row">${inner}</div>
      `
    : html`
        <a
          class="settings-row settings-row-link"
          href="${options.href}"
          ${
            options.dialog !== undefined &&
            html`
              data-dialog="${options.dialog}" aria-haspopup="dialog"
            `
          }
        >
          ${inner}
          <i class="settings-row-chevron ic-phosphor-caret-right" aria-hidden="true"></i>
        </a>
      `;
}

/**
 * The panel {@link settingsRow}s sit in, divided by hairlines.
 *
 * @param rows - The rows.
 * @returns The markup.
 */
export function settingsGroup(rows: readonly Html[]): Html {
  return html`
    <div class="settings-group">${rows}</div>
  `;
}

/** One line of a {@link propertyList}. */
export interface Property {
  readonly label: string;
  readonly value: string | Html;
  readonly icon?: string | undefined;
  /** Sets the value in the monospace face, for an identifier. */
  readonly isMono?: boolean | undefined;
}

/**
 * Facts about a record, label beside value, as a detail page's side rail shows them.
 *
 * @param items - The facts, in order.
 * @returns The markup, a description list.
 *
 * @example
 * ```ts
 * propertyList([
 *   { label: t("users.status"), value: statusBadge({ tone: "active", label: t("users.active") }) },
 *   { label: t("users.created"), value: time(context, user.createdAt), icon: "ic-phosphor-calendar-blank" },
 *   { label: "ID", value: user.id, isMono: true },
 * ]);
 * ```
 */
export function propertyList(items: readonly Property[]): Html {
  return html`
    <dl class="props">
      ${items.map(
        (item) => html`
          <div class="prop">
            <dt>
              ${
                item.icon !== undefined &&
                html`
                  <i class="${item.icon}" aria-hidden="true"></i>
                `
              }${item.label}
            </dt>
            <dd
              ${
                item.isMono === true &&
                html`
                  class="mono"
                `
              }
            >
              ${item.value}
            </dd>
          </div>
        `,
      )}
    </dl>
  `;
}

/**
 * What a list shows when it has nothing in it: a drawing, a line that says so, a sentence on what would fill it, and
 * the action that would.
 *
 * @param options - The state; `illustration` comes from src/pages/illustrations.ts.
 * @returns The markup.
 *
 * @example
 * ```ts
 * emptyState({ illustration: emptyUsers(), title: t("users.none"), text: t("users.noneText"),
 *   action: button({ label: t("users.invite"), icon: "ic-phosphor-user-plus", kind: "primary", href: "/admin/users/invite" }) });
 * ```
 */
export function emptyState(options: {
  readonly illustration?: Html | undefined;
  /** An icon's whole class, shown in a small circle when there is no drawing, for a list inside a page. */
  readonly icon?: string | undefined;
  readonly title: string;
  readonly text?: string | Html | undefined;
  readonly action?: Html | undefined;
  /** Less room around it, for a list inside a section. */
  readonly isCompact?: boolean | undefined;
}): Html {
  return html`
    <div class="empty-state${options.isCompact === true ? " empty-state-compact" : ""}">
      ${options.illustration}
      ${
        options.illustration === undefined &&
        options.icon !== undefined &&
        html`
          <span class="empty-state-icon" aria-hidden="true"><i class="${options.icon}"></i></span>
        `
      }
      <p class="empty-state-title">${options.title}</p>
      ${
        options.text !== undefined &&
        html`
          <p class="empty-state-text">${options.text}</p>
        `
      }
      ${
        options.action !== undefined &&
        html`
          <div class="empty-state-action">${options.action}</div>
        `
      }
    </div>
  `;
}

/** What a {@link statusBadge} says about its record. */
export type StatusTone = "active" | "pending" | "inactive" | "danger" | "info";

const STATUS_CLASSES: Readonly<Record<StatusTone, string>> = {
  active: "status-badge status-badge-active",
  pending: "status-badge status-badge-pending",
  inactive: "status-badge status-badge-inactive",
  danger: "status-badge status-badge-danger",
  info: "status-badge status-badge-info",
};

/**
 * A record's state as a small pill with a colored dot, such as "Active", "Invited" or "Disabled". The color repeats
 * the word, never replaces it.
 *
 * @param options - The tone and the word.
 * @returns The markup.
 *
 * @example
 * ```ts
 * statusBadge({ tone: user.isDisabled ? "inactive" : "active", label: t(user.isDisabled ? "users.disabled" : "users.active") });
 * ```
 */
export function statusBadge(options: { readonly tone: StatusTone; readonly label: string }): Html {
  return html`
    <span class="${STATUS_CLASSES[options.tone]}">
      <span class="status-badge-dot" aria-hidden="true"></span>
      ${options.label}
    </span>
  `;
}

/**
 * A button that copies text, shown only where the browser can copy; its icon turns into a check for two seconds
 * after.
 *
 * @param context - The request, for its labels.
 * @param text - What it copies.
 * @param options - `isIconOnly` for a square button with the label as its name, as {@link copyField} uses.
 * @returns The markup, hidden until browser/enhance.ts shows it.
 */
export function copyButton(context: Context, text: string, options?: { readonly isIconOnly?: boolean }): Html {
  const isIconOnly = options?.isIconOnly === true;
  return html`
    <button
      class="btn secondary sm copy${isIconOnly ? " icon" : ""}"
      type="button"
      data-copy="${text}"
      data-copied-label="${context.t("common.copied")}"
      ${
        isIconOnly &&
        html`
          aria-label="${context.t("common.copy")}"
        `
      }
      hidden
    >
      <span class="copy-icons" aria-hidden="true">
        <i class="ic-phosphor-copy"></i>
        <i class="ic-phosphor-check"></i>
      </span>
      ${
        isIconOnly
          ? html`
              <span class="copy-label" aria-hidden="true">${context.t("common.copy")}</span>
            `
          : html`
              <span>${context.t("common.copy")}</span>
            `
      }
    </button>
  `;
}

/**
 * A value to copy, such as a client ID or a one-time secret: a read-only field in the monospace face, which selects
 * itself whole when clicked, with a copy button at its end.
 *
 * @param context - The request, for the button's labels.
 * @param options - The field's id, label and value, and an optional hint.
 * @returns The markup.
 *
 * @example
 * ```ts
 * copyField(context, { id: "client-id", label: t("apps.clientId"), value: app.clientId });
 * ```
 */
export function copyField(
  context: Context,
  options: { readonly id: string; readonly label: string; readonly value: string; readonly hint?: string | undefined },
): Html {
  return html`
    <div class="field">
      <label class="label" for="${options.id}">${options.label}</label>
      <div class="copy-input">
        <input
          class="ipt mono"
          id="${options.id}"
          type="text"
          value="${options.value}"
          readonly
          spellcheck="false"
          data-select-all
          ${
            options.hint !== undefined &&
            html`
              aria-describedby="${options.id}-hint"
            `
          }
        />
        ${copyButton(context, options.value, { isIconOnly: true })}
      </div>
      ${
        options.hint !== undefined &&
        html`
          <p class="hint" id="${options.id}-hint">${options.hint}</p>
        `
      }
    </div>
  `;
}

/**
 * A detail page's body: the record's sections in the main column, its facts in a rail at the side, which moves above
 * the sections on a narrow screen.
 *
 * @param options - The main column and the rail.
 * @returns The markup.
 *
 * @example
 * ```ts
 * detailLayout({ main: html`${section(...)}${section(...)}`, rail: propertyList([...]) });
 * ```
 */
export function detailLayout(options: { readonly main: Html; readonly rail: Html }): Html {
  return html`
    <div class="detail">
      <aside class="detail-rail">${options.rail}</aside>
      <div class="detail-main">${options.main}</div>
    </div>
  `;
}

/**
 * A titled section of a page, its heading at 15 px with an optional icon and an action at the end.
 *
 * @param options - The heading's id, which labels the section, its text, icon and action, and the body.
 * @returns The markup.
 *
 * @example
 * ```ts
 * section({ id: "sessions", title: t("account.sessions"), icon: "ic-phosphor-devices", body: rows,
 *   action: button({ label: t("account.endOthers"), kind: "ghost", size: "sm" }) });
 * ```
 */
export function section(options: {
  readonly id: string;
  readonly title: string;
  readonly icon?: string | undefined;
  readonly description?: string | Html | undefined;
  readonly action?: Html | undefined;
  readonly body: Html;
}): Html {
  return html`
    <section class="page-group" aria-labelledby="${options.id}">
      <div class="group-heading">
        <div class="group-heading-text">
          <h2 class="section-title" id="${options.id}">
            ${
              options.icon !== undefined &&
              html`
                <i class="${options.icon}" aria-hidden="true"></i>
              `
            }${options.title}
          </h2>
          ${
            options.description !== undefined &&
            html`
              <p class="hint">${options.description}</p>
            `
          }
        </div>
        ${
          options.action !== undefined &&
          html`
            <div class="row-end">${options.action}</div>
          `
        }
      </div>
      ${options.body}
    </section>
  `;
}
