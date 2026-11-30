import type { SendSmtp } from "@symbolon/core";
import { createTransport } from "nodemailer";

/** How long the server has to answer each step, in milliseconds. */
const TIMEOUT_MS = 10_000;

// What nodemailer's error codes mean, for the admin who tests the settings. Its messages are not shown: they
// can quote the server's answer, which may repeat what was sent.
const REASONS: Readonly<Record<string, string>> = {
  EAUTH: "it refused the user name or password",
  ECONNECTION: "it could not be reached",
  EDNS: "its host name was not found",
  ESOCKET: "the connection failed",
  ETIMEDOUT: "it did not answer in time",
  ETLS: "the TLS connection failed",
  EENVELOPE: "it refused the sender or the recipient",
  EMESSAGE: "it refused the message",
  EPROTOCOL: "it answered something unexpected",
};

function describe(error: unknown): string {
  const { code, responseCode } = (typeof error === "object" && error !== null ? error : {}) as {
    code?: unknown;
    responseCode?: unknown;
  };
  const reason = (typeof code === "string" ? REASONS[code] : undefined) ?? "the message was not sent";
  const detail = [
    typeof code === "string" ? code : undefined,
    typeof responseCode === "number" ? responseCode : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" ");
  return detail === "" ? reason : `${reason} (${detail})`;
}

/**
 * Sends one email through an SMTP server with nodemailer, on a connection opened for it and closed after.
 * Symbolon sends a few emails an hour, so a connection pool would only hold a server's connection open.
 *
 * @throws {Error} When the message was not sent; the message names nodemailer's error code and the server's
 *   reply code, never the server's text or a secret.
 */
export const sendSmtp: SendSmtp = async (server, message) => {
  const transport = createTransport({
    host: server.host,
    port: server.port,
    secure: server.security === "tls",
    // `starttls` refuses a server that does not offer it, instead of falling back to the clear.
    requireTLS: server.security === "starttls",
    ignoreTLS: server.security === "none",
    auth: server.username === undefined ? undefined : { user: server.username, pass: server.password ?? "" },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
    // The message is built from templates and never names a file or a URL to attach.
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  try {
    await transport.sendMail({
      from: message.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  } catch (error) {
    throw new Error(describe(error));
  } finally {
    transport.close();
  }
};
