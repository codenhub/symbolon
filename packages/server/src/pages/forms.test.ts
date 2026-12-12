import { describe, expect, it } from "vitest";

import { time } from "../admin/layout";
import { createTranslator } from "../i18n";
import type { Context } from "../web/context";
import { html, type Html } from "../web/html";
import { copyButton, field, searchField } from "./forms";

// oxfmt formats `html` templates as markup, adding whitespace between tags, so the markup is compared without it.
function compact(markup: Html): string {
  return markup.value.replaceAll(/>\s+/g, ">").replaceAll(/\s+</g, "<").replaceAll(/\s+/g, " ").trim();
}

// The helpers read only the language from the request.
async function english(): Promise<Context> {
  return { ...(await createTranslator(["en"])) } as unknown as Context;
}

describe("field", () => {
  it("shouldGiveAPasswordFieldAHiddenRevealButtonAndACapsLockLine", () => {
    const markup = compact(field({ name: "password", label: "Password", type: "password", autocomplete: "off" }));

    expect(markup).toContain('<div class="password-field"><input class="ipt" id="field-password"');
    expect(markup).toContain(
      '<button class="btn ghost icon reveal" type="button" data-reveal="field-password" hidden>',
    );
    expect(markup).toContain('<p class="hint caps-lock" data-caps-lock-for="field-password" aria-live="polite"></p>');
  });

  it("shouldLeaveAnyOtherFieldPlain", () => {
    const markup = compact(field({ name: "email", label: "Email", type: "email", autocomplete: "email" }));

    expect(markup).not.toContain("password-field");
    expect(markup).not.toContain("data-reveal");
    expect(markup).not.toContain("caps-lock");
    expect(markup).not.toContain("data-one-time-code");
  });

  it("shouldMarkAOneTimeCodeFieldForTheScript", () => {
    const markup = compact(
      field({
        name: "code",
        label: "Code",
        type: "text",
        autocomplete: "one-time-code",
        inputMode: "numeric",
        isOneTimeCode: true,
      }),
    );

    expect(markup).toContain('inputmode="numeric"');
    expect(markup).toContain('data-one-time-code spellcheck="false" autocapitalize="none"');
  });
});

describe("copyButton", () => {
  it("shouldCarryWhatItCopiesAndItsTextInThePageLanguage", async () => {
    const markup = compact(copyButton(await english(), "JBSWY3DP<x>"));

    expect(markup).toContain('data-copy="JBSWY3DP&lt;x&gt;" data-copied-label="Copied"');
    expect(markup).toContain('data-copy-failed-label="Couldn&#39;t copy" hidden');
    expect(markup).toContain("<span>Copy</span>");
  });
});

describe("searchField", () => {
  it("shouldShowTheShortcutKeyOnlyOnceTheScriptRuns", () => {
    const markup = compact(
      searchField(html`
        <input class="ipt" type="search" data-shortcut="/" />
      `),
    );

    expect(markup).toBe(
      '<div class="search-field"><input class="ipt" type="search" data-shortcut="/" /><kbd class="kbd shortcut-hint" data-shortcut-hint aria-hidden="true" hidden>/</kbd></div>',
    );
  });
});

describe("time", () => {
  it("shouldSayHowLongAgoWithTheUtcTimeInItsTooltip", async () => {
    const context = { ...(await english()), now: 1_700_000_000 + 4 * 86_400 };
    const markup = compact(time(context, 1_700_000_000));

    expect(markup).toBe(
      '<time datetime="2023-11-14T22:13:20.000Z" title="Nov 14, 2023, 10:13 PM UTC" data-local>4 days ago</time>',
    );
  });

  it("shouldSayHowLongUntilAFutureTimeAndHowLongAgoAFarOne", async () => {
    const now = 1_700_000_000;
    const context = await english();

    expect(compact(time({ ...context, now }, now + 7 * 86_400))).toContain(">in 7 days</time>");
    expect(compact(time({ ...context, now }, now - 400 * 86_400))).toContain(">last year</time>");
    expect(compact(time({ ...context, now }, now - 90 * 86_400))).toContain(">3 months ago</time>");
  });
});
