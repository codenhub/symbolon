import phosphor from "@codenhub/icons/data/phosphor";
import simpleIcons from "@codenhub/icons/data/simple-icons";
import viteIcons from "@codenhub/icons/vite";
import { defineConfig } from "astro/config";

// Workaround for codenhub/codenhub#1111: the GitHub mark, without its brand color. A brand mark is inlined with
// `style="color: …"`, which the content security policy refuses, so the browser reports a violation on every page.
// Without a color of its own the mark takes the text color around it, as a Phosphor icon does.
const githubMark = { ...simpleIcons.icons.github! };
delete githubMark.color;
const brandMarks = { ...simpleIcons, icons: { github: githubMark } };

// The public website (docs/specs/website.md): one page in English at the root and in Brazilian Portuguese under
// `/pt-BR/`, each with its 404 page, as static files with two small scripts: the tabs and the language select.
export default defineConfig({
  site: "https://symbolon.id",
  output: "static",
  // `src/pages/pt-BR/404.astro` becomes `pt-BR/404.html`, where the Worker's `404-page` handling finds it for a
  // missing address under `/pt-BR/`, rather than `pt-BR/404/index.html`, which it would not.
  build: { format: "preserve", inlineStylesheets: "never" },
  vite: {
    // Nothing is inlined as a `data:` URL or an inline script, so the content security policy in
    // `public/_headers` can stay at 'self'.
    build: { assetsInlineLimit: 0 },
    plugins: [
      // Every literal `<i class="ic-…">` in an `.astro` file becomes an inline `<svg>` at build time.
      viteIcons({ mode: "svg", defaultPrefix: "phosphor", families: [phosphor, brandMarks] }),
    ],
  },
});
