import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { decryptTokens, encryptTokens } from "../src/integrations/crypto";
import {
  adapters,
  buildAuthorizeUrl,
  listProviderMeta,
  pkceChallenge,
} from "../src/integrations/providers";
import type { IntegrationConnection, IntegrationTokens } from "../src/integrations/types";

const connection = (
  provider: IntegrationConnection["provider"],
  config: Record<string, unknown>,
): IntegrationConnection => ({
  id: "connection-1",
  ownerId: "owner-1",
  provider,
  name: "Test",
  status: "connected",
  authType: "token",
  config,
  scopes: "",
  createdAt: 1,
  updatedAt: 1,
  lastError: null,
});

const tokens: IntegrationTokens = { accessToken: "secret-token" };

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer))
    .map(value => value.toString(16).padStart(2, "0"))
    .join("");

const hmacHex = async (secret: string, body: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
};

describe("integration crypto", () => {
  it("encrypts and decrypts tokens with a key", async () => {
    const encrypted = await encryptTokens("test-secret", tokens);
    assert.notEqual(encrypted, JSON.stringify(tokens));
    assert.deepEqual(await decryptTokens("test-secret", encrypted), tokens);
  });

  it("rejects a wrong key and missing key", async () => {
    const encrypted = await encryptTokens("test-secret", tokens);
    await assert.rejects(() => decryptTokens("other-secret", encrypted));
    await assert.rejects(() => encryptTokens("", tokens), /INTEGRATION_ENCRYPTION_KEY/);
  });
});

describe("integration providers", () => {
  it("exposes all planned providers", () => {
    const ids = listProviderMeta().map(meta => meta.id).sort();
    assert.deepEqual(ids, [
      "confluence",
      "github",
      "gitlab",
      "google-docs",
      "jira",
      "linear",
      "notion",
      "slack",
      "teams",
    ]);
  });

  it("builds an OAuth URL with PKCE", async () => {
    const verifier = "verifier-value";
    const url = buildAuthorizeUrl({
      env: { INTEGRATION_GITHUB_CLIENT_ID: "client" } as never,
      provider: "github",
      redirectUri: "http://localhost:8787/api/integrations/oauth/callback",
      state: "state-1",
      codeChallenge: await pkceChallenge(verifier),
    });
    const parsed = new URL(url);
    assert.equal(parsed.hostname, "github.com");
    assert.equal(parsed.searchParams.get("client_id"), "client");
    assert.equal(parsed.searchParams.get("state"), "state-1");
    assert.equal(parsed.searchParams.get("code_challenge_method"), "S256");
  });

  it("verifies and parses GitHub webhooks", async () => {
    const secret = "webhook-secret";
    const body = JSON.stringify({
      action: "opened",
      issue: { id: 42, number: 7, state: "open", html_url: "https://github.com/o/r/issues/7" },
    });
    const signature = await hmacHex(secret, body);
    const headers = new Headers({ "x-hub-signature-256": `sha256=${signature}` });
    const req = {
      headers,
      rawBody: body,
      connection: connection("github", { owner: "o", repo: "r" }),
      tokens,
    };
    assert.equal(await adapters.github.verifyWebhook!(req, secret), true);
    assert.equal(
      await adapters.github.verifyWebhook!({ ...req, headers: new Headers() }, secret),
      false,
    );
    const event = adapters.github.parseWebhook!(req);
    assert.equal(event?.externalId, "42");
    assert.equal(event?.status, "open");
  });

  it("verifies Slack signing signature", async () => {
    const secret = "slack-signing";
    const body = JSON.stringify({ type: "event_callback" });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = `v0=${await hmacHex(secret, `v0:${timestamp}:${body}`)}`;
    const req = {
      headers: new Headers({
        "x-slack-request-timestamp": timestamp,
        "x-slack-signature": signature,
      }),
      rawBody: body,
      connection: connection("slack", { webhookUrl: "https://hooks.slack.test/x" }),
      tokens,
    };
    assert.equal(await adapters.slack.verifyWebhook!(req, secret), true);
  });

  it("creates a GitHub issue using the adapter", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(
        JSON.stringify({
          id: 100,
          number: 9,
          html_url: "https://github.com/o/r/issues/9",
          title: "Finding",
          state: "open",
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    const item = await adapters.github.createIssue!(
      {
        connection: connection("github", { owner: "o", repo: "r" }),
        tokens,
        fetchImpl,
      },
      { title: "Finding", body: "details", labels: ["st3"] },
    );
    assert.equal(item.id, "100");
    assert.equal(item.key, "9");
    assert.equal(calls[0]?.url, "https://api.github.com/repos/o/r/issues");
    assert.match(String((calls[0]?.init?.headers as Record<string, string>).authorization), /Bearer secret-token/);
  });

  it("publishes a Notion page using the adapter", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: RequestInfo | URL) => {
      calls.push(String(url));
      return new Response(
        JSON.stringify({ id: "page-1", url: "https://notion.so/page-1" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    const item = await adapters.notion.publishPage!(
      {
        connection: connection("notion", { parentPageId: "parent-1" }),
        tokens,
        fetchImpl,
      },
      { title: "Report", body: "line 1\nline 2" },
    );
    assert.equal(item.id, "page-1");
    assert.equal(item.url, "https://notion.so/page-1");
    assert.equal(calls[0], "https://api.notion.com/v1/pages");
  });
});
