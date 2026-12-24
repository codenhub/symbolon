import { runSpike, type SpikeDb } from "./passkeys";

// SPIKE: runs the passkey scenario in workerd against a D1 binding.
interface D1 {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      run(): Promise<unknown>;
      first<T>(): Promise<T | null>;
      all<T>(): Promise<{ results: T[] }>;
    };
  };
}

export default {
  async fetch(_request: Request, env: { DB: D1 }): Promise<Response> {
    const db: SpikeDb = {
      run: async (sql, ...params) =>
        void (await env.DB.prepare(sql)
          .bind(...params)
          .run()),
      first: async (sql, ...params) =>
        (await env.DB.prepare(sql)
          .bind(...params)
          .first()) ?? undefined,
      all: async (sql, ...params) =>
        (
          await env.DB.prepare(sql)
            .bind(...params)
            .all()
        ).results as never,
    };
    try {
      return Response.json(await runSpike(db));
    } catch (error) {
      return Response.json([{ name: "threw", ok: false, detail: String(error) }]);
    }
  },
};
