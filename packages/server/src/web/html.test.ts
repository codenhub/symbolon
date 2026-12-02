import { describe, expect, it } from "vitest";

import { escapeHtml, html, type Html } from "./html";

// oxfmt formats `html` templates as markup, adding whitespace between tags, so the markup is compared without it.
function compact(markup: Html): string {
  return markup.value.replaceAll(/>\s+/g, ">").replaceAll(/\s+</g, "<").trim();
}

describe("html", () => {
  it("shouldEscapeEveryInterpolatedText", () => {
    const name = `<script>alert("x")</script>' &`;

    expect(
      compact(html`
        <p title="${name}">${name}</p>
      `),
    ).toBe(`<p title="${escapeHtml(name)}">&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&#39; &amp;</p>`);
  });

  it("shouldKeepMarkupJoinArraysAndSkipEmptyValues", () => {
    const items = ["a", "<b>"].map(
      (item) => html`
        <li>${item}</li>
      `,
    );

    expect(
      compact(html`
        <ul>
          ${items}${false}${null}${undefined}${0}
        </ul>
      `),
    ).toBe("<ul><li>a</li><li>&lt;b&gt;</li>0</ul>");
  });
});
