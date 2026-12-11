---
status: APPROVED
last_updated: 2026-12-11
scope: How Symbolon is positioned, sounds and looks, the files that carry it, and why each choice was made.
---

# Brand

This guideline records Symbolon's brand: what it stands for, how it is written and spoken, and how it looks. The files that carry it are under `assets/` and listed in [Files](#files). Symbolon is a Coden product: it follows the Coden family's conventions, such as Inter for interface text, the `@codenhub/styles` greys and the dark app-icon plate, and departs from them only where this guideline says why.

## Where the brand appears

Symbolon's brand appears on the project's own surfaces: the README, GitHub, the documentation, a future website, and an instance nobody has customized. An operator who sets a name, logo and accent color ([scope](../scope.md)) replaces it on every page their users see, and no "Powered by Symbolon" credit remains. There is no vendor between an operator and their users, and the brand does not put one back.

Two things follow. The brand color is also the default button color of an uncustomized instance, so it has to work as one ([Colors](#colors)). And because most people who sign in will see an operator's brand, Symbolon's is restrained: recognizable by its mark, not by volume.

## Name

[The name](../name.md) records what "symbolon" means and why it was chosen. In running text it is a proper noun: "Symbolon", capitalized, including in Portuguese. The logo spells it with the mark as its S, and is always placed as a file, never typed. Lowercase `symbolon` appears only where a system requires it, such as package names, domains and file names.

## Strategy

### Positioning

For organizations that want their people to have one account across all of their apps, and to let partners' apps sign those people in, Symbolon is the identity provider they run themselves, with every feature free. Every feature is in the open-source build, it speaks standard OpenID Connect, and it runs on either a Node.js server or Cloudflare Workers.

The audience is any organization, from a small team to a large one. Being free is not what sets Symbolon apart: Keycloak, Kanidm, Pocket ID and Authelia are free too. What sets it apart is what it leads with: one account for the people who sign in, easier partnerships, and a single small deployment. The user-owned data store is not part of the positioning until it ships.

### Brand idea: the fit is the proof

A symbolon proved who you were because your half fit the other, with no witness needed. Symbolon does the same between a person and an organization's apps, with nobody in between.

### Personality

| Scale                   | Position                                  | Why                                                     | Misreading to avoid                   |
| ----------------------- | ----------------------------------------- | ------------------------------------------------------- | ------------------------------------- |
| Serious ↔ playful       | Serious, calm                             | It holds everyone's accounts                            | Cold or bureaucratic                  |
| Technical ↔ plain       | Plain                                     | People who sign in, and many admins, are not developers | Vague, or simplified until it's wrong |
| Exclusive ↔ accessible  | Accessible                                | Free for any organization, at any size                  | Looking like a hobby project or a toy |
| Restrained ↔ expressive | Restrained                                | On an instance, the operator's brand takes the stage    | Generic or anonymous                  |
| Contemporary ↔ classic  | Contemporary, with roots in the old story | The name is ancient; the product is not                 | Greek-temple or museum kitsch         |

### Neighbours

Eighteen identity products were surveyed on 2026-12-02 from their own home pages, CSS and logo files: Keycloak, authentik, Authelia, Zitadel, Ory, Logto, Casdoor, Kanidm, Pocket ID, FusionAuth, SuperTokens, Auth0, Okta, Microsoft Entra ID, Clerk, WorkOS, Kinde and Stytch.

| Aspect | Where the category clusters                                                                                                                                                                       | Where Symbolon stands                                                                                                                       |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Color  | Blue to violet for about 12 of 18, most between `#5528ff` and `#6c47ff`; then orange and red-orange (authentik, FusionAuth, SuperTokens, Kanidm); then black and white (Pocket ID, Kinde, Stytch) | Verdigris, a deep blue-green nobody uses as a main color. Kanidm's avatar teal `#008080` and WorkOS's mint accent `#23f0c3` are the nearest |
| Mark   | Keyholes (Authelia, FusionAuth, SuperTokens, Pocket ID); hexagons, chevrons and diamonds; orbit rings; abstract initials                                                                          | Two matching halves of a token, which nobody uses. WorkOS's two slanted halves forming a hexagon are the nearest                            |
| Type   | Neo-grotesque sans, Inter on 8 sites; a serif on 3 (Pocket ID, Okta, Kanidm)                                                                                                                      | A text serif for the wordmark, Inter for the interface                                                                                      |
| Claim  | "Open-source IAM", "simple", "take control", "enterprise ready", and in 2026 above all "AI agents"                                                                                                | The benefit to the people who sign in: one account across an organization's apps                                                            |

No mark or color here has been checked against trademark registers. That check is for a qualified person before the brand is used commercially.

## Voice

Symbolon sounds like a calm, competent colleague explaining how sign-in works at your organization: plain words, exact facts, no hype. It follows the [documentation voice](documentation.md#voice) everywhere, including the interface and any marketing copy, with these additions:

- **Say what happens to the person.** "You'll use this account for every app at Acme" before "SSO via OpenID Connect".
- **No fear.** Security is stated as fact, never sold by threat: no "breaches cost millions", no "hackers".
- **No play in the facts.** A light touch is allowed in marketing copy, never in sign-in, consent, errors or anything about security.
- **Never claim what doesn't ship.** No certification, data store, or feature that is not in the current release.
- **The operator speaks, not Symbolon.** Interface copy on sign-in and consent pages names the operator's organization and apps, never Symbolon, because the operator's brand replaces it.

| Write                                                         | Not                                                   |
| ------------------------------------------------------------- | ----------------------------------------------------- |
| One account for every app at Acme.                            | Unified enterprise-grade identity fabric.             |
| Partner apps sign your people in with the accounts they have. | Seamless frictionless federation for the agentic era. |
| Runs as one small server, or on Cloudflare Workers.           | Infinitely scalable cloud-native architecture.        |
| Uma conta para todos os apps da Acme.                         | Identidade unificada de nível corporativo.            |

Portuguese copy is written for Brazil, as the interface's pt-BR translation is, not translated word for word from the English.

## Tagline

**One account. Every app.** In Brazilian Portuguese: **Uma conta. Todos os apps.**

It states the benefit to the people who sign in, which no neighbour leads with, in four plain words that survive translation. "The fit is the proof" stays the brand idea, for the website's story and the README's explanation of the name; as a tagline it needs the story to make sense.

Candidates considered, English source with the Brazilian Portuguese checked alongside:

| English                                | Brazilian Portuguese                           | Verdict                                                                |
| -------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------- |
| One account. Every app.                | Uma conta. Todos os apps.                      | Chosen.                                                                |
| One account for all your apps.         | Uma conta para todos os seus apps.             | Same claim, slower.                                                    |
| Every app, one sign-in.                | Todo app, um só login.                         | "Sign-in" names the act, not the thing people keep.                    |
| One login across everything you run.   | Um login para tudo o que você mantém.          | Speaks to the operator, not the person signing in.                     |
| The fit is the proof.                  | O encaixe é a prova.                           | The brand idea; needs the story to read.                               |
| The other half fits.                   | A outra metade encaixa.                        | Charming once explained, obscure before.                               |
| Identity that fits.                    | Identidade que encaixa.                        | Generic; "fits" alone could be any product.                            |
| Your accounts, your server.            | Suas contas, seu servidor.                     | Self-hosting is a means, not the benefit; the category says "control". |
| Single sign-on you own.                | Login único que é seu.                         | Close to the category's "take control"; "single sign-on" is jargon.    |
| Free identity for everything you run.  | Identidade gratuita para tudo o que você roda. | Free is not what sets Symbolon apart.                                  |
| Accounts that go where your people go. | Contas que acompanham seu pessoal.             | Vague about where.                                                     |
| Let partners in without new passwords. | Parceiros entram sem novas senhas.             | One pillar only; good as a messaging line.                             |
| Two halves, one account.               | Duas metades, uma conta.                       | Sounds like two accounts.                                              |
| One account, many doors.               | Uma conta, muitas portas.                      | Doors and keys are the category's clichés.                             |
| Proof of who, in your hands.           | A prova de quem é, nas suas mãos.              | Awkward in both languages.                                             |
| Identity, in one piece.                | Identidade, em uma só peça.                    | Contradicts the broken-token mark.                                     |

The chosen line was not searched for prior use as another product's tagline.

## Messaging

**In one sentence.** Symbolon gives your people one account for every app your organization runs, lets partners' apps sign them in too, and runs as one small free deployment.

| Pillar                | Message                                                                                       | Proof                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| One account           | Your people sign in once, with one account, to every app you run.                             | Standard OpenID Connect: any app that supports "Sign in with…" OpenID Connect connects. |
| Easier partnerships   | A partner's app signs your people in with the accounts they already have, after they consent. | Apps register with their own client, and people see and approve what each app gets.     |
| Small and free to run | One deployment, with every feature and no paid tier.                                          | One Node.js server or one Cloudflare Worker; Apache-2.0, no enterprise edition.         |

## Logo

### Mark

The mark is a **disc broken by a squared S**: the two halves of a symbolon, where the break is the name's initial drawn as a Greek meander step. The halves are identical, each the other turned 180°, as the two pieces of one token are. Neither half is a frame for the other; the S exists only as the gap between them.

Its geometry, in units on a 48-unit grid centred on 24, 24:

- The disc has a radius of 22, so the mark is 44 units square.
- The S's centre lines: the upper bar 11 units below the disc's top, the left upright 14 units from its left edge, the middle bar through the centre. The lower bar and the right upright are the same lines turned 180°.
- The gap is 4.5 units wide. It runs from the disc's right edge along the upper bar, down the left upright, across the middle, down the right upright and along the lower bar to the left edge.
- The gap is a real cut-out, not a stroke in a background color, so the mark works on any ground.

`scripts/logo.ts` draws it from these numbers, and `pnpm assets` writes every file.

**Small mark.** At small sizes the regular mark's gap thins to 2.5 px at 24 px and 1.6 px at 16 px, where antialiasing closes the S. The small mark moves the bars to 9 units from the disc's edge, the uprights to 12, and widens the gap to 7, so the S stays open at 16 px. Use it for every rendering of 24 px and below, and the regular mark above.

The squared S can also be read as a 5. At the sizes the mark is used it reads as an S in the wordmark's company and as a split disc on its own; the 5 is accepted as the cost of drawing the initial with the meander's right angles.

Rejected marks, from the exploration of 2026-12-02. Twenty-two concepts were written in words first; most went for being the category's clichés (keys and keyholes, puzzle pieces, a handshake, a hub with spokes, broken rings, which Authelia, FusionAuth and Okta already use) or for being impossible to draw precisely (a knucklebone, a potsherd). Of the six drawn:

| Mark                  | Idea                                                                              | Why it lost                                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jagged crack          | A disc broken along an irregular line                                             | Reads as "broken" in the sense of compromised, the worst reading for an identity provider.                                                                     |
| Tally                 | Two notched halves of a tally stick                                               | Reads as a zipper, a ladder, or a pause icon.                                                                                                                  |
| S in a rounded square | The initial cut from a rounded square                                             | Generic, and close to Skype's mark.                                                                                                                            |
| Stepped S in a square | The meander S cut from a square                                                   | An initial in a rounded square, like a thousand app icons.                                                                                                     |
| Two halves            | A disc with a stepped break, in black and white, with a Familjen Grotesk wordmark | A strong finalist. Black and white shares the look of Pocket ID and Kinde, so all recognition rests on the mark, and its step blurs into a split dot at 16 px. |

### Wordmark

The wordmark is lowercase **ymbolon**: the mark stands for the name's S, as Vista's mark stands for its V and Mutano's for its M. It is set in Newsreader Medium (weight 500) at the 72-point optical size, tracked to −10/1000 em with the font's kerning, and converted to outlines (`scripts/wordmark-outlines.svg`) so it never depends on the font being installed. Lowercase follows the family and keeps the word quiet next to an operator's brand; a serif sets Symbolon apart in a category of grotesques and carries the name's age without classical ornament.

There is no wordmark without the mark: without its S, **ymbolon** is not the name. The mark followed by a full **symbolon**, the first version, was dropped on 2026-12-02 because it spelled the S twice.

Spacing record, in thousandths of an em at the 72-point optical size:

| Pair      | Font kerning | Adjustment |
| --------- | ------------ | ---------- |
| y m       | −1           | 0          |
| All other | 0            | 0          |

Tracking was reviewed at 0, −10 and −20 with the logo 120, 48, 24 and 14 px tall: 0 left the word loose at large sizes, and −20 closed the "ol" at small ones. The record was made with the full word, whose "sy" pair the font kerns by −13; the mark replaced the "s" afterwards, and its gap to the "y" is set in the lockup.

### Lockup

The mark takes the place of the capital S. The disc spans from the letters' ascender to their baseline and passes each by 1.2 units, the overshoot of a round letter at the outlined size, so it sits on the same lines as the "b" and "l" do and stands as tall as Newsreader's capital S. The gap between the disc and the "y" is 0.09 times the disc's diameter, a letter's spacing; at 0.05 the disc nearly touches the "y"'s arm.

There is no stacked lockup; where the horizontal logo does not fit, use the mark alone.

### App icon and favicon

The app icon and favicon are the light verdigris mark (`#51cec7`) on the family's ink plate (`#0a0a0a`), corners rounded to 22.5% of the side. The regular mark fills 62% of the side; the favicon and icons of 24 px and below use the small mark at 72%, as Vista does, so it stays legible in a browser tab. A bare mark disappears on one of the two taskbar themes; the plate keeps it visible on both.

### Clear space and minimum size

- **Clear space:** keep 0.3 times the disc's diameter empty on every side of the logo, and the same around the mark alone.
- **Minimum size:** the full logo at 32 px tall, which keeps its disc above 24 px, where the regular mark's gap stays open; below that, use the mark alone. Smaller, the disc reads as a dot before "ymbolon" and the name is lost. The regular mark above 24 px, the small mark from 24 px down to 16 px.

### Misuse

Do not:

- Type the wordmark in a font, or set it in capitals.
- Set **ymbolon** without the mark, or the mark followed by a full **symbolon**.
- Recolor the mark outside the [approved versions](#versions), or put the verdigris mark on a ground of under 3:1 contrast.
- Fill the S's gap, outline the mark, or draw the gap as a line in a background color.
- Move the halves apart, except in the [motion](#motion) files, or turn the mark.
- Use the regular mark at 24 px and below.
- Add effects: shadows, gradients, bevels, glows.
- Use the brand on an instance whose operator has set their own branding.

### Versions

"Dark" and "light" name the artwork's own color: dark artwork goes on a light ground.

| Version    | Mark      | Letters   | Use on                     |
| ---------- | --------- | --------- | -------------------------- |
| dark       | `#06726e` | `#0a0a0a` | Paper and light grounds    |
| light      | `#51cec7` | `#fafafa` | Ink and dark grounds       |
| mono-dark  | `#0a0a0a` | `#0a0a0a` | One-color print, engraving |
| mono-light | `#fafafa` | `#fafafa` | One-color on dark grounds  |

## Colors

Symbolon has one brand color, **verdigris**: the blue-green patina of bronze, the material of the Athenian juror tokens [the name](../name.md) comes from. It is a hue nobody in the category uses as a main color. The neutrals are the `@codenhub/styles` greys, as in every Coden product. OKLCH values are the source; the hex values are their sRGB conversions.

| Token           | OKLCH                  | Hex       | Role                                                          |
| --------------- | ---------------------- | --------- | ------------------------------------------------------------- |
| verdigris       | `oklch(50% 0.085 190)` | `#06726e` | The mark and buttons on light grounds                         |
| verdigris-light | `oklch(78% 0.11 190)`  | `#51cec7` | The mark and buttons on dark grounds; the app icon's mark     |
| ink             | `oklch(14.5% 0 0)`     | `#0a0a0a` | `neutral-950`: text on light, the dark ground, the icon plate |
| paper           | `oklch(98.5% 0 0)`     | `#fafafa` | `neutral-50`: the light ground, text on dark                  |

Approved pairings. Text needs 4.5:1; the mark, as a graphic, needs 3:1.

| Foreground | Background | Contrast | Use                             |
| ---------- | ---------- | -------- | ------------------------------- |
| `#ffffff`  | `#06726e`  | 5.77:1   | Button text on verdigris        |
| `#fafafa`  | `#06726e`  | 5.53:1   | Text on verdigris               |
| `#06726e`  | `#fafafa`  | 5.53:1   | Mark, links and text on paper   |
| `#06726e`  | `#f5f5f5`  | 5.29:1   | Mark and links on `neutral-100` |
| `#0a0a0a`  | `#51cec7`  | 10.37:1  | Button text on verdigris-light  |
| `#51cec7`  | `#0a0a0a`  | 10.37:1  | Mark, links and text on ink     |
| `#51cec7`  | `#171717`  | 9.39:1   | On `neutral-900`                |
| `#51cec7`  | `#262626`  | 7.93:1   | On `neutral-800`                |

Never put white text on verdigris-light: it reaches 1.91:1. On ink, use verdigris-light, not verdigris: verdigris reaches 3.43:1, enough for the mark alone but not for text.

### The default instance accent

An instance with no accent configured uses verdigris as its accent: `#06726e` with white text in the light theme, `#51cec7` with ink text in the dark theme. An instance looks like Symbolon until its operator changes it, and the operator replaces it with one setting. The server's stylesheet carries it as its primary color family, and an accent an operator sets is linked after it and replaces it.

### Verdigris is not success

The interface's success color is `emerald-700`, `oklch(50.8% 0.105 165.6)`, a green 25° of hue away from verdigris at the same lightness. Verdigris was set at hue 190, toward blue, to keep the two apart, but they remain neighbours. So verdigris never means success, and a success message never relies on color alone: it always carries its text, as the interface's alerts and badges already do.

## Typefaces

| Role      | Typeface                        | Use                                                                                       |
| --------- | ------------------------------- | ----------------------------------------------------------------------------------------- |
| Brand     | Newsreader, weight 500, opsz 72 | The wordmark, and display text on brand surfaces: the website, headings on social images. |
| Interface | Inter                           | All interface text and body copy, as in every Coden product.                              |

Newsreader is a text serif from Production Type, made for reading on screens, with an optical-size axis that tightens and sharpens it at display sizes. It is not used for interface text, where Inter's tabular figures and plain forms suit forms and tables better. Both are licensed under the SIL Open Font License 1.1; Newsreader's license is in `assets/fonts/newsreader/OFL.txt`.

Each instance serves Inter itself: its variable Latin subset, one WOFF2 file of about 48 KB that covers English and Brazilian Portuguese, at a path named after its digest, so a browser downloads it once and keeps it. Text in other scripts falls back to the system font. Rejected: the system font stack, which set the interface in Segoe UI, San Francisco or Roboto depending on the device, so it looked different on each and unlike the rest of the family; and a font CDN, which the content security policy forbids and which would tell a third party who opens a sign-in page.

Rejected: **Familjen Grotesk**, the wordmark of the Two halves direction: a fine grotesque, but it put Symbolon among the category's sans wordmarks.

## Iconography

Interface icons are Phosphor at its regular weight, from CodenHub's icon package (`@codenhub/icons/phosphor`). Its even stroke sits with Inter at text sizes; the family's bold weight would outweigh Symbolon's restrained pages. Use one family per layout, at the size of the text beside it, in the text's color. An icon never carries meaning alone: it sits beside its label or has an accessible name.

The stylesheet build scans the page templates for `ic-phosphor-*` classes and includes only those icons, so pages load no icon files and the stylesheet carries a few dozen icons, not the family. Navigation, empty states, alerts and a few buttons carry icons; headings and most buttons do not.

## Graphic element

The **meander step**: the squared S's right-angled turn, taken from the mark's geometry and repeated as a single-weight line, at the mark's gap-to-width proportion. It is a border or divider on brand surfaces such as the website and social images, in verdigris on paper or verdigris-light on ink at low weight.

- At most one per layout, never behind text, never on an instance's sign-in or consent pages.
- A run of steps, never a full Greek-key border; the classical frieze is the museum kitsch the personality avoids.

## Motion

The mark has two animations, both moving the two halves of the static artwork:

- **In**: the halves arrive from opposite sides, the upper from the left and the lower from the right, fade in, and close into the mark in 0.9 s with `cubic-bezier(0.22, 1, 0.36, 1)`. They start 5 units apart.
- **Loop**: a 3.2 s cycle. The halves part sideways by 1.5 units, hold, and close again with `cubic-bezier(0.65, 0, 0.35, 1)`, then rest closed for the second half of the cycle. It is for loading states.

The halves move sideways because each hooks a tongue under the other's bar: sideways is the only direction in which they part without passing through each other, as the two pieces of a real token would. With reduced motion requested, both show the static mark. Each file names its classes and keyframes after itself, so two inlined on one page do not override each other.

The motion shows the brand idea: two halves that fit. A spin or a pulse of the finished mark would show nothing the static mark does not.

## Files

Every file below except the fonts is written by `pnpm assets` from `scripts/logo.ts` and `scripts/assets.ts`, and `scripts/assets.test.ts` fails while a committed file differs from what the script would write. The static files are solid fills, with no text, strokes or transforms.

| Path                                       | What                                                |
| ------------------------------------------ | --------------------------------------------------- |
| `assets/logo/logo-{version}.svg`           | The full logo in each [version](#versions)          |
| `assets/logo/mark-{version}.svg`           | The mark alone, above 24 px                         |
| `assets/logo/mark-small-{version}.svg`     | The small mark, 24 px and below                     |
| `assets/icon/app-icon.svg`                 | The app icon: the regular mark on the ink plate     |
| `assets/icon/app-icon-small.svg`           | The app icon for 24 px and below: the small mark    |
| `assets/favicon/favicon.svg`               | The favicon, the same artwork as the small app icon |
| `assets/motion/mark-in-{dark,light}.svg`   | The in animation                                    |
| `assets/motion/mark-loop-{dark,light}.svg` | The loop animation                                  |
| `assets/fonts/newsreader/`                 | Newsreader, the variable font, and its license      |

Every page links to the uploaded logo as its favicon when the operator has supplied one. Otherwise it links to the brand favicon at `/assets/favicon.svg`, which browsers can cache for 30 days. PNG and ICO exports are added when something uses them.
