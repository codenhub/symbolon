---
status: IMPLEMENTED
last_updated: 2026-12-17
scope: The CI workflow, the shared setup action, action pinning, releases, website deploys, the Claude review, dependency updates, and branch protection.
---

# Continuous integration

`.github/workflows/ci.yml` verifies every pull request, every merge-queue check, and every push to `main`. It runs the same gate a contributor runs locally, `pnpm verify`, plus the checks that need more than a laptop has: a PostgreSQL service, real browsers and the Docker image. A green run means the gate passed rather than that some CI-only approximation of it did. [Workspace](workspace.md) says what each check guarantees.

## Toolchain

Local and CI runs resolve the same versions, each declared once, and CI reads those same declarations rather than repeating a version. A version is raised in one place, and a machine that cannot satisfy it is told at install time instead of failing later in a way nobody can reproduce. [Workspace](workspace.md#toolchain) lists where each version is declared.

The composite action `.github/actions/setup` sets up the toolchain and installs from the lockfile, so every job that needs the project sets it up the same way. A lockfile that disagrees with the manifests fails the install rather than being rewritten in CI.

## Pull requests and `main`: `.github/workflows/ci.yml`

Every job runs on every pull request, every merge-queue check, and every push to `main`. The workspace is small enough that a full run is a few minutes, so there is no changed-package selection to get wrong.

| Job                | Checks                                                                                                                                                                                                                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Verify`           | `pnpm verify`, with a PostgreSQL 17 service so the PostgreSQL conformance tests run instead of skipping; with `CI` set and no server configured, they fail instead. This covers SQLite, D1 and the Worker in workerd, and every build. Then the `Working tree is clean` step. |
| `End-to-end (...)` | The Playwright suites, one job per engine, in the Playwright image of the version the lockfile pins.                                                                                                                                                                          |
| `End-to-end`       | Passes only when every engine job did. This is the check a branch rule requires, since the matrix reports one check per engine.                                                                                                                                               |
| `Docker image`     | Checks that the Dockerfile's `NODE_VERSION` matches `.nvmrc`, builds the image for one architecture, and checks that it runs as non-root, refuses a plain-HTTP issuer within 30 seconds, becomes healthy on its own health check, and writes its database to the volume.      |

Wrangler's telemetry is turned off for the whole workflow (`WRANGLER_SEND_METRICS=false`), as [invariant 11](specs/invariants.md#11-free-forever) asks of anything that runs on Symbolon's behalf.

By default there is no change-based selection: every run checks the whole workspace. A check that skips part of the workspace on a pull request lets that part reach `main` unverified, and a selection has to be maintained and can be wrong in ways a green run hides. If the full run grows too slow to wait for, add selection then, under three rules:

- **The whole workspace is checked before the merge lands.** A merge queue does that: it runs the full check on the merge result and drops a pull request that fails it. A push run on `main` only reports afterwards, once the failure is already there. Without a queue, the pull requests of codenhub/codenhub, the monorepo this rule comes from, went green on their own packages while 3 of 30 merges on 2026-11-03 failed on `main`, in packages those pull requests never touched ([codenhub/codenhub@702af904](https://github.com/codenhub/codenhub/commit/702af904)).
- **A change to `.github/` runs everything.** A workflow or the setup action belongs to no package, so a selection by changed package selects nothing, and the run passes without exercising the change it was opened for ([codenhub/codenhub@3d9bfe8a](https://github.com/codenhub/codenhub/commit/3d9bfe8a)).
- **The run asserts the ref it compares against.** A selection that compares against the base branch needs that ref in the checkout (`fetch-depth: 0`), and the job checks the ref exists before selecting: a tool that falls back to working-tree changes when the ref is missing would, in CI, check nothing and report success.

`Working tree is clean` fails when a check has left a tracked or untracked file changed. A check that writes has changed what it was checking, so it is reported rather than passing.

Runs for the same pull request cancel each other, because only the newest push is worth a verdict. A merge-queue run or a push to `main` is never cancelled to make way for a newer one: each is the authoritative check of a commit, so each is grouped by its commit rather than its branch. Grouping by branch would not hold that: a concurrency group holds one running and one pending run, and GitHub cancels the pending one when a third arrives, whatever `cancel-in-progress` says, so three quick pushes to `main` would leave the second without a verdict. The cost is that runs on `main` can run in parallel. The `merge_group` trigger never fires in a repository without a merge queue; if Symbolon requires one, it removes the `push` trigger, since the queue lands the exact commit it checked. The workflow's token is read-only (`permissions: contents: read`); a job that needs more asks for it on that job alone.

## Changing the workflow

Prefer adding a check to the gate over adding a step to the workflow. A step only CI can run is a step nobody can reproduce before pushing, and that is how CI turns into a second build system. The jobs above are the exceptions, each for something a laptop cannot be assumed to have, and each is documented here.

### Pinning third-party actions

Every action from another repository is referenced by full commit SHA, with the release it corresponds to in a trailing comment:

```yaml
uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
```

A tag is a mutable pointer. `@v7` resolves to whatever its owner last pointed it at, so a compromised or simply retagged release changes what runs here without any change landing in this repository. A SHA cannot move, which turns an action upgrade into a reviewable diff. The comment carries the human-readable version, because a bare SHA says nothing about how far behind it is.

The rule is all or nothing on purpose. Pinning some actions and not others is worse than pinning none: a reader cannot tell a reference that was reviewed from one that was missed. Adding an action means resolving its SHA in the same change. The repository's Actions settings can enforce the rule, refusing any workflow that references another repository's action by anything but a full SHA; that setting is dashboard state, so turn it on when the repository is created.

`./.github/actions/setup` is deliberately not pinned. It is a path in this repository, already versioned by the commit under test.

For a hand upgrade, resolve the new SHA with `gh` and update the comment alongside it:

```sh
gh api repos/actions/checkout/commits/v7.0.1 --jq .sha
```

## Releases: `.github/workflows/release.yml`

A tag `v<version>` on a commit of `main` publishes the image to `ghcr.io/<owner>/symbolon` for `linux/amd64` and `linux/arm64`, tagged with the version, the minor line (`0.1`) and, for a version without a pre-release suffix, `latest`. The image carries an SBOM and build provenance. The workflow refuses a tag on a commit `main` has not reached, since anyone who can push a tag can push it on any commit; a tag on a commit whose `ci.yml` run on `main`, or merge-queue run, has not succeeded, since a merge can land while a check on `main` fails or is still running; and a tag that does not match `version` in the root `package.json`. A tag pushed before that run finishes fails the release, and re-running the release once it has passed publishes it. The `linux/arm64` image is built but never run in CI.

Once the image is published, the workflow opens a draft GitHub Release for the tag, listing the merged pull requests. Release notes live there, not in a file in the repository: the maintainer writes what operators need to know, such as a migration or a changed variable, and publishes it. The job that creates it is the only one with `contents: write`.

A package GitHub creates on the first push to the registry is private, so nobody outside the organization can pull the image until the maintainer makes it public in the package's settings, once. No workflow can do that with its token.

The Workers template is not published: an operator deploys it from a checkout of the tag, as [the operator guide](guides/operator.md#cloudflare-workers) describes.

## Website deploys: `.github/workflows/deploy-www.yml`

The workflow deploys `symbolon.id`, the `symbolon-www` Worker [the website spec](specs/website.md#delivery) describes, when a maintainer runs it, from the Actions tab or with `gh workflow run deploy-www.yml`. Nothing deploys on a merge: `main` is where finished work collects, and putting it in front of visitors is a decision of its own, such as waiting for the release a page describes. The run first checks that CI passed on `main` for the commit, as a release does, then builds the site and uploads it with `wrangler deploy`. It does not run `pnpm verify` again: CI already ran it on that commit, and on CI its PostgreSQL tests need the service `ci.yml` starts. A run started before CI finishes fails, and re-running it once CI has passed deploys. The Worker version is tagged with the commit's first 12 characters and its message links the run, so `wrangler deployments list` and the dashboard say what each deploy shipped.

The job runs in the `production` environment, which accepts runs from `main` only: a run started from another branch fails before it can read the token. The environment holds two values:

| Name                    | Kind     | Value                                                                                          |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | Secret   | A Cloudflare API token with Account, Workers Scripts, Edit, for the account that owns the site |
| `CLOUDFLARE_ACCOUNT_ID` | Variable | That account's ID, from `wrangler whoami`                                                      |

Anyone with write access to the repository can start a deploy. Replace the token at once if a run's log ever shows it, and revoke it in Cloudflare when the workflow is removed.

`wrangler deploy --strict` refuses to upload when a Worker setting was changed in the Cloudflare dashboard since the last deploy, rather than overwriting it. The fix is to move that setting into `apps/www/wrangler.jsonc` and run the deploy again, so the configuration lives in one place. The zone settings the spec lists as outside this repository, the `www` redirect rule and "Always Use HTTPS", are not Worker settings, and a deploy leaves them alone.

Deploys run one at a time, and a running one is never cancelled. To roll back, re-run the jobs of an earlier successful run: a re-run deploys the commit that run was started on. `wrangler rollback` in `apps/www` does the same from a terminal, without a build. `pnpm --filter @symbolon/www run deploy` still deploys from a checkout, for when the workflow cannot run; its version carries no commit.

Rejected: deploying on every merge, which would ship a page before the release it describes; and Cloudflare Workers Builds, which `codenhub/codenhub` deploys with through a deploy hook. A hook always builds the head of `main`, so a deploy cannot check CI first or ship a chosen commit, and the build runs on settings in the Cloudflare dashboard rather than in this repository.

## Dependency updates

`.github/dependabot.yml` proposes weekly updates for the GitHub Actions, including the composite actions under `.github/actions/`, and the npm dependencies, with the `@codenhub/*` packages in a group of their own because their updates often need code changes here. It moves an action's SHA and its version comment together, so a pin and its label cannot drift apart. npm updates arrive as catalog changes in `pnpm-workspace.yaml`, with the lockfile, as [Workspace](workspace.md#versions) describes. Every update pull request is labelled `type:chore`.

The groups take minor and patch updates only, so a week brings at most one pull request per group: `codenhub` and `toolchain` for npm, and `actions` for each listed directory, since Dependabot groups each directory on its own. Two pull requests for the actions in one week, or two for npm, is the configuration working, not a duplicate. A major update, such as Vitest 4 to 5, arrives as a pull request of its own: it is a decision that may need code changes, and inside a group it would hold the routine updates back until it is dealt with.

A dependency held back for a known breakage gets an `ignore` entry with the reason and the condition for removing it.

The Docker base image is left out. Its tag is `node:${NODE_VERSION}-alpine`, and `NODE_VERSION` moves by hand with `.nvmrc`, which the `Docker image` job checks it matches ([workspace](workspace.md#toolchain)). A Node.js patch release is therefore picked up by raising `.nvmrc` and the Dockerfile together.

Renovate does the same job, and was rejected: it runs as a GitHub App with a configuration of its own, while Dependabot is built into GitHub and already raises the repository's security updates.

## Branch protection

The workflow reports; it does not block on its own. What blocks is a branch protection rule or a ruleset on `main`, repository settings no file here can enforce. A ruleset does the same job with more control, and either works if nobody can bypass it. The recommended configuration:

| Setting                | Value                                                                  |
| ---------------------- | ---------------------------------------------------------------------- |
| Required status checks | `Verify`, `End-to-end` and `Docker image`, from the GitHub Actions app |
| Pull request required  | Yes                                                                    |
| Enforced for admins    | Yes, with no bypass actors                                             |
| Force pushes, deletion | Refused                                                                |

Binding the checks to the GitHub Actions app stops any other integration from reporting a passing check under the same name. Admin enforcement is what makes the rest hold: without it, a maintainer's direct push to `main` is stopped only by the `pre-push` hook, which `--no-verify` skips.

Turn on "Automatically delete head branches" in the repository's general settings too; it is available on every plan. Deleting a merged branch is what makes GitHub retarget a pull request built on it to that branch's own base. With the branch left behind, the next pull request merges into it and never reaches `main`.

## Claude review: `.github/workflows/claude-review.yml`

`.github/workflows/claude-review.yml` answers an `@claude` mention on a pull request, such as `@claude review`, through `anthropics/claude-code-action`, one of the on-demand reviewers [Contributing](../CONTRIBUTING.md#ai-review) lists. A comment that mentions it starts a run, so does a second mention after new pushes; any other comment starts a job that its condition skips at once. Each run spends the maintainer's Claude subscription, and the action is the gate: it ignores a mention from anyone without write access to the repository, and from bots, since `allowed_non_write_users` and `allowed_bots` are left unset. The job's condition also skips a comment from anyone who is not an owner, member, or collaborator before the job joins its per-pull-request queue: a queue holds one pending run and a newer one replaces it, so a mention the action would reject could otherwise discard a maintainer's queued review. Rejected: a label as the trigger. Adding one takes triage access, a gate no stronger in practice, and a label cannot carry instructions, such as what to focus on, nor ask again without being removed first.

A comment run holds the secret whatever branch it reads, so its first step stops on a pull request from a fork, whose text could steer Claude toward the token. One worth a review is pushed to a branch here first. CodeQL reports the checkout of the pull request's head below as untrusted code in a privileged run (`actions/untrusted-checkout`, `actions/untrusted-checkout-toctou`); the alerts are dismissed as won't fix. Only a commenter with write access starts a run, a branch here can only be pushed by someone who already has it, nothing in the run executes the checkout, and the action restores `.claude/` and `.mcp.json` from a trusted branch before Claude reads them.

The job comments as the Claude GitHub App, which the action reaches through the run's OIDC token (`id-token: write`); the app is installed on the repository. It reads the repository and writes only comments. Claude may read files and run `gh pr view`, `gh pr diff`, and `gh pr comment`, and Claude Code also runs read-only commands, such as `cat`, `head`, and `grep`, that the list leaves out. `--permission-mode default` keeps it from running anything else, where the action's default, auto mode, may run a tool the list leaves out.

The workflow passes a `prompt`, which runs the action in agent mode rather than the tag mode a bare mention gets. Tag mode posts a progress comment that Claude fills in as it works, with a checklist and an account of what it read, so a review read like a reply in a conversation; it also grants its own `git add`, `commit`, `push`, and `rm` wrappers, which push with the Claude GitHub App's token whatever the job's `contents: read` says. Agent mode posts only what the prompt asks for: one inline comment per finding and one summary comment of a fixed shape, a line with the head commit and the count, then one line per finding. The action checks the commenter's write access in either mode. `--disallowedTools` still denies file edits and those git commands, in case a later version of the action grants them here too. The checkout is the pull request's head, since a comment run otherwise checks out the default branch. Claude can read the Claude GitHub App's token during a run, as the action's `docs/security.md` describes: it is in Claude's environment, where `gh` needs it, and the action also writes it into the `origin` URL in `.git/config`, whatever `use_commit_signing` says, a file Claude's read-only commands reach. The token stops working when the run ends. The repository is public, so anyone can leave a comment, and a comment Claude reads through `gh pr view` could ask it to repeat the token in its review; what keeps that unlikely is that the prompt tells Claude to read only the diff, the description, and the request, never the pull request's comments, and never to print a token. Those are instructions Claude usually follows, not a guarantee. The checkout saves no token of its own (`persist-credentials: false`). Rejected: denying reads of `.git` tool by tool, since any read-only command left off the list gets past it. The mention's text reaches Claude through an environment variable, so a mention can add a focus, as in `@claude review, focus on the cache`. It is the only comment Claude reads, so context the review needs from the conversation, such as a decision reached in a thread, goes in the mention itself.

It holds one secret, `CLAUDE_CODE_OAUTH_TOKEN`, made with `claude setup-token` while signed in to the Claude account the reviews should be billed to; which account installed the GitHub App does not matter. It can spend a paid allowance: replace it at once if a run's log ever shows it, and revoke it from the Claude account when the workflow is removed. It is not a required check: a review is asked for, never awaited.
