---
status: IMPLEMENTED
last_updated: 2026-12-15
scope: Running Symbolon: configuration, Docker, Cloudflare Workers, and backups.
---

# Operator guide

> Symbolon is pre-release. This guide covers what exists today and grows with each feature: setup, keys, mail and upgrades come with the features they configure.

## Configuration

Symbolon reads a few environment variables, the ones it needs before the database exists. Everything else will live in the database and be edited from the dashboard.

| Variable                   | Required | Meaning                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SYMBOLON_ISSUER`          | yes      | The public URL of the instance, such as `https://id.example.com`. It is the OIDC issuer, so changing it later breaks every app's configuration. It needs a host name: an IP address, such as `https://10.0.0.5`, is refused. A trailing slash is dropped; a path (such as `https://example.com/id`), query, fragment or credentials are refused, since Symbolon is served at the root of its host. |
| `SYMBOLON_SECRET`          | yes      | The master secret, at least 32 characters. See [the master secret](#the-master-secret).                                                                                                                                                                                                                                                                                                            |
| `SYMBOLON_DEV_MODE`        | no       | `true` allows an `http://` issuer, for local development only. Default `false`.                                                                                                                                                                                                                                                                                                                    |
| `SYMBOLON_DATABASE`        | no       | Node.js only. A SQLite file path, or a `postgres://` URL. Default `./data/symbolon.db`; the Docker image sets `/data/symbolon.db`.                                                                                                                                                                                                                                                                 |
| `SYMBOLON_PORT`            | no       | Node.js only. An integer from 1 to 65535. Default `3000`.                                                                                                                                                                                                                                                                                                                                          |
| `SYMBOLON_HOST`            | no       | Node.js only. The interface to listen on, an IP address or a host name. Default `127.0.0.1`; the Docker image sets `0.0.0.0`.                                                                                                                                                                                                                                                                      |
| `SYMBOLON_AUTO_MIGRATE`    | no       | Node.js only. `false` stops the server from migrating the database when it starts; see [upgrades](#upgrades). Default `true`.                                                                                                                                                                                                                                                                      |
| `SYMBOLON_TRUSTED_PROXIES` | no       | Node.js only. How many reverse proxies stand in front of the server, from 0 to 10; see [the client address](#the-client-address). Default `0`.                                                                                                                                                                                                                                                     |

Symbolon refuses to start with an `http://` issuer unless dev mode is on, or with any variable it cannot read, and the error names the variable, never its value.

### The master secret

Generate it once, keep it with your backups, and never commit it:

```sh
openssl rand -base64 32
```

It encrypts the data that must be recoverable, such as signing keys, TOTP secrets and the mail password or API key. Losing it makes that data unreadable: a restored database without its secret has to be set up again. Rotating it is not supported yet. Changing it also makes every recovery code fail, as a wrong code with nothing saying why, so each user who has them must get new ones.

## First run

A fresh instance has no accounts. When the Node.js server starts without an owner, it prints a one-time setup token to its console, after the line that says it is listening:

```text
Symbolon has no owner yet. Open https://id.example.com/setup within 60 minutes and enter this setup token: ...
```

With Docker, read it with `docker logs symbolon`. Open `/setup`, enter the token, and choose the owner's name, email and password, at least 12 characters. The owner is signed in at once.

The token works once, for an hour. Opening `/setup` or restarting the server once it has expired prints a new one; until then, use the one already printed. It stops working once an owner exists. Anyone who can read the console can claim the instance until then, so claim it before giving others access to the logs.

On Workers there is no startup: the first request to `/setup` creates the token and prints it to Workers Logs, which `wrangler.jsonc` turns on. Open `/setup`, then find the line in the Worker's logs in the Cloudflare dashboard, or run `pnpm --filter @symbolon/workers exec wrangler tail` from your checkout before opening `/setup` to see it there. A token is printed only when one is created, and anyone can open `/setup`, a crawler included, so the token may already be in the logs before you arrive. Workers Logs keeps console lines but not request URLs, whose query can hold a token.

The instance also generates its first signing key, encrypted with the master secret.

## Docker

The image runs as a non-root user, keeps its data in the `/data` volume, and has a health check on `/healthz`. It speaks plain HTTP inside the container: put a TLS-terminating reverse proxy in front of it, and set `SYMBOLON_ISSUER` to the public `https://` URL. Symbolon builds every URL from the issuer, never from the `Host` header the proxy forwards.

### The client address

Symbolon records the client's address in the audit log. Behind a reverse proxy, every request seems to come from the proxy, so set `SYMBOLON_TRUSTED_PROXIES` to the number of proxies in front of the server: `1` for a single Caddy, nginx or Traefik, `2` for a CDN in front of that. Symbolon then reads the client's address from `X-Forwarded-For`, that many entries from the right. Set it no higher than the real count: a client can write anything into the left of `X-Forwarded-For`, and a count too high reads what it wrote. Set it no lower either: left at `0` behind a proxy, every client seems to be the proxy, so the [limits](#brute-force-limits) on one client's attempts apply to everyone together, and a single attacker blocks sign-in for all. On Workers, the address comes from Cloudflare and needs no setting.

### HTTPS

Over HTTPS, every response carries `Strict-Transport-Security: max-age=63072000` without `includeSubDomains`, since the subdomains of the issuer's host are yours to decide. Add `includeSubDomains`, or a site-wide `Cross-Origin-Opener-Policy`, at the proxy if they suit your domain.

With `SYMBOLON_SECRET` set in your shell to the secret you [generated once](#the-master-secret), and the release you run in place of `0.1`:

```sh
docker run -d --name symbolon -p 127.0.0.1:3000:3000 \
  -e SYMBOLON_ISSUER=https://id.example.com \
  -e SYMBOLON_SECRET \
  -e SYMBOLON_TRUSTED_PROXIES=1 \
  -v symbolon-data:/data \
  ghcr.io/codenhub/symbolon:0.1
```

`-e SYMBOLON_SECRET` without a value passes the variable from your shell, so the secret stays off the command line. `SYMBOLON_TRUSTED_PROXIES=1` is for the single reverse proxy in front; set it to [your count](#the-client-address). Name a release rather than `latest`, so an upgrade, which may migrate the database, happens when you choose.

Compose files for SQLite and for PostgreSQL are in `deploy/compose/`; they take the release as `SYMBOLON_RELEASE`, and refuse to start without `SYMBOLON_TRUSTED_PROXIES`, so the count of proxies is never left at `0` by accident. With PostgreSQL, generate `POSTGRES_PASSWORD` with `openssl rand -hex 32`: the password is written into a database URL, where a character such as `@`, `/` or `:` would break it. Migrations run on every start, unless you [turn them off](#upgrades).

To build the image from a checkout, from the repository root:

```sh
docker build -f apps/node/Dockerfile -t symbolon .
```

### Several containers

Several containers can serve one instance behind a load balancer, with PostgreSQL: SQLite is one file on one host. Give every container the same `SYMBOLON_ISSUER`, `SYMBOLON_SECRET` and `SYMBOLON_DATABASE`, and set `SYMBOLON_TRUSTED_PROXIES` to the number of proxies in front of it, load balancer included: otherwise every client looks like the load balancer, and one client's wrong passwords lock everyone out. Sessions, sign-in limits and everything else live in the database, so any container answers any request, and no sticky sessions are needed.

- **The setup token** appears in the log of the container that served `/setup`. Read every container's log, or start one container until the owner exists.
- **A rotated signing key** reaches every container within a minute. It only starts signing a day later, so nothing waits on it.
- **Upgrades** migrate once, even when containers start together; to migrate as a separate step, see [upgrades](#upgrades).

## Cloudflare Workers

The Worker uses D1 for storage. From a checkout of a release tag:

```sh
pnpm install
pnpm --filter @symbolon/workers exec wrangler d1 create symbolon
```

Put the database id it prints in `apps/workers/wrangler.jsonc`, along with your `SYMBOLON_ISSUER` and its host as the custom domain in `routes`, then set the secret and deploy:

```sh
pnpm --filter @symbolon/workers exec wrangler secret put SYMBOLON_SECRET
pnpm --filter @symbolon/workers run deploy
```

The Worker needs a [Workers paid plan](https://developers.cloudflare.com/workers/platform/pricing/). Every sign-in, sign-up and password change runs Argon2id on a password, which takes about 50 to 75 ms of CPU time, and the Free plan stops a request after 10 ms with error 1102.

The Worker migrates D1 on the first request each instance serves. Every hour, the cron trigger in `wrangler.jsonc` deletes expired sessions, links and tokens; keep it, or D1 grows until its size limit stops every write, sign-in included. A container does the same on its own, on start and then hourly. It answers only on that custom domain: `workers_dev` and `preview_urls` are off, so no `*.workers.dev` name serves the same instance under another origin.

## Mail

Symbolon works without mail: an admin gives a new user the link to choose a password from the dashboard. Setting mail up lets users reset a forgotten password, confirm their address, and change it, and lets administrators and users send invitations.

Sign in as the owner, open **Settings**, and fill in **Mail**:

- **From:** the address emails come from. Your provider must let you send from it.
- **SMTP**, on Docker only: the host and port, and the security. **TLS** connects encrypted, usually on port 465; **STARTTLS** encrypts a plain connection, usually on port 587, and refuses a server that cannot. Give a user name and password if the server asks for them. Plain text is accepted only with `SYMBOLON_DEV_MODE=true`.
- **Resend**, on Docker or Workers: an API key allowed to send, from a domain verified in Resend.
- **Postmark**, on Docker or Workers: a server API token, from a sender signature or domain verified in Postmark. Emails go out on the `outbound` message stream.

The password or key is encrypted with the master secret and never shown again; leave the field empty to keep it. Save, then **Send a test email**: it goes to your own address, and a failure shows what went wrong, such as the server refusing the user name or the provider's status code.

Password reset links last an hour and email confirmation links a day. Changing the password or the email deletes the account's pending links, and disabling it deletes every one. A request for one shows the same page whether or not the address has an account, and the email goes out just after; a send that fails is logged as `password_reset_failed`, `email_confirmation_failed`, `email_change_failed`, `email_changed_notice_failed`, `sign_up_failed` or `invitation_failed`, with the reason and no address.

## Registration

A new instance is closed: only administrators add users. To let others in, sign in as the owner, open **Settings**, and choose **Who can create an account**:

- **Only administrators add and invite users**, the default.
- **Signed-in users can invite others.** The account page gets an **Invite someone** button. Invited accounts start with no roles.
- **Anyone can sign up.** The sign-in page gets a **Create an account** link. Each address is confirmed by email before its account exists, so this needs [mail](#mail).

With mail set up, **Users → Invite a user** emails a link that works for a week, with the roles you choose. The newest invitations waiting to be used are listed under the users, where they can be revoked. An invitation stops working if its sender is disabled, and is deleted with its sender, and gives only the roles its sender can still grant. Without mail, **Add a user** creates the account and shows a link to hand over.

Apps may grant rights by role name, so only an owner changes their own roles or renames a role they hold: for anyone else, another admin does.

## Branding

Pages show the name "Symbolon" in black and white until you change it in **Settings → Branding**:

- **Name**, up to 60 characters, in the header and the browser tab.
- **Accent color**, such as `#0f766e`, for buttons and links. Any color works: Symbolon picks the text color on it and the shades of it for text, so everything stays readable.
- **Logo**, a PNG, JPEG or WebP image of up to 100 KB, shown next to the name. SVG is not accepted.

Emails still name the instance by its domain.

## Appearance

In **Settings → Appearance**, choose the default theme (System, Light or Dark), contrast (System, Standard or More), and motion (System, Full, Reduced or None). Each starts at **System** and follows the device's preference. **Reduced** keeps fades and removes movement. **None** also turns off fades.

Visitors use these defaults. Signed-in users can choose any of the same options in **Your account → Appearance**. Each preference starts at **Instance default**, which follows the administrator's choice. Pick **System** to follow the device even if the administrator chose a fixed value. The account remembers these choices across devices, and pages apply them before they appear, with or without JavaScript.

## Sessions

A session ends after 7 days without use or 30 days after sign-in, whichever comes first. To change either, open **Settings → Sessions**: the time without use goes from 15 minutes to 30 days, and the total length from 1 hour to 90 days, never shorter than the time without use.

A shorter time applies at once: every open session already past it ends at its next request, so after an incident it cuts off old sessions without waiting. To end one user's sessions, choose **End every session** on their page under **Users**. A longer total length applies only from the next sign-in.

By default, a browser can be signed in to up to 10 accounts at once, each with its own session, and users switch between them from the account menu. **Settings → Sessions** sets the limit from 1 to 20; 1 keeps one account per browser. A lower limit applies at the next sign-in: a browser already past it keeps its accounts until they sign out.

## Brute-force limits

Symbolon limits guessing and email abuse on its own, in the database, so the limits hold across every container sharing it:

- **Sign-in** is refused for a while after 10 wrong passwords for one address from one network in 15 minutes, 50 from one network in 15 minutes, or 100 for one address from anywhere in an hour. From the fourth wrong password, each answer waits one to eight seconds. The right password clears the first count. A browser that signed in to the address in the last 400 days is not held to the third limit, so an attacker guessing a user's password cannot keep that user out.
- **Emails** a visitor or a user asks for, such as a reset link: at most 3 an hour to one address and 20 an hour from one network. Past that, nothing is sent, and the page looks the same.
- **Invitations:** 10 a day from a user's account page, 100 a day from the dashboard.
- **The token endpoint** answers `429` for the rest of the minute after 60 failed requests from one network.

A network is one IPv4 address or one IPv6 /64. Each limit reached shows once in the audit log as `rate_limit.reached`.

## Outbound requests

Symbolon makes two kinds of request of its own. It sends email through the server or provider set up under [Mail](#mail), each attempt waiting at most ten seconds. And when a user signs out, it tells each app the user signed in to during that session, at the back-channel logout URI an admin registered for the app. Each request waits at most five seconds. Allow the instance to reach those URIs; a request that fails is logged as `backchannel_logout_failed` and the user is still signed out.

## Upgrades

A new release may migrate the database. By default the Node.js server applies pending migrations when it starts, holding a lock so that several instances starting together migrate once. To migrate as a separate step instead, such as before starting several instances of a new version, set `SYMBOLON_AUTO_MIGRATE=false` on the servers and run the new release's migration once:

```sh
docker run --rm -v symbolon-data:/data ghcr.io/codenhub/symbolon:0.1 node main.js migrate
```

It reads only `SYMBOLON_DATABASE`: with PostgreSQL, pass it with `-e SYMBOLON_DATABASE` instead of the volume. With one of the compose files, run it through compose instead, with the same file and variables as `up`, so that it finds the project's volume and, for PostgreSQL, its database. Compose prefixes the names of both with the project, so `docker run` finds neither:

```sh
docker compose -f deploy/compose/sqlite.yml run --rm symbolon node main.js migrate
```

A server started with `SYMBOLON_AUTO_MIGRATE=false` on a database that is behind its release fails on the first request that needs a missing table, so migrate before starting it. The Worker always migrates on its first request. While instances of the previous release still run against the migrated database, the invitations they send are stored without their sender, so the account an invitation creates gets no roles: send invitations once every instance runs the new release.

Take a [backup](#backups) before upgrading: migrations only move forward.

## Moving between Docker and Workers

Both runtimes hash passwords with the same Argon2id and check each other's hashes, so a database moved from Docker to Workers, or back, keeps its accounts and their passwords.

## Backups

| Store      | How                                                                                                                                                                              |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQLite     | Stop the container and copy the `/data` volume, or take a [live backup](#a-live-sqlite-backup) while it runs. Copying the file alone while running can miss the write-ahead log. |
| PostgreSQL | `pg_dump`.                                                                                                                                                                       |
| D1         | `wrangler d1 export symbolon --remote --output backup.sql`, or D1's Time Travel.                                                                                                 |

A backup is only restorable together with the `SYMBOLON_SECRET` it was written under.

A backup keeps the accounts deleted after it was taken, and their IP addresses in the audit log; restoring one brings them back. Users delete their own accounts from the account page, so keep backups only as long as you need them.

### A live SQLite backup

The image has no `sqlite3`, but its Node.js has SQLite built in. With the container named `symbolon`, as in [the `docker run` example](#docker), this writes a consistent copy, write-ahead log included, next to the database, then copies it out and removes it from the volume:

```sh
docker exec symbolon node -e 'const { DatabaseSync, backup } = require("node:sqlite"); const db = new DatabaseSync("/data/symbolon.db", { readOnly: true }); backup(db, "/data/backup.db").then(() => db.close());'
docker cp symbolon:/data/backup.db ./symbolon-backup.db
docker exec symbolon rm /data/backup.db
```

With compose, use `docker compose -f deploy/compose/sqlite.yml exec symbolon` in place of `docker exec symbolon`, and `docker compose -f deploy/compose/sqlite.yml cp` in place of `docker cp`. When the first command exits with an error, the backup failed: do not copy the file. Opening the database read-only makes a wrong path fail too, instead of backing up a new, empty database.
