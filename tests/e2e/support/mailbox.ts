import { once } from "node:events";
import { createServer, type Server, type Socket } from "node:net";

/** One message as the SMTP server received it: the raw headers and body, after the DATA command. */
export interface Mail {
  readonly to: string;
  readonly data: string;
}

/**
 * A local SMTP server that keeps every message it is sent, so a test can open the link in it. It speaks just
 * enough SMTP for one client without TLS or sign-in, which Symbolon allows in dev mode only.
 */
export class Mailbox {
  readonly #messages: Mail[] = [];
  readonly #waiters = new Set<() => void>();
  readonly #server: Server;

  private constructor(server: Server) {
    this.#server = server;
  }

  static async start(): Promise<Mailbox> {
    const server = createServer();
    const mailbox = new Mailbox(server);
    server.on("connection", (socket) => mailbox.#serve(socket));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return mailbox;
  }

  get port(): number {
    const address = this.#server.address();
    if (address === null || typeof address === "string") {
      throw new Error("The mailbox is not listening");
    }
    return address.port;
  }

  async stop(): Promise<void> {
    this.#server.close();
    await once(this.#server, "close");
  }

  /**
   * Waits for a message to an address whose body matches, and returns the first link to the instance in it.
   *
   * @param to - The recipient.
   * @param origin - The instance's origin; the link must start with it.
   */
  async linkTo(to: string, origin: string): Promise<string> {
    const pattern = new RegExp(`${origin.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}/[^\\s"<>]+`);
    for (;;) {
      for (const message of this.#messages) {
        const link = message.to === to ? pattern.exec(decode(message.data))?.[0] : undefined;
        if (link !== undefined) {
          return link.replaceAll("&amp;", "&");
        }
      }
      // oxlint-disable-next-line no-await-in-loop -- waits for the next message, then looks again.
      await new Promise<void>((resolve) => this.#waiters.add(resolve));
    }
  }

  #serve(socket: Socket): void {
    socket.setEncoding("utf8");
    let buffer = "";
    let to = "";
    let data: string | undefined;
    socket.write("220 mailbox\r\n");
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      for (;;) {
        if (data !== undefined) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end === -1) {
            return;
          }
          data += buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          this.#messages.push({ to, data });
          data = undefined;
          socket.write("250 OK\r\n");
          for (const wake of this.#waiters) {
            wake();
          }
          this.#waiters.clear();
          continue;
        }
        const newline = buffer.indexOf("\r\n");
        if (newline === -1) {
          return;
        }
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 2);
        const command = line.slice(0, 4).toUpperCase();
        if (command === "RCPT") {
          to = /<([^>]*)>/.exec(line)?.[1] ?? "";
        }
        if (command === "DATA") {
          data = "";
          socket.write("354 Go ahead\r\n");
        } else if (command === "QUIT") {
          socket.end("221 Bye\r\n");
        } else {
          socket.write("250 OK\r\n");
        }
      }
    });
  }
}

// Undoes quoted-printable, which nodemailer uses for long lines: a soft line break, then each =XX escape.
function decode(data: string): string {
  return data
    .replaceAll("=\r\n", "")
    .replaceAll(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)));
}
