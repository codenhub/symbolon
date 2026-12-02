// What Symbolon sends by mail, and the port a runtime implements to send it over SMTP. Mail sent through an
// HTTP API needs only `fetch`, which every runtime has, so it is the server's own (docs/architecture.md, "Mail").

/** One email. Every address has been validated, and no field holds a line break a header could be split on. */
export interface MailMessage {
  /** The sender's address, as the operator configured it. */
  readonly from: string;
  /** The one recipient. */
  readonly to: string;
  /** The subject, one line. */
  readonly subject: string;
  /** The plain-text body. */
  readonly text: string;
  /** The HTML body, built from escaped templates. */
  readonly html: string;
}

/** How a connection to the SMTP server is protected. */
export type SmtpSecurity = "tls" | "starttls" | "none";

/** Where and how to reach an SMTP server. */
export interface SmtpServer {
  /** Its host name. */
  readonly host: string;
  /** Its port: usually 465 for `tls` and 587 for `starttls`. */
  readonly port: number;
  /**
   * `tls` connects over TLS from the start; `starttls` upgrades the connection and refuses a server that cannot;
   * `none` sends in the clear, which only `SYMBOLON_DEV_MODE` allows, for a local test server.
   */
  readonly security: SmtpSecurity;
  /** The user name to sign in with, or `undefined` for a server that takes mail without signing in. */
  readonly username?: string | undefined;
  /** The password to sign in with. */
  readonly password?: string | undefined;
}

/**
 * Sends one email through an SMTP server. Implemented by runtimes that can open TCP connections: Node.js.
 *
 * @throws {Error} When the server refuses the message or cannot be reached. The error names no secret.
 */
export type SendSmtp = (server: SmtpServer, message: MailMessage) => Promise<void>;
