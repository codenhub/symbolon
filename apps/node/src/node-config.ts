import {
  coerceNumber,
  formatIssue,
  formatPath,
  hostname,
  ip,
  object,
  oneOf,
  optional,
  string,
  union,
} from "@codenhub/validation";
import { ConfigError } from "@symbolon/core";

/** The settings only the Node.js server reads, on top of the core {@link Config}. */
export interface NodeConfig {
  /** The TCP port to listen on. */
  readonly port: number;
  /** The interface to listen on: an IP address or a host name. */
  readonly host: string;
  /** A SQLite file path or a `postgres://` URL, or `undefined` for the default SQLite file. */
  readonly database?: string | undefined;
  /** Whether the server applies pending migrations when it starts. When `false`, `node main.js migrate` does. */
  readonly autoMigrate: boolean;
  /**
   * How many reverse proxies in front of the server append to `X-Forwarded-For`. 0, the default, ignores the
   * header and takes the socket's address: a client can write any `X-Forwarded-For` it likes.
   */
  readonly trustedProxies: number;
}

const ENV_NAMES = {
  port: "SYMBOLON_PORT",
  host: "SYMBOLON_HOST",
  database: "SYMBOLON_DATABASE",
  autoMigrate: "SYMBOLON_AUTO_MIGRATE",
  trustedProxies: "SYMBOLON_TRUSTED_PROXIES",
} as const;

// Loopback unless told otherwise: a dev instance is not reachable from the network by accident. The Docker
// image sets SYMBOLON_HOST=0.0.0.0.
const schema = object({
  port: optional(coerceNumber({ int: true, min: 1, max: 65535 }), 3000),
  host: optional(union([ip(), hostname()]), "127.0.0.1"),
  database: optional(string({ max: 4096 })),
  autoMigrate: optional(oneOf(["true", "false"]), "true"),
  trustedProxies: optional(coerceNumber({ int: true, min: 0, max: 10 }), 0),
});

/**
 * Reads the {@link NodeConfig} from environment variables.
 *
 * @param env - The variables, usually `process.env`.
 * @returns The configuration, with the defaults filled in.
 * @throws {ConfigError} When a variable is invalid. The message names the variables, never their values: a
 *   PostgreSQL URL holds its password.
 */
export function loadNodeConfig(env: Readonly<Record<string, string | undefined>>): NodeConfig {
  const result = schema({
    port: env[ENV_NAMES.port],
    host: env[ENV_NAMES.host],
    database: env[ENV_NAMES.database],
    autoMigrate: env[ENV_NAMES.autoMigrate],
    trustedProxies: env[ENV_NAMES.trustedProxies],
  });
  if (!result.ok) {
    throw new ConfigError(
      result.error.issues.map((issue) => {
        const field = formatPath(issue.path) as keyof typeof ENV_NAMES;
        return `${ENV_NAMES[field] ?? field}: ${formatIssue(issue)}`;
      }),
    );
  }
  const { autoMigrate, ...rest } = result.value;
  return { ...rest, autoMigrate: autoMigrate === "true" };
}
