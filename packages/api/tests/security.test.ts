import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { takeChallenge } from "../src/auth";
import { validateSpritePath } from "../src/sprites";
import type { Env } from "../src/env";

describe("security fixes", () => {
  it("rejects preview paths that can switch origin", () => {
    assert.equal(validateSpritePath("/index.html"), "/index.html");
    assert.equal(validateSpritePath("/a/b?x=1"), "/a/b?x=1");
    assert.equal(validateSpritePath("//evil.example"), null);
    assert.equal(validateSpritePath("/%2f%2fevil.example"), null);
    assert.equal(validateSpritePath("/\\evil.example"), null);
    assert.equal(validateSpritePath("https://evil.example"), null);
    assert.equal(validateSpritePath("javascript:alert(1)"), null);
  });

  it("consumes a WebAuthn challenge in one DELETE RETURNING statement", async () => {
    const calls: string[] = [];
    const env = {
      DB: {
        prepare(sql: string) {
          calls.push(sql);
          return {
            bind() {
              return {
                all: async () => ({
                  results: [{ challenge: "challenge-1", user_id: "user-1", type: "registration" }],
                }),
              };
            },
          };
        },
      },
    } as unknown as Env;
    const row = await takeChallenge(env, "registration-1", "registration");
    assert.equal(row?.challenge, "challenge-1");
    assert.equal(calls.length, 1);
    assert.match(calls[0] ?? "", /DELETE FROM auth_challenges/);
    assert.match(calls[0] ?? "", /RETURNING/);
  });
});
