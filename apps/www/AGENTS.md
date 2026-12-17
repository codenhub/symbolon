# apps/www

- A Simple Icons icon renders with a `style="color: …"` attribute when `@codenhub/icons` 0.8.0 inlines it, which the content security policy in `public/_headers` refuses, so the browser logs a violation. `astro.config.ts` passes the GitHub mark as a family of its own with the color removed, until codenhub/codenhub#1111 adds a way to drop it; do the same for another brand mark, and check `dist/*.html` for `style="` after adding an icon from another family.
- An icon class built at runtime, or an `<i>` written inside a string in the template, renders nothing: the Vite plugin rewrites only literal `<i class="ic-…">` tags. Write each icon out in the markup, as `components/home.astro` does for the security facts.
- A full-page Playwright screenshot of the site shows lazy-loaded screenshots as empty frames when it scrolls too fast to load them. Scroll each section into view, or check a section with an element screenshot, before deciding an image is missing.
