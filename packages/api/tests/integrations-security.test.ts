import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { adapters } from "../src/integrations/providers";
import type { IntegrationConnection, IntegrationTokens } from "../src/integrations/types";

const tokens: IntegrationTokens = { accessToken: "token" };
const connection = (provider: IntegrationConnection["provider"], config: Record<string, unknown> = {}): IntegrationConnection => ({
  id: "c", ownerId: "o", provider, name: "n", status: "connected", authType: "webhook", config, scopes: "", createdAt: 1, updatedAt: 1, lastError: null,
});

describe("integration security", () => {
  it("fails closed for Notion and Teams without secrets", async () => {
    const req = { headers: new Headers(), rawBody: "{}", connection: connection("notion"), tokens };
    assert.equal(await adapters.notion.verifyWebhook!(req, undefined), false);
    const teamsReq = { headers: new Headers(), rawBody: "{}", connection: connection("teams"), tokens };
    assert.equal(await adapters.teams.verifyWebhook!(teamsReq, undefined), false);
  });
});
