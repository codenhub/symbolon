import { afterEach, describe, expect, it, vi } from "vitest";

import worker, { type Env } from "./index";

function assetsAnswering(status: number, seen: string[] = []): Env {
  return {
    ASSETS: {
      fetch: (request) => {
        seen.push(request.url);
        return Promise.resolve(new Response("not here", { status }));
      },
    },
  };
}

describe("worker", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shouldAnswerWithTheStaticAssetsResponse", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const seen: string[] = [];

    const response = await worker.fetch(new Request("https://symbolon.id/pt-BR/nada"), assetsAnswering(404, seen));

    expect(seen).toEqual(["https://symbolon.id/pt-BR/nada"]);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("not here");
  });

  it("shouldLogThePathAndStatusWithoutTheQueryString", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await worker.fetch(
      new Request("https://symbolon.id/callback?code=example-code&state=example-state"),
      assetsAnswering(404),
    );

    expect(log).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ method: "GET", path: "/callback", status: 404 }));
    expect(JSON.stringify(log.mock.calls)).not.toContain("example-code");
  });
});
