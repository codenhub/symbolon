import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isIP, type AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import type { Handler } from "@symbolon/server";

/** Options for {@link serve}. */
export interface ServeOptions {
  /** The origin of the public URL, such as `https://id.example.com`. Request URLs are built on it. */
  readonly origin: string;
  /** The TCP port; 0 picks a free one. */
  readonly port: number;
  /** The interface to listen on. */
  readonly host: string;
  /** How many reverse proxies append to `X-Forwarded-For`; 0 ignores the header. */
  readonly trustedProxies: number;
}

// At most this many `X-Forwarded-For` entries are read; a longer header is someone else's chain.
const MAX_FORWARDED = 32;

/**
 * The client's IP address: the socket's peer, or with trusted proxies the address the outermost of them saw.
 * Each proxy appends the address it received the request from, so with `n` proxies that address is the
 * `n`th from the right of `X-Forwarded-For` followed by the peer; anything further left the client wrote.
 *
 * @param peer - The socket's remote address.
 * @param forwardedFor - The `X-Forwarded-For` header, if any, every occurrence joined by commas.
 * @param trustedProxies - How many proxies to trust.
 * @returns The address, or `undefined` when the chain is shorter than the proxies said or names no address.
 */
export function clientIp(
  peer: string | undefined,
  forwardedFor: string | undefined,
  trustedProxies: number,
): string | undefined {
  if (trustedProxies === 0) {
    return peer;
  }
  const hops = (forwardedFor ?? "")
    .split(",")
    .slice(-MAX_FORWARDED)
    .map((hop) => hop.trim())
    .filter((hop) => hop !== "");
  const chain = [...hops, peer ?? ""];
  const address = chain[chain.length - 1 - trustedProxies];
  return address !== undefined && isIP(address) !== 0 ? address : undefined;
}

function toRequest(incoming: IncomingMessage, origin: string, signal: AbortSignal): Request {
  // The URL is built on the configured origin, never on the Host header, which the client controls. The
  // target is appended, not resolved: resolving `//evil.example/x` against the origin would make
  // `evil.example` the host. `serve` has already refused any target that does not start with `/`.
  const url = new URL(`${origin}${incoming.url ?? "/"}`);
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      headers.append(name, item);
    }
  }
  const hasBody = incoming.method !== "GET" && incoming.method !== "HEAD";
  return new Request(url, {
    method: incoming.method ?? "GET",
    headers,
    body: hasBody ? (Readable.toWeb(incoming) as ReadableStream<Uint8Array>) : null,
    // Required by Node.js's fetch for a streamed request body.
    duplex: "half",
    signal,
  } as RequestInit);
}

async function writeResponse(response: Response, outgoing: ServerResponse, isHead: boolean): Promise<void> {
  outgoing.statusCode = response.status;
  for (const [name, value] of response.headers) {
    if (name !== "set-cookie") {
      outgoing.setHeader(name, value);
    }
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) {
    outgoing.setHeader("set-cookie", cookies);
  }
  if (response.body === null || isHead) {
    outgoing.end();
    return;
  }
  await pipeline(Readable.fromWeb(response.body as NodeReadableStream), outgoing);
}

/**
 * Serves a Fetch handler over Node.js's HTTP server.
 *
 * @param handler - The handler every request goes to.
 * @param options - Where to listen, and the public origin request URLs are built on.
 * @returns The listening server and the port it bound.
 */
export async function serve(handler: Handler, options: ServeOptions): Promise<{ server: Server; port: number }> {
  const server = createServer((incoming, outgoing) => {
    // Absolute-form targets (`GET http://other/ HTTP/1.1`) would let the client pick the URL's origin.
    if (!incoming.url?.startsWith("/")) {
      outgoing.writeHead(400).end();
      return;
    }
    const abort = new AbortController();
    outgoing.on("close", () => abort.abort());
    const respond = async (): Promise<void> => {
      try {
        const forwarded = incoming.headers["x-forwarded-for"];
        const ip = clientIp(
          incoming.socket.remoteAddress,
          Array.isArray(forwarded) ? forwarded.join(",") : forwarded,
          options.trustedProxies,
        );
        const response = await handler(toRequest(incoming, options.origin, abort.signal), { ip });
        await writeResponse(response, outgoing, incoming.method === "HEAD");
      } catch {
        if (!outgoing.headersSent) {
          outgoing.writeHead(500).end();
        } else {
          outgoing.destroy();
        }
      }
    };
    void respond();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => resolve());
  });
  return { server, port: (server.address() as AddressInfo).port };
}
