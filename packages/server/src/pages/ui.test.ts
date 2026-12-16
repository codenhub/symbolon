import { describe, expect, it } from "vitest";

import { createTranslator } from "../i18n";
import type { Context } from "../web/context";
import { html, type Html } from "../web/html";
import { formAlert } from "./forms";
import * as illustrations from "./illustrations";
import {
  alert,
  button,
  choiceList,
  copyField,
  dialog,
  dialogTrigger,
  emptyRow,
  emptyState,
  menu,
  recordDetails,
  section,
  settingsGroup,
  settingsRow,
  statusBadge,
  tabs,
  toast,
} from "./ui";

// oxfmt formats `html` templates as markup, adding whitespace between tags, so the markup is compared without it.
function compact(markup: Html): string {
  return markup.value.replaceAll(/>\s+/g, ">").replaceAll(/\s+</g, "<").replaceAll(/\s+/g, " ").trim();
}

// The helpers read the language and, for a form, the CSRF token.
async function english(): Promise<Context> {
  return { ...(await createTranslator(["en"])), csrfToken: "token-for-tests" } as unknown as Context;
}

describe("alert", () => {
  it("shouldLeadWithItsIntentsIcon", () => {
    const markup = compact(alert({ intent: "warning", title: "Heads up", text: "Shown once." }));

    expect(markup).toContain('<div class="alert warning"');
    expect(markup).toContain('<i class="alert-icon ic-phosphor-warning" aria-hidden="true"></i>');
    expect(markup).toContain('<p class="alert-title">Heads up</p><p class="alert-text">Shown once.</p>');
  });

  it("shouldGiveAFormsErrorAnIconAndAnnounceIt", () => {
    const markup = compact(formAlert("Check the fields below."));

    expect(markup).toMatch(/^<div class="flash" role="alert"><div class="alert destructive"\s*>/);
    expect(markup).toContain("ic-phosphor-warning-circle");
  });
});

describe("toast", () => {
  it("shouldBeABannerWithAHiddenCloseButtonUntilTheScriptFloatsIt", async () => {
    const markup = compact(toast(await english(), { intent: "success", text: "Saved." }));

    expect(markup).toMatch(/^<div class="flash" role="status" data-toast><div class="alert success toast">/);
    expect(markup).toContain('<p class="alert-text">Saved.</p>');
    expect(markup).toMatch(/data-toast-close aria-label="Dismiss" hidden\s*>/);
  });
});

describe("dialog", () => {
  it("shouldOpenFromALinkToThePageThatDoesTheSameWithoutTheScript", () => {
    const markup = compact(dialogTrigger({ dialog: "delete-user", href: "/admin/users/u1/delete", label: "Delete" }));

    expect(markup).toContain('<a class="btn secondary" href="/admin/users/u1/delete" data-dialog="delete-user"');
  });

  it("shouldPostWithTheCsrfFieldWhenItIsAForm", async () => {
    const markup = compact(
      dialog(await english(), {
        id: "delete-user",
        title: "Delete this user?",
        action: "/admin/users/u1/delete",
        actions: button({ label: "Delete", kind: "destructive", type: "submit" }),
      }),
    );

    expect(markup).toContain(
      '<dialog class="dialog" id="delete-user" aria-labelledby="delete-user-title" closedby="any">',
    );
    expect(markup).toContain('<form class="dialog-panel" method="post" action="/admin/users/u1/delete">');
    expect(markup).toContain('value="token-for-tests"');
    expect(markup).toMatch(
      /<button class="btn secondary" type="button" data-dialog-close data-dialog-cancel\s*>Cancel</,
    );
    expect(markup).not.toContain("dialog-icon");
  });

  it("shouldLeadWithAWarningAndFocusCancelWhenDestructive", async () => {
    const markup = compact(
      dialog(await english(), {
        id: "delete-user",
        intent: "destructive",
        title: "Delete this user?",
        actions: button({ label: "Delete", kind: "destructive", type: "submit" }),
      }),
    );

    expect(markup).toContain('<span class="dialog-icon tile tile-red" aria-hidden="true">');
    expect(markup).toContain("ic-phosphor-warning");
    expect(markup).toMatch(
      /<button class="btn secondary" type="button" data-dialog-close data-dialog-cancel\s+autofocus\s*>/,
    );
  });
});

describe("menu", () => {
  it("shouldOpenAsAPopoverAndPostItsActionsWithTheCsrfField", async () => {
    const markup = compact(
      menu(await english(), {
        id: "actions",
        label: "More actions",
        items: [
          { kind: "link", href: "/edit", label: "Edit" },
          { kind: "separator" },
          { kind: "post", action: "/disable", label: "Disable", isDestructive: true },
        ],
      }),
    );

    expect(markup).toMatch(/popovertarget="actions"\s+aria-label="More actions"/);
    expect(markup).toContain('id="actions" popover data-menu>');
    expect(markup).toContain('<form class="menu-form" method="post" action="/disable">');
    expect(markup).toContain('value="token-for-tests"');
    expect(markup).toContain('<button class="menu-item menu-item-destructive" type="submit">');
  });

  it("shouldMarkOnlyTheCurrentAccountAndShowADetailOnlyWhenGiven", async () => {
    const markup = compact(
      menu(await english(), {
        id: "accounts",
        label: "Account menu",
        items: [
          {
            kind: "account",
            href: "/",
            avatar: html``,
            label: "Member",
            detail: "member@example.com",
            isCurrent: true,
          },
          { kind: "account", href: "/u/1/", avatar: html``, label: "other@example.com", isCurrent: false },
        ],
      }),
    );
    const [current, other] = markup.split('class="menu-item menu-account"').slice(1);

    expect(current).toContain('aria-current="page"');
    expect(current).toContain('<span class="menu-account-detail">member@example.com</span>');
    expect(current).toContain("ic-phosphor-check");
    expect(other).not.toContain("aria-current");
    expect(other).not.toContain("menu-account-detail");
    expect(other).not.toContain("ic-phosphor-check");
  });
});

describe("tabs", () => {
  it("shouldMarkOnlyTheCurrentTabWithTheIndicator", () => {
    const markup = compact(
      tabs({
        label: "Views",
        items: [
          { href: "/a", label: "A", count: 3, isCurrent: true },
          { href: "/b", label: "B", isCurrent: false },
        ],
      }),
    );

    expect(markup).toMatch(/<a class="tab" href="\/a"\s*aria-current="page"\s*>/);
    expect(markup).toMatch(/<a class="tab" href="\/b"\s*>/);
    expect(markup.match(/tab-indicator/g)).toHaveLength(1);
  });
});

describe("choiceList", () => {
  it("shouldDisableALockedChoiceAndSayWhy", () => {
    const markup = compact(
      choiceList({
        name: "permissions",
        legend: "Permissions",
        type: "checkbox",
        choices: [
          { value: "users:read", label: "Read users", description: "See every user.", isChosen: true },
          { value: "settings:write", label: "Settings", lockedReason: "Only the owner can grant this." },
        ],
      }),
    );

    expect(markup).toMatch(/value="users:read"\s+checked\s+aria-describedby="field-permissions-0-text"/);
    expect(markup).toMatch(
      /<label class="choice-card" for="field-permissions-0"><span class="choice-card-text"><span class="choice-card-name" id="field-permissions-0-label">Read users<\/span>.*?<\/span><input\s+class="checkbox"[^>]+aria-labelledby="field-permissions-0-label"/,
    );
    expect(markup).toMatch(/value="settings:write"\s+disabled/);
    expect(markup).toContain("ic-phosphor-lock-simple");
    expect(markup).toContain("Only the owner can grant this.");
    expect(markup).toMatch(/value="settings:write"\s+disabled\s+aria-describedby="field-permissions-1-lock"/);
  });
});

describe("copyField", () => {
  it("shouldShowTheValueReadOnlyWithAHiddenCopyButton", async () => {
    const markup = compact(copyField(await english(), { id: "client-id", label: "Client ID", value: "app<1>" }));

    expect(markup).toContain('<label class="label" for="client-id">Client ID</label>');
    expect(markup).toMatch(/id="client-id" type="text" value="app&lt;1&gt;" readonly/);
    expect(markup).toContain('data-copy="app&lt;1&gt;" data-copied-label="Copied"');
    expect(markup).toMatch(/data-copy-failed-label="Couldn&#39;t copy"\s+aria-label="Copy"\s+hidden/);
  });
});

describe("statusBadge", () => {
  it("shouldSayTheStatusInWordsBesideItsDot", () => {
    expect(compact(statusBadge({ tone: "pending", label: "Invited" }))).toBe(
      '<span class="status-badge status-badge-pending"><span class="status-badge-dot" aria-hidden="true"></span>Invited</span>',
    );
  });
});

describe("page sections", () => {
  it("shouldKeepTheHeadingAndFooterOutsideAnEmptyGroup", () => {
    const markup = compact(section({ id: "sessions", title: "Sessions", body: emptyRow("None"), footer: "Help" }));

    expect(markup).toContain('<h2 class="section-title" id="sessions">Sessions</h2>');
    expect(markup).toContain('<p class="row-group empty-row">None</p><p class="hint">Help</p>');
    expect(markup).not.toContain("<svg");
  });

  it("shouldShowAChevronOnlyForRowsThatNavigate", () => {
    const markup = compact(
      settingsGroup([
        settingsRow({ icon: "ic-phosphor-user", title: "Name" }),
        settingsRow({ icon: "ic-phosphor-key", title: "Password", href: "/account/password" }),
      ]),
    );

    expect(markup.match(/settings-row-chevron/g)).toHaveLength(1);
    expect(markup).toMatch(/<a [^>]+href="\/account\/password"[^>]*>.*settings-row-chevron.*<\/a>/);
  });

  it("shouldGroupTheFactsUnderADetailsHeading", async () => {
    const markup = compact(recordDetails(await english(), [{ label: "Created", value: "Today" }]));

    expect(markup).toContain('id="record-details">Details</h2>');
    expect(markup).toMatch(/<dl class="row-group props"><div class="prop"><dt>Created<\/dt><dd\s*>Today<\/dd>/);
  });
});

describe("illustrations", () => {
  it("shouldBeDecorationWithoutAStyleAttribute", () => {
    const drawings = Object.values(illustrations).map((draw) => draw().value);

    expect(drawings).toHaveLength(17);
    for (const markup of drawings) {
      expect(markup).toContain('aria-hidden="true"');
      expect(markup).toContain('viewBox="0 0 160 120"');
      expect(markup).toContain('focusable="false"');
      expect(markup).not.toMatch(/\sstyle=/);
      expect(markup).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });

  it("shouldFitInAnEmptyState", () => {
    const markup = compact(emptyState({ illustration: illustrations.emptyUsers(), title: "No users yet" }));

    expect(markup).toMatch(/^<div class="empty-state"><svg class="ill ill-users"/);
    expect(markup).toContain('<p class="empty-state-title">No users yet</p>');
  });
});
