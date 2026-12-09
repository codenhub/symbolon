# Symbolon

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo/logo-light.svg">
  <img src="assets/logo/logo-dark.svg" alt="Symbolon" height="48">
</picture>

> _σύμβολον_: in Ancient Greek, a token broken in two, whose halves prove identity when they fit. [Why the name](docs/name.md).

A self-hosted, free and open-source identity provider. Deploy it and get one account per person, an admin dashboard for users, roles and apps, and "Sign in with <your instance>" for any app that speaks OpenID Connect.

There is no paid tier, no hosted edition and no telemetry: every feature is in the open-source build. Later, Symbolon will let apps store data on the user's account rather than their own, with the user deciding which app can read or write what.

> **Status:** 0.0.1, the first release. The identity provider is built, its browser journeys pass on both runtimes, and the OpenID conformance plans give [the expected results](docs/conformance.md#expected-results); the 0.1 release is next. See the [roadmap](docs/roadmap.md).

## Runs on

- **Docker / Node.js 26**, with SQLite on a volume by default, or PostgreSQL.
- **Cloudflare Workers**, with D1.

One runtime-agnostic core serves both; see the [architecture](docs/architecture.md). Built on [`@codenhub/oidc`](https://github.com/codenhub/codenhub/tree/main/packages/oidc), [`@codenhub/jwt`](https://github.com/codenhub/codenhub/tree/main/packages/jwt) and the other codenhub packages.

## Repository

- `packages/`: the core, the HTTP server, and the store adapters, all runtime-agnostic except the Node.js-only adapters.
- `apps/`: the Node.js server and Docker image, and the Worker.
- `tests/e2e/`: browser tests across Chromium, Firefox and WebKit.
- `deploy/`: Compose examples.
- `docs/`: the scope, invariants, architecture, guidelines and guides.

## Development

```sh
nvm use
pnpm install
cp apps/workers/.dev.vars.example apps/workers/.dev.vars   # then set SYMBOLON_SECRET
pnpm --filter @symbolon/workers run dev
```

Then open `https://localhost:8787/setup` to claim the fresh instance with the setup token printed in the terminal. If `.dev.vars` already exists, keep it and set only `SYMBOLON_ISSUER` to `https://localhost:8787`. [Local development](docs/tooling.md#local-development) covers the certificate warning, the setup token, and the Node.js server.

`pnpm verify` runs every check CI runs except the browser suites, which are `pnpm test:e2e`. [Tooling](docs/tooling.md) describes every script.

## Documentation

- [Contributing](CONTRIBUTING.md): setup, workflow, commits, and releases.
- [Documentation index](docs/README.md): scope, invariants, architecture, guidelines, and guides.
- [Operator guide](docs/guides/operator.md): configuring and running Symbolon.
- [Integration guide](docs/guides/integration.md): signing users in to an app with Symbolon.
- [Security policy](SECURITY.md): reporting a vulnerability.

## License

Apache-2.0.
