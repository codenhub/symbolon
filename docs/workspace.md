---
status: IMPLEMENTED
last_updated: 2026-12-02
scope: The root script names and what each guarantees, the shared tool configurations, the pinned toolchain, install rules, and how dependency versions are declared.
---

# Workspace

This document is the workspace's contract: the names of the root scripts and what each one guarantees, the configuration files every project shares, and how versions are declared. CI, the git hooks, and the agent instructions rely on it. How this project implements the scripts, narrows a run, and adds a package is in [Tooling](tooling.md).

The workspace members are declared in `pnpm-workspace.yaml`: `apps/*`, `packages/*` and `tests/*`. [The architecture](architecture.md#layout) lists them.

## Root scripts

| Script               | Guarantees                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`  | Every file is formatted: code and JSON by oxfmt, Markdown by Prettier. Reports, writes nothing.                                          |
| `pnpm format:fix`    | The same two formatters, rewriting files.                                                                                                |
| `pnpm lint:check`    | oxlint passes over the repository with no warnings.                                                                                      |
| `pnpm lint:fix`      | oxlint, applying its safe fixes.                                                                                                         |
| `pnpm typecheck`     | Every package, app and suite, and the root config files, type-check, each against the configuration for the runtime it runs on.          |
| `pnpm test`          | Every package's and app's unit and integration suites pass. No browser is started.                                                       |
| `pnpm test:watch`    | The same, in watch mode.                                                                                                                 |
| `pnpm test:coverage` | The same, with a coverage report in `coverage/`.                                                                                         |
| `pnpm build`         | Every package that produces output builds: the Node.js bundle and the Worker dry run.                                                    |
| `pnpm verify`        | `format:check`, `lint:check`, `typecheck`, `test` and `build`, in that order, stopping at the first failure. It does not run `test:e2e`. |
| `pnpm prepare`       | Runs on install: points git at the committed hooks in `.githooks/`.                                                                      |

`pnpm verify` is what CI's `Verify` job runs ([CI](ci.md)), but a green local `verify` does not predict a green CI run: the PostgreSQL tests skip locally without `SYMBOLON_TEST_POSTGRES_URL`, and CI adds the clean-working-tree check, the browser suites and the Docker image. The order puts the cheapest checks first, so a formatting slip is reported in a second instead of after the tests. The build comes last, unlike in a workspace whose packages are built before they are used: packages here ship their TypeScript source and have no build step ([architecture](architecture.md#builds)), so type checking and tests resolve every import without a build, and only the apps bundle.

Keep these names as they are: CI, the git hooks and the agent instructions call them by name. There is no plain `format` script on purpose: when a name matches no script, pnpm runs the program of that name from `PATH` instead, and on Windows `format` is the system disk formatter. The explicit `format:check` and `format:fix` names avoid that.

Symbolon adds these scripts:

| Script          | Guarantees                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`      | The Node.js server runs, rebuilt and restarted on every change.                                                      |
| `pnpm assets`   | Every generated brand file under `assets/` is rewritten from `scripts/logo.ts` ([brand](guidelines/brand.md#files)). |
| `pnpm test:e2e` | The Playwright suites pass in Chromium, Firefox and WebKit against a freshly built Node.js server.                   |

## Configuration

| File                             | Configures                                                                                                                                                                                                                                                                                                              |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`                   | The root scripts, the tooling as `devDependencies`, the supported Node.js and pnpm ranges (`engines`), and the exact pnpm version (`packageManager`). `.nvmrc` pins Node.js.                                                                                                                                            |
| `pnpm-workspace.yaml`            | The workspace globs, the catalog of every dependency version, the supply-chain rules for installs ([below](#dependency-installs)), and `engineStrict`, so an install outside `engines` fails.                                                                                                                           |
| `.nvmrc`                         | The exact Node.js version, read by `nvm` and by CI.                                                                                                                                                                                                                                                                     |
| `.editorconfig`                  | Indentation, final newline, LF line endings, and no hard wrap in Markdown.                                                                                                                                                                                                                                              |
| `.gitattributes`                 | LF line endings in the repository and the working tree on every platform, and the binary file types.                                                                                                                                                                                                                    |
| `.oxfmtrc.json`                  | oxfmt: 120 columns, double quotes, semicolons, trailing commas, sorted imports and `package.json` keys. Markdown is excluded; Prettier owns it. Nothing else is listed: oxfmt already skips what `.gitignore` and `.prettierignore` list, and the lockfile.                                                             |
| `.prettierrc.json5`              | Prettier, for Markdown only: `proseWrap: "never"`, so a paragraph is one line and a diff shows the sentence that changed.                                                                                                                                                                                               |
| `.prettierignore`                | Paths inside the Markdown set Prettier leaves alone: build output and caches.                                                                                                                                                                                                                                           |
| `.oxlintrc.json`                 | oxlint's plugins and rules. `no-console` is an error except in the two entrypoints that print startup failures, `apps/node/scripts/`, `.githooks/` and tests, where printing is the point. A scoped override turns off two Vitest rules for the conformance suites ([stack tests](specs/stack-tests.md#configuration)). |
| `tsconfig.base.json`             | The compiler settings every project shares ([Tooling](tooling.md#typescript-and-vitest)).                                                                                                                                                                                                                               |
| `tsconfig.runtime-agnostic.json` | The compiler settings for source that must run on every runtime: no Node.js or Workers types, so a runtime API fails the type check ([architecture](architecture.md#runtime-boundary)).                                                                                                                                 |
| `tsconfig.node.json`             | The compiler settings for Node.js code and for the tests of every package.                                                                                                                                                                                                                                              |
| `tsconfig.root.json`             | The compiler settings for the root config files and the brand generator in `scripts/`, which Node.js runs directly ([Tooling](tooling.md#typescript-and-vitest)).                                                                                                                                                       |
| `tsconfig.json`                  | The solution `tsc -b` builds. It lists projects and holds no files.                                                                                                                                                                                                                                                     |
| `vitest.config.ts`               | The Vitest projects and the coverage settings ([Tooling](tooling.md#typescript-and-vitest)).                                                                                                                                                                                                                            |
| `.dockerignore`, `deploy/`       | What the Docker build context leaves out, and the Compose examples operators start from.                                                                                                                                                                                                                                |

### Two formatters

oxfmt formats everything it understands except Markdown; Prettier formats only Markdown. oxfmt is far faster and agrees with Prettier's output for code, but its Markdown support does not yet match Prettier's, and the documentation is where formatting churn costs the most review time. `.oxfmtrc.json` ignores `**/*.md`, and the scripts hand Prettier `**/*.md` explicitly, so neither formatter touches the other's files.

### Versions

Every third-party dependency version is declared once, in the catalog in `pnpm-workspace.yaml`, and referred to as `catalog:` in each `package.json`. No two `package.json` files can therefore declare different versions of one dependency by accident, though the lockfile can still resolve a transitive dependency to more than one version, and an upgrade is a one-line change that Dependabot can propose ([CI](ci.md#dependency-updates)). A workspace package depends on another as `workspace:*`, and a `peerDependencies` range says what a consumer may install, so neither is a catalog entry.

`@types/node` never takes a major update from Dependabot. Its major follows the Node.js line in `engines` and `.nvmrc`, because types for a newer line accept APIs the pinned runtime does not have, so it moves by hand, with `.nvmrc`. Minor and patch updates still arrive, and can type a later minor of the same line than `.nvmrc` pins, such as `@types/node` 26.20 against Node.js 26.13.1: an API added within the line can then type-check and fail at run time. The ignore rule does not close that gap; only the major is held.

The `@codenhub/*` packages are catalog entries like any other. When a fix Symbolon waits on is released upstream, raising the entry is the change that removes the workarounds that name it ([contributing](../CONTRIBUTING.md#a-defect-found-mid-task)).

## Toolchain

Local and CI runs resolve the same versions, each declared once:

| Where                                | Declares                                        |
| ------------------------------------ | ----------------------------------------------- |
| `package.json` `engines`             | The Node.js and pnpm range every run must meet  |
| `package.json` `packageManager`      | The exact pnpm version pnpm installs itself     |
| `.nvmrc`                             | The exact Node.js version, read by `nvm` and CI |
| `pnpm-workspace.yaml` `engineStrict` | Makes an install outside `engines` fail         |

CI reads those same files rather than repeating a version: `pnpm/action-setup` takes pnpm from `packageManager`, and `actions/setup-node` takes Node.js from `.nvmrc`, both in the [setup action](ci.md#toolchain), which then installs with `--frozen-lockfile`.

`.nvmrc` pins a release of the Node.js line in Active LTS: the line with the longest support ahead of it, and the one the Node.js website offers by default, so a new contributor's install meets `engines`. When a new line enters Active LTS each October, `.nvmrc`, `engines`, `@types/node`, `NODE_VERSION` in `apps/node/Dockerfile` and the `target` in `apps/node/scripts/build.mjs` move to it together, in one change. The Docker image is the runtime operators get, so this is also the Node.js line Symbolon supports.

`engineStrict` is deliberate friction. A patch-level difference rarely matters, and the one time it does, the failure looks like a bug in the change under review rather than a difference in the runtime. It is set in `pnpm-workspace.yaml` because pnpm ignores `engine-strict` in `.npmrc`: with `engine-strict=true` there and an `engines` range the Node.js in use did not meet, `pnpm install` printed `Unsupported engine` and went on, on pnpm 11.7.0; with `engineStrict: true` in `pnpm-workspace.yaml` it stopped.

### Dependency installs

`pnpm-workspace.yaml` holds the pnpm settings that govern installs, locally and in CI alike:

- `blockExoticSubdeps: true` refuses a transitive dependency that resolves to a git repository or a tarball URL instead of the registry. A direct dependency's source is written in `package.json`, where a reviewer sees it; a transitive one would arrive through another package's manifest unseen.
- `trustPolicy: no-downgrade` refuses a version whose publish-time trust evidence, such as provenance or trusted publishing, is weaker than that of an earlier version of the same package. A release that drops its provenance is a common sign of a compromised publish.
- `allowBuilds` lists the only dependencies whose install scripts run: `esbuild` and `workerd`, which fetch their binaries on install. A dependency that needs a script gets an entry in the same change, with the reason.
- pnpm's default `minimumReleaseAge` refuses a version published less than a day ago, so a compromised release is usually caught and pulled before it reaches here. It is a hard gate in CI and in the Docker build: `pnpm install --frozen-lockfile` fails with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` when the lockfile names a younger version, as it did for `@codenhub/crypto` 0.1.0 on the day it was published. A change that needs a version sooner, such as a first-party codenhub release, adds it to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`, by exact version and with the reason, and the entry leaves once the version is a day old. A local `pnpm install` sometimes adds such an entry on its own; one nobody chose is not committed.

## Git hooks

[Contributing](../CONTRIBUTING.md#hooks) lists what each hook checks and why each does that much and no more. This section records what is particular to this stack.

`pre-commit` itself knows nothing of the stack: it finds the staged files, keeps partly staged ones out of the rewrite, and calls `profile_fix` and `profile_check` from `.githooks/profile.sh`, which run oxfmt, Prettier, and oxlint. oxfmt is handed every staged file and formats those it understands, so the hook covers the same files as `pnpm format:check`, YAML and the formats oxfmt gains later included, with no list of extensions to fall behind. A formatter for code in another language adds its commands to both functions and to the `format:fix` and `format:check` scripts, so the hook and the gate run the same formatter; when oxfmt also understands those files, they are listed in `ignorePatterns` in `.oxfmtrc.json`. The type checker and the tests belong to `pnpm verify`.

The hooks are wired by `core.hooksPath`, which the root `prepare` script sets on every install with `git config`. That is a local git setting rather than a tracked one, so a fresh clone runs no hooks until something sets it; doing it from `prepare` keeps a hook manager out of the dependency list. The setup step never fails an install: a tree without git, or without permission to write its config, reports and carries on.
