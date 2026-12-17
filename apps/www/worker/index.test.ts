import { describe, expect, it } from "vitest";

import worker, { type Env } from "./index";

describe("worker", () => {
  it("shouldAnswerWithTheStaticAssetsResponse", async () => {
    const seen: string[] = [];
    const env: Env = {
      ASSETS: {
        fetch: (request) => {
          seen.push(request.url);
          return Promise.resolve(new Response("not here", { status: 404 }));
        },
      },
    };

    const response = await worker.fetch(new Request("https://symbolon.id/pt-BR/nada"), env);

    expect(seen).toEqual(["https://symbolon.id/pt-BR/nada"]);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("not here");
  });
});
