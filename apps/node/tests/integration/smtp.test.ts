import { once } from "node:events";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";

import type { MailMessage } from "@symbolon/core";
import { afterEach, describe, expect, it } from "vitest";

import { sendSmtp } from "../../src/smtp";

// Test values, never real credentials.
const PASSWORD = "smtp-test-password";
const MESSAGE: MailMessage = {
  from: "id@example.com",
  to: "member@example.com",
  subject: "Réinitialiser le mot de passe",
  text: "Choose a new password:\nhttps://id.example.com/password?token=abc",
  html: "<p>Choose a new password</p>",
};

interface FakeServer {
  readonly port: number;
  /** Every command the client sent, in order, with the message's data as one entry. */
  readonly received: string[];
}

let servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  servers = [];
});

/**
 * A plain-text SMTP server that accepts everything it is sent, offering only the extensions given, and refusing
 * to sign in when `refuseAuth` is set.
 */
async function fakeServer(options: { extensions?: readonly string[]; refuseAuth?: boolean } = {}): Promise<FakeServer> {
  const received: string[] = [];
  const server = createServer((socket: Socket) => {
    let buffer = "";
    let inData = false;
    const reply = (line: string): void => {
      socket.write(`${line}\r\n`);
    };
    reply("220 fake ESMTP");
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        if (inData) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end === -1) {
            return;
          }
          received.push(buffer.slice(0, end));
          buffer = buffer.slice(end + 5);
          inData = false;
          reply("250 queued");
          continue;
        }
        const end = buffer.indexOf("\r\n");
        if (end === -1) {
          return;
        }
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        received.push(line);
        const verb = line.split(" ")[0]?.toUpperCase();
        if (verb === "EHLO") {
          const lines = ["fake", ...(options.extensions ?? [])];
          lines.forEach((text, index) => reply(`250${index === lines.length - 1 ? " " : "-"}${text}`));
        } else if (verb === "STARTTLS") {
          reply("454 TLS not available");
        } else if (verb === "AUTH") {
          reply(options.refuseAuth === true ? "535 5.7.8 authentication failed" : "235 accepted");
        } else if (verb === "DATA") {
          inData = true;
          reply("354 go ahead");
        } else if (verb === "QUIT") {
          reply("221 bye");
          socket.end();
        } else {
          reply("250 ok");
        }
      }
    });
  });
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { port: (server.address() as AddressInfo).port, received };
}

describe("sendSmtp", () => {
  it("shouldDeliverTheMessageWithBothBodies", async () => {
    const server = await fakeServer();

    await sendSmtp({ host: "127.0.0.1", port: server.port, security: "none" }, MESSAGE);

    expect(server.received).toEqual(
      expect.arrayContaining(["MAIL FROM:<id@example.com>", "RCPT TO:<member@example.com>"]),
    );
    const data = server.received.find((entry) => entry.includes("Subject:")) ?? "";
    expect(data).toContain("Subject: =?UTF-8?");
    expect(data).toContain("text/plain");
    expect(data).toContain("text/html");
  });

  it("shouldSignInWhenGivenAUserName", async () => {
    const server = await fakeServer({ extensions: ["AUTH PLAIN"] });

    await sendSmtp(
      { host: "127.0.0.1", port: server.port, security: "none", username: "symbolon", password: PASSWORD },
      MESSAGE,
    );

    const auth = server.received.find((line) => line.startsWith("AUTH PLAIN")) ?? "";
    const decoded = Buffer.from(auth.split(" ")[2] ?? "", "base64").toString("utf8");
    expect(decoded).toBe(`\u0000symbolon\u0000${PASSWORD}`);
  });

  it("shouldNameTheRefusalWithoutTheSecret_I2", async () => {
    const server = await fakeServer({ extensions: ["AUTH PLAIN"], refuseAuth: true });

    const sending = sendSmtp(
      { host: "127.0.0.1", port: server.port, security: "none", username: "symbolon", password: PASSWORD },
      MESSAGE,
    );

    await expect(sending).rejects.toThrow("it refused the user name or password (EAUTH 535)");
  });

  it("shouldRefuseToSendInTheClearWhenStarttlsIsRequired", async () => {
    const server = await fakeServer();

    const sending = sendSmtp({ host: "127.0.0.1", port: server.port, security: "starttls" }, MESSAGE);

    await expect(sending).rejects.toThrow("the TLS connection failed (ETLS 454)");
    expect(server.received.some((line) => line.startsWith("MAIL FROM"))).toBe(false);
  });
});
