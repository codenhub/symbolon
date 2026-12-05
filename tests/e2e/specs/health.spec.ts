import { expect, test } from "@playwright/test";

test("the health check answers with the security headers", async ({ page }) => {
  const response = await page.goto("/healthz");

  expect(response?.status()).toBe(200);
  const headers = response?.headers() ?? {};
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["cache-control"]).toBe("no-store");
});

test("discovery answers on the dev mode http://localhost issuer", async ({ request, baseURL }) => {
  const response = await request.get("/.well-known/openid-configuration");

  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ issuer: baseURL, token_endpoint: `${baseURL}/token` });
});
