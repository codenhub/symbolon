import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getCACertificates, setDefaultCACertificates } from "node:tls";

/** A self-signed certificate for `localhost`, as PEM files and their contents. */
export interface Certificate {
  readonly keyPath: string;
  readonly certPath: string;
  readonly key: string;
  readonly cert: string;
}

let made: Certificate | undefined;

/**
 * A throwaway certificate for `localhost`, made once per test process with the `openssl` command, so the
 * instances serve an HTTPS issuer, as in production, and WebKit sends their `Secure` cookies. Its key never leaves the
 * temporary directory. This process trusts it from then on, so the test's own apps can call the instance.
 */
export function certificate(): Certificate {
  if (made === undefined) {
    const dir = mkdtempSync(join(tmpdir(), "symbolon-e2e-tls-"));
    process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
    const keyPath = join(dir, "key.pem");
    const certPath = join(dir, "cert.pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost",
        "-keyout",
        keyPath,
        "-out",
        certPath,
      ],
      { stdio: "ignore" },
    );
    made = { keyPath, certPath, key: readFileSync(keyPath, "utf8"), cert: readFileSync(certPath, "utf8") };
    setDefaultCACertificates([...getCACertificates("default"), made.cert]);
  }
  return made;
}
