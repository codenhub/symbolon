import { describe, expect, it } from "vitest";

import { highlight } from "./highlight";

describe("highlight", () => {
  it("shouldEscapeHtmlInAndOutsideTokens", () => {
    expect(highlight('const a = "<b>" && c < d;', "ts")).toBe(
      '<span class="tok-keyword">const</span> a = <span class="tok-string">&quot;&lt;b&gt;&quot;</span> &amp;&amp; c &lt; d;',
    );
  });

  it("shouldMarkCommentsAndLeaveOtherWordsPlain", () => {
    expect(highlight("// note\nawait client.callback(url);", "ts")).toBe(
      '<span class="tok-comment">// note</span>\n<span class="tok-keyword">await</span> client.callback(url);',
    );
  });

  it("shouldNotReadASlashedUrlInAStringAsAComment", () => {
    expect(highlight('discover("https://id.example.com")', "ts")).toBe(
      'discover(<span class="tok-string">&quot;https://id.example.com&quot;</span>)',
    );
  });

  it("shouldMarkShellCommentsAndFlags", () => {
    expect(highlight("# secret\ndocker run -d --name symbolon", "shell")).toBe(
      '<span class="tok-comment"># secret</span>\ndocker run <span class="tok-flag">-d</span> <span class="tok-flag">--name</span> symbolon',
    );
  });

  it("shouldNotReadAHyphenInsideAWordAsAFlag", () => {
    expect(highlight("symbolon-data:/data", "shell")).toBe("symbolon-data:/data");
  });
});
