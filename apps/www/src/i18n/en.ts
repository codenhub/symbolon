// The site's English text, in the brand's voice (docs/guidelines/brand.md, "Voice"): plain words, exact facts,
// nothing the current release does not ship. Every other language has the same keys (index.test.ts).

const en = {
  meta: {
    title: "Symbolon: One account. Every app.",
    description:
      "A free, self-hosted OpenID Connect identity provider. One account for every app your organization runs, partners' apps included, in one small deployment.",
  },
  shell: {
    skip: "Skip to content",
    home: "Symbolon home",
    nav: "Main",
    product: "Product",
    selfHost: "Self-host",
    developers: "Developers",
    docs: "Docs",
    github: "GitHub",
    language: "Language",
  },
  hero: {
    eyebrow: "Open source · Version 0.1",
    title: "One account. Every app.",
    lead: "Symbolon gives your people one account for every app your organization runs, lets partners' apps sign them in too, and runs as one small free deployment.",
    primary: "Deploy Symbolon",
    secondary: "Read the code",
    note: "Apache-2.0. No paid tier, no hosted edition, no telemetry.",
    shotAlt: "The Users page of an instance named Acme, listing seven people and their last sign-in.",
    sheetAlt: "Acme's sign-in page, with an email and a password field.",
  },
  pillars: {
    title: "What Symbolon is for",
    items: [
      {
        title: "One account",
        text: "Your people sign in once, with one account, to every app you run.",
        proof: "Standard OpenID Connect: any app that supports “Sign in with…” OpenID Connect connects.",
      },
      {
        title: "Easier partnerships",
        text: "A partner's app signs your people in with the accounts they already have, after they agree.",
        proof: "Each app registers with its own client, and people see and approve what it gets.",
      },
      {
        title: "Small and free to run",
        text: "One deployment, with every feature and no paid tier.",
        proof: "One Node.js server or one Cloudflare Worker. Apache-2.0, with no enterprise edition.",
      },
    ],
  },
  journey: {
    kicker: "For the people who sign in",
    title: "Sign in once. Then just use the apps.",
    lead: "The pages people see carry your organization's name, not ours, and say plainly what each app gets.",
    steps: [
      {
        title: "Sign in to Acme",
        text: "One email and password for every app at Acme, with two-step sign-in for anyone who turns it on.",
        alt: "Acme's sign-in page.",
      },
      {
        title: "Agree once",
        text: "A partner's app asks before it sees anything. Apps your organization runs skip the question.",
        alt: "Acme's consent page, asking whether Northwind Portal may know who Daniel is and see his name and email address.",
      },
      {
        title: "Stay in control",
        text: "People see where they are signed in, sign out anywhere, and take back an app's access.",
        alt: "Daniel's account page, with his details, two-step sign-in, and the two devices he is signed in on.",
      },
    ],
  },
  dashboard: {
    kicker: "For the people who run it",
    title: "Everything in one dashboard.",
    lead: "Add people, give them roles, register apps and decide who may use each one. Every change lands in the audit log.",
    tabs: "Dashboard pages",
    pages: {
      users: {
        label: "Users",
        text: "Add people yourself or invite them by email. Disable an account and its sessions end, and the tokens apps hold stop working.",
        alt: "The Users page, listing seven people at Acme.",
      },
      apps: {
        label: "Apps",
        text: "Register server, single-page and mobile apps. Mark your own apps first-party, or let only chosen roles sign in to one.",
        alt: "The Apps page, listing five apps: one public, one first-party and one restricted.",
      },
      roles: {
        label: "Roles",
        text: "Roles carry permissions in the dashboard, and reach the apps that ask for them in the ID token.",
        alt: "The Roles page, listing Owner, Engineering, Finance and Support.",
      },
      audit: {
        label: "Audit log",
        text: "Who did what, and when: sign-ins, consents, and every change an admin makes.",
        alt: "The Audit log page, listing today's sign-ins, consents and changes.",
      },
    },
  },
  branding: {
    kicker: "Your brand",
    title: "Your name on every page. Not ours.",
    lead: "Set your organization's name, logo and accent color. Sign-in, consent and account pages show them, with no “Powered by” line.",
    points: [
      "Your name in every page title and browser tab",
      "A PNG, JPEG or WebP logo",
      "One accent color for buttons and links",
      "Light and dark, following each person's device",
    ],
    signInAlt: "Acme's sign-in page in Acme's orange, with its logo.",
    settingsAlt: "The Branding settings, where Acme set its name, accent color and logo.",
  },
  security: {
    kicker: "Security, as facts",
    title: "Built to hold the keys to every app.",
    lead: "An identity provider guards everything that trusts it, so these come with every instance, on by default.",
    items: [
      { title: "Argon2id passwords", text: "Passwords are hashed with Argon2id, and never logged or shown again." },
      {
        title: "Encrypted secrets",
        text: "Signing keys and app secrets are encrypted at rest with a secret only you hold.",
      },
      {
        title: "Two-step sign-in",
        text: "Authenticator apps with recovery codes, for anyone who turns it on.",
      },
      {
        title: "Rate limits",
        text: "Sign-in, reset and token requests are limited per account and per address.",
      },
      { title: "Audit log", text: "Sign-ins, consents and admin changes: who, when and from where." },
      {
        title: "Strict pages",
        text: "Server-rendered pages under a strict content security policy. They work without JavaScript.",
      },
      {
        title: "Key rotation",
        text: "Rotate signing keys from the dashboard. Apps find the new key in the published key set.",
      },
      {
        title: "Tested against the standard",
        text: "The OpenID Foundation's Basic and Config conformance plans give the expected results. Not certified.",
      },
    ],
  },
  run: {
    kicker: "Self-host",
    title: "Runs where you do.",
    lead: "One container, with SQLite on a volume or with PostgreSQL. Or one Cloudflare Worker with D1. Every feature on both.",
    tabs: "Where it runs",
    docker: {
      label: "Docker",
      note: "Then open /setup and claim the instance with the setup token the container prints.",
    },
    workers: {
      label: "Cloudflare Workers",
      note: "Needs a Workers paid plan. Open /setup, then find the setup token in the Worker's logs.",
      configComment: "Put the database id, your issuer and its domain in apps/workers/wrangler.jsonc",
    },
    secretComment: "A secret only you keep, such as from: openssl rand -base64 32",
    guide: "Read the operator guide",
  },
  integrate: {
    kicker: "Developers",
    title: "Any OpenID Connect library connects.",
    lead: "Authorization code flow with PKCE, discovery, and RS256-signed tokens. Point a library at the issuer and it finds the rest.",
    endpoints: "Endpoints",
    guide: "Read the integration guide",
  },
  free: {
    title: "Free, and staying free.",
    text: "Every feature ships in one open-source edition, under the Apache-2.0 license. There is no paid tier, no hosted edition and no telemetry.",
    points: ["Apache-2.0", "No paid tier", "No hosted edition", "No telemetry"],
  },
  name: {
    title: "Why “Symbolon”",
    text: "In ancient Greece, a symbolon was a token broken in two. Each party kept one half, and years later the halves were fitted together to prove who was who. No witness was needed: nothing else matched the break. An identity provider works the same way. The fit is the proof.",
    more: "The story of the name",
  },
  closing: {
    title: "Give your people one account.",
    text: "Deploy it on a server you already run, or on Cloudflare, and connect your first app today.",
    primary: "Deploy Symbolon",
    secondary: "View on GitHub",
  },
  footer: {
    tagline: "One account. Every app.",
    product: "Product",
    docs: "Docs",
    project: "Project",
    roadmap: "Roadmap",
    operatorGuide: "Operator guide",
    integrationGuide: "Integration guide",
    conformance: "Conformance",
    security: "Security policy",
    releases: "Releases",
    contributing: "Contributing",
    license: "License",
    legal: "Apache-2.0. Made by coden.agency.",
  },
  notFound: {
    title: "This page is not here.",
    text: "The address may be mistyped, or the page has moved.",
    home: "Go to the home page",
  },
};

/** The site's text in one language. */
export type SiteMessages = typeof en;

export default en;
