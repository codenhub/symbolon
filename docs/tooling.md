---
status: IMPLEMENTED
last_updated: 2026-12-02
scope: Setup, how the root scripts are implemented, the TypeScript and Vitest configuration, narrowing a run, local development, and adding a package.
---

# Tooling

[Workspace](workspace.md) names the root scripts and what each one guarantees. This document is how this project implements them.

Every script runs from the repository root. There is no workspace CLI: the scripts call pnpm, Vitest, `tsc`, oxlint, oxfmt and Prettier directly, so each one is a command a contributor can read in `package.json` and run on its own. A workspace that outgrows plain scripts adds a CLI as a package of its own; until then a wrapper would be one more thing to learn and to keep in step. codenhub's `hub` is private to that repository.

Markdown is formatted by Prettier with `proseWrap: "never"`, set in `.prettierrc.json5`, and the files it leaves alone are listed in `.prettierignore`; [Workspace](workspace.md#two-formatters) says why Prettier, not oxfmt, owns Markdown.

## Setup

```sh
nvm install
pnpm install
```

Setup needs pnpm on the `PATH`, installed apart from Node.js, with the standalone script in [pnpm's installation guide](https://pnpm.io/installation): a pnpm installed through `npm` belongs to the Node.js version it was installed under, and `nvm install` switching versions takes it off the `PATH`. Any such version switches itself to the one the `packageManager` field in `package.json` pins before it runs, unless its `manage-package-manager-versions` setting has been turned off; with it off, install the pinned version itself. Node.js does not bring pnpm with it: Node.js 25 and later do not ship Corepack.

`.nvmrc` pins Node.js. `nvm install` reads it, downloads that version when it is missing, and switches to it; with another version manager, install and use the version `.nvmrc` names. nvm for Windows does not read `.nvmrc`, and `nvm install` and `nvm use` without a version fail, so name it; in PowerShell, `nvm install (Get-Content .nvmrc)`, then `nvm use (Get-Content .nvmrc)`. Checked with nvm for Windows 1.2.2, and in the source of 2.0.1, whose `install` requires the version. [Workspace](workspace.md#toolchain) covers why the versions are pinned where they are.

`pnpm install` runs the root `prepare` script, which points git at `.githooks/` through `core.hooksPath`. If lifecycle scripts were disabled during the install, run `git config core.hooksPath .githooks`.

## Scripts

| Script               | Runs                                                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`           | The Node.js server, rebuilt and restarted on every change (`pnpm --filter @symbolon/node run dev`). Reads `apps/node/.env`.              |
| `pnpm format:check`  | `oxfmt --check`, then `prettier --check` over `**/*.md`.                                                                                 |
| `pnpm format:fix`    | The same two formatters, rewriting files.                                                                                                |
| `pnpm lint:check`    | `oxlint --deny-warnings`: a warning fails it, like an error.                                                                             |
| `pnpm lint:fix`      | `oxlint --fix`.                                                                                                                          |
| `pnpm typecheck`     | `tsc -b` over the solution in `tsconfig.json`: the root config files and every package, app and suite it references.                     |
| `pnpm test`          | `vitest run`: every package's and app's Vitest project, in one run. No browser.                                                          |
| `pnpm test:watch`    | `vitest`, in watch mode.                                                                                                                 |
| `pnpm test:coverage` | `vitest run --coverage`, with a V8 coverage report in `coverage/`.                                                                       |
| `pnpm test:e2e`      | The Playwright suites in `tests/e2e`, against freshly built Node.js and Worker instances over HTTPS. Needs `openssl`.                    |
| `pnpm build`         | `pnpm -r --if-present run build`: the Node.js bundle, the Worker dry run and the website. A package without a `build` script is skipped. |
| `pnpm verify`        | The checks above in the order [Workspace](workspace.md#root-scripts) gives. Not `test:e2e`.                                              |
| `pnpm prepare`       | `git config core.hooksPath .githooks`, reporting rather than failing when git cannot.                                                    |

`pnpm verify` is what CI runs, plus the PostgreSQL tests, the browser suites and the Docker image ([CI](ci.md)).

## TypeScript and Vitest

| File                             | Configures                                                                                                                                                                                                                   |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tsconfig.base.json`             | The compiler settings every project shares: strict, `noUncheckedIndexedAccess`, `noUnusedLocals` and `noUnusedParameters`, `verbatimModuleSyntax`, `isolatedModules`, bundler resolution, and type-checking only (`noEmit`). |
| `tsconfig.runtime-agnostic.json` | The base plus the `WebWorker` library and no types. It checks the source of `core`, `server`, `store`, `store-d1` and `apps/workers`, so a Node.js import or global fails `pnpm typecheck`.                                  |
| `tsconfig.node.json`             | The base plus the DOM library and Node.js types, for the Node.js adapters, `apps/node`, and the tests of every package.                                                                                                      |
| `tsconfig.root.json`             | The project for the root config files, such as `vitest.config.ts`. Node.js runs these directly, so it checks them by Node's rules: Node.js types, NodeNext resolution, and relative imports with the file's own extension.   |
| `tsconfig.json`                  | The solution `tsc -b` builds. It lists projects and holds no files.                                                                                                                                                          |
| `vitest.config.ts`               | The Vitest projects (`packages/*`, `apps/node`, `apps/workers`, and `scripts` for the brand generator) and the V8 coverage settings. The browser suite is not a Vitest project.                                              |

## Narrowing a run

Vitest names each package's project after its directory, so one package runs on its own, and a path runs one file:

```sh
pnpm test --project core
pnpm test --project store-sqlite --project store-d1
pnpm test packages/core/src/config.test.ts
pnpm test:watch --project server
```

pnpm's `--filter` narrows `build`, or runs any script of one package:

```sh
pnpm --filter @symbolon/node run build
```

oxlint and oxfmt take paths: `pnpm exec oxlint packages/core` and `pnpm exec oxfmt --check packages/core`.

Playwright takes its own filters, through `exec` so that pnpm passes them on unchanged:

```sh
pnpm --filter @symbolon/e2e exec playwright test --project=chromium
pnpm --filter @symbolon/e2e exec playwright test --ui
```

The first run of the browser suites needs the browsers: `pnpm --filter @symbolon/e2e run browsers`.

## Local development

The Worker runs locally under wrangler, with a local D1, over HTTPS:

```sh
cp apps/workers/.dev.vars.example apps/workers/.dev.vars   # then fill in SYMBOLON_SECRET
pnpm --filter @symbolon/workers run dev
```

If `apps/workers/.dev.vars` already exists, do not copy the example over it, which would replace its `SYMBOLON_SECRET`: set only `SYMBOLON_ISSUER` to `https://localhost:8787`.

On a fresh instance, open `https://localhost:8787/setup` and accept the browser's warning about wrangler's self-signed certificate. Use `localhost`, the issuer's host, not the `127.0.0.1` address wrangler prints: the session cookie belongs to the host you open, and a sign-in from an app returns to the issuer's. The setup token is printed in the same terminal when `/setup` is first opened, once: only its hash is stored, so a restart within the hour does not show it again. To start over, stop the server and delete `apps/workers/.wrangler/state`, which holds the local D1.

The Node.js server runs on plain HTTP:

```sh
cp apps/node/.env.example apps/node/.env   # then fill in SYMBOLON_SECRET
pnpm dev
```

It listens on `http://localhost:3000`, prints the setup token at start-up, and is claimed at `/setup`, with a SQLite database in `apps/node/data/`, which is git-ignored. To run it on PostgreSQL instead, set `SYMBOLON_DATABASE` to a `postgres://` URL. Apps can sign in against it at that `http://` issuer, which dev mode allows on a loopback host only. Its cookies are `Secure`, which Chromium and Firefox send to `http://localhost` by exception; Safari and other WebKit browsers do not, so every form there answers 403. Use the Worker for those.

Pages are served by both of those. After changing a class in `packages/server/src/pages`, `packages/server/src/admin` or `packages/server/styles`, regenerate the stylesheet with `pnpm --filter @symbolon/server styles`; a test fails until you do.

### The website

The website builds and serves on its own, with no instance:

```sh
pnpm --filter @symbolon/www run dev        # Astro's dev server, reloaded on every change
pnpm --filter @symbolon/www run build      # the static files, in apps/www/dist
pnpm --filter @symbolon/e2e run screenshots # retakes the product screenshots it shows
```

`astro dev` does not send the headers in `apps/www/public/_headers`; to check a page under its content security policy, build it and serve `dist` with `pnpm --filter @symbolon/www exec wrangler dev`. The screenshots script builds the Node.js app and starts its own instances, as the browser suites do ([website](specs/website.md#screenshots)).

### PostgreSQL tests

The PostgreSQL adapter's tests run only when `SYMBOLON_TEST_POSTGRES_URL` is set, and are skipped otherwise. To run them locally:

```sh
docker run --rm -d --name symbolon-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17-alpine
SYMBOLON_TEST_POSTGRES_URL=postgres://postgres:postgres@localhost:5432/postgres pnpm test --project store-postgres
```

Each test creates a schema of its own and drops it afterwards, so the database can be shared.

## Adding a package

1. Create it under `packages/` (a library) or `apps/` (something deployed or run), with a `package.json` named `@symbolon/<directory>`, `"private": true`, `"type": "module"`, and its dependencies as `catalog:` or `workspace:*`. A new third-party version goes in the catalog in `pnpm-workspace.yaml`.
2. Give it a `tsconfig.json`. A package that must run on every runtime copies `packages/core`'s three files, so its source is checked against `tsconfig.runtime-agnostic.json`; a Node.js-only package copies `packages/store-sqlite`'s one.
3. Add the `tsconfig.json` to the references in the root `tsconfig.json`.
4. Give it a `vitest.config.ts` naming its project (`test: { name: "<directory>" }`). `packages/*` is already in the root Vitest projects; an app is added to the list in the root `vitest.config.ts`.
5. Give it a `build` script if it produces output; `pnpm build` runs it. Packages here ship their source and usually have none ([architecture](architecture.md#builds)).
6. Add it to the layout table in [the architecture](architecture.md#layout), and a `pkg:` or `app:` label to `.github/labels.sh`.
