import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { messagesFor } from "../i18n";
import { LOCALES } from "../i18n/locales";
import { CLIENT_SAMPLE, dockerSample, workersSample } from "./samples";

const read = (path: string): string => readFileSync(new URL(`../../../../${path}`, import.meta.url), "utf8");
const operatorGuide = read("docs/guides/operator.md");
const integrationGuide = read("docs/guides/integration.md");

/** A sample's lines other than its comments and blank lines. */
const commands = (sample: string): string[] =>
  sample.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));

describe("samples", () => {
  it.each(LOCALES)("shouldRunOnlyCommandsTheOperatorGuideRuns_%s", (locale) => {
    const messages = messagesFor(locale);
    const lines = [...commands(dockerSample(messages)), ...commands(workersSample(messages))];
    // The guide sets the secret in prose; the sample shows it as one line to fill in.
    for (const line of lines.filter((candidate) => candidate !== "export SYMBOLON_SECRET=...")) {
      expect(operatorGuide).toContain(line);
    }
  });

  it("shouldCallTheClientAsTheIntegrationGuideDoes", () => {
    for (const call of [
      'import { createClient, discover } from "@codenhub/oidc/client";',
      'const discovered = await discover("https://id.example.com");',
      'auth: { method: "client_secret_basic", secret: clientSecret },',
      "const signedIn = await client.callback(request.url, pending);",
    ]) {
      expect(CLIENT_SAMPLE).toContain(call);
      expect(integrationGuide).toContain(call);
    }
  });
});
