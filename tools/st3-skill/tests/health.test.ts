import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { healthPayload, startHealthServer } from "../src/health";

describe("health", () => {
  it("reports ok only when every check passes", () => {
    const now = 5_000;
    const ok = healthPayload({
      startedAt: 1_000,
      now,
      checks: { config: true, db: true },
    });
    const bad = healthPayload({ startedAt: 1_000, now, checks: { db: false } });
    assert.equal(ok.ok, true);
    assert.equal(ok.uptimeMs, 4_000);
    assert.equal(bad.ok, false);
  });

  it("serves healthz over http", async () => {
    const server = await startHealthServer({
      port: 0,
      payload: () => healthPayload({ startedAt: Date.now(), now: Date.now() }),
    });
    const ok = await fetch(`http://127.0.0.1:${server.port}/healthz`);
    const missing = await fetch(`http://127.0.0.1:${server.port}/nope`);
    const body = (await ok.json()) as { service: string };
    assert.equal(ok.status, 200);
    assert.equal(missing.status, 404);
    assert.equal(body.service, "st3-bridge");
    await server.close();
  });
});
