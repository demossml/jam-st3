import type { Env } from "../env";
import type {
  ExternalItem,
  IntegrationAdapter,
  IntegrationConnectionContext,
  IntegrationProviderId,
  IntegrationProviderMeta,
  IntegrationTokens,
  WebhookRequest,
} from "./types";

const encoder = new TextEncoder();

const base64 = (value: string) => {
  const bytes = encoder.encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer))
    .map(value => value.toString(16).padStart(2, "0"))
    .join("");

const hmac = async (secret: string, payload: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
};

const timingSafeEqual = (left: string, right: string) => {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
};

const jsonRequest = async (
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<unknown> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`integration_http_${response.status}: ${text.slice(0, 240)}`);
    }
    if (!text) return {};
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return { text };
    }
  } finally {
    clearTimeout(timer);
  }
};

const jsonHeaders = (headers: Record<string, string> = {}) => ({
  "content-type": "application/json",
  accept: "application/json",
  ...headers,
});

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const asRecord = (value: unknown) =>
  (value && typeof value === "object" ? value : {}) as Record<string, unknown>;

const stringOf = (value: unknown) =>
  typeof value === "string" ? value : value == null ? "" : String(value);

const requireToken = (ctx: IntegrationConnectionContext) => {
  const token = ctx.tokens?.accessToken;
  if (!token) throw new Error("integration_token_missing");
  return token;
};

const webhookSecret = (ctx: IntegrationConnectionContext) => {
  const secret =
    (typeof ctx.connection.config.webhookSecret === "string"
      ? ctx.connection.config.webhookSecret
      : undefined) ?? ctx.tokens?.accessToken;
  return secret || undefined;
};

const githubAdapter: IntegrationAdapter = {
  meta: {
    id: "github",
    title: "GitHub",
    description: "Findings -> GitHub issues, PR/commit links, webhooks.",
    authTypes: ["oauth2", "token"],
    authorizationUrl: "https://github.com/login/oauth/authorize",
    tokenUrl: "https://github.com/login/oauth/access_token",
    scopes: ["repo"],
    capabilities: ["create_issue", "update_issue", "webhook"],
    configFields: ["owner", "repo", "webhookSecret"],
  },
  createIssue: async (ctx, input) => {
    const config = ctx.connection.config;
    const owner = stringOf(config.owner);
    const repo = stringOf(config.repo);
    if (!owner || !repo) throw new Error("github_owner_repo_required");
    const apiBase = stringOf(config.apiBase) || "https://api.github.com";
    const data = asRecord(
      await jsonRequest(ctx.fetchImpl ?? fetch, `${apiBase}/repos/${owner}/${repo}/issues`, {
        method: "POST",
        headers: jsonHeaders({
          authorization: `Bearer ${requireToken(ctx)}`,
          "x-github-api-version": "2022-11-28",
        }),
        body: JSON.stringify({
          title: input.title,
          body: [input.body, input.url ? `\n\nSt3: ${input.url}` : ""]
            .filter(Boolean)
            .join(""),
          labels: input.labels ?? [],
        }),
      }),
    );
    return {
      id: stringOf(data.id ?? data.number),
      key: stringOf(data.number),
      url: stringOf(data.html_url) || undefined,
      title: stringOf(data.title) || input.title,
      status: stringOf(data.state) || "open",
      raw: data,
    };
  },
  updateIssue: async (ctx, externalId, input) => {
    const config = ctx.connection.config;
    const owner = stringOf(config.owner);
    const repo = stringOf(config.repo);
    const apiBase = stringOf(config.apiBase) || "https://api.github.com";
    const data = asRecord(
      await jsonRequest(ctx.fetchImpl ?? fetch, `${apiBase}/repos/${owner}/${repo}/issues/${externalId}`, {
        method: "PATCH",
        headers: jsonHeaders({
          authorization: `Bearer ${requireToken(ctx)}`,
          "x-github-api-version": "2022-11-28",
        }),
        body: JSON.stringify({
          ...(input.status === "closed" || input.status === "done" ? { state: "closed" } : {}),
          ...(input.status === "open" || input.status === "todo" ? { state: "open" } : {}),
          ...(input.comment ? { body: input.comment } : {}),
        }),
      }),
    );
    return {
      id: stringOf(data.id ?? externalId),
      key: stringOf(data.number) || undefined,
      url: stringOf(data.html_url) || undefined,
      title: stringOf(data.title) || undefined,
      status: stringOf(data.state) || input.status,
      raw: data,
    };
  },
  verifyWebhook: async (req, secret) => {
    if (!secret) return false;
    const signature = req.headers.get("x-hub-signature-256") ?? "";
    const expected = `sha256=${await hmac(secret, req.rawBody)}`;
    return timingSafeEqual(signature, expected);
  },
  parseWebhook: req => {
    const payload = asRecord(JSON.parse(req.rawBody || "{}"));
    const issue = asRecord(payload.issue);
    if (!issue.id) return null;
    return {
      type: "issue",
      externalId: stringOf(issue.id),
      status: stringOf(issue.state) || "open",
      url: stringOf(issue.html_url) || undefined,
      payload,
    };
  },
};

const gitlabAdapter: IntegrationAdapter = {
  meta: {
    id: "gitlab",
    title: "GitLab",
    description: "Findings -> GitLab issues and webhook status sync.",
    authTypes: ["oauth2", "token"],
    authorizationUrl: "https://gitlab.com/oauth/authorize",
    tokenUrl: "https://gitlab.com/oauth/token",
    scopes: ["api"],
    capabilities: ["create_issue", "update_issue", "webhook"],
    configFields: ["projectId", "apiBase", "webhookSecret"],
  },
  createIssue: async (ctx, input) => {
    const config = ctx.connection.config;
    const projectId = encodeURIComponent(stringOf(config.projectId));
    if (!projectId) throw new Error("gitlab_project_required");
    const apiBase = stringOf(config.apiBase) || "https://gitlab.com/api/v4";
    const data = asRecord(
      await jsonRequest(ctx.fetchImpl ?? fetch, `${apiBase}/projects/${projectId}/issues`, {
        method: "POST",
        headers: jsonHeaders({ "PRIVATE-TOKEN": requireToken(ctx) }),
        body: JSON.stringify({
          title: input.title,
          description: [input.body, input.url ? `\n\nSt3: ${input.url}` : ""]
            .filter(Boolean)
            .join(""),
          labels: (input.labels ?? []).join(","),
        }),
      }),
    );
    return {
      id: stringOf(data.id ?? data.iid),
      key: stringOf(data.iid),
      url: stringOf(data.web_url) || undefined,
      title: stringOf(data.title) || input.title,
      status: stringOf(data.state) || "opened",
      raw: data,
    };
  },
  updateIssue: async (ctx, externalId, input) => {
    const config = ctx.connection.config;
    const projectId = encodeURIComponent(stringOf(config.projectId));
    const apiBase = stringOf(config.apiBase) || "https://gitlab.com/api/v4";
    const data = asRecord(
      await jsonRequest(ctx.fetchImpl ?? fetch, `${apiBase}/projects/${projectId}/issues/${externalId}`, {
        method: "PUT",
        headers: jsonHeaders({ "PRIVATE-TOKEN": requireToken(ctx) }),
        body: JSON.stringify({
          ...(input.status === "closed" || input.status === "done" ? { state_event: "close" } : {}),
          ...(input.status === "open" || input.status === "todo" ? { state_event: "reopen" } : {}),
        }),
      }),
    );
    return {
      id: stringOf(data.id ?? externalId),
      key: stringOf(data.iid) || undefined,
      url: stringOf(data.web_url) || undefined,
      title: stringOf(data.title) || undefined,
      status: stringOf(data.state) || input.status,
      raw: data,
    };
  },
  verifyWebhook: async (req, secret) => {
    const token = req.headers.get("x-gitlab-token") ?? "";
    return Boolean(secret) && timingSafeEqual(token, secret ?? "");
  },
  parseWebhook: req => {
    const payload = asRecord(JSON.parse(req.rawBody || "{}"));
    const object = asRecord(payload.object_attributes);
    if (!object.id) return null;
    return {
      type: "issue",
      externalId: stringOf(object.id),
      status: payload.object_kind === "issue" ? stringOf(object.state) : undefined,
      url: stringOf(object.url) || undefined,
      payload,
    };
  },
};

const jiraAdapter: IntegrationAdapter = {
  meta: {
    id: "jira",
    title: "Jira",
    description: "Findings and rules -> Jira issues with project mapping.",
    authTypes: ["oauth2", "token"],
    authorizationUrl: "https://auth.atlassian.com/authorize",
    tokenUrl: "https://auth.atlassian.com/oauth/token",
    scopes: ["read:jira-work", "write:jira-work", "offline_access"],
    capabilities: ["create_issue", "update_issue", "notify", "webhook"],
    configFields: ["site", "projectKey", "email", "webhookSecret"],
  },
  createIssue: async (ctx, input) => {
    const config = ctx.connection.config;
    const site = stringOf(config.site).replace(/\/$/, "");
    const projectKey = stringOf(config.projectKey);
    if (!site || !projectKey) throw new Error("jira_site_project_required");
    const token = requireToken(ctx);
    const email = stringOf(config.email);
    const auth = email ? `Basic ${base64(`${email}:${token}`)}` : `Bearer ${token}`;
    const data = asRecord(
      await jsonRequest(ctx.fetchImpl ?? fetch, `${site}/rest/api/3/issue`, {
        method: "POST",
        headers: jsonHeaders({ authorization: auth }),
        body: JSON.stringify({
          fields: {
            project: { key: projectKey },
            summary: input.title,
            description: {
              type: "doc",
              version: 1,
              content: [
                {
                  type: "paragraph",
                  content: [
                    {
                      type: "text",
                      text: [input.body, input.url ? `\nSt3: ${input.url}` : ""]
                        .filter(Boolean)
                        .join(""),
                    },
                  ],
                },
              ],
            },
            ...(input.labels?.length ? { labels: input.labels } : {}),
          },
        }),
      }),
    );
    const key = stringOf(data.key);
    return {
      id: key || stringOf(data.id),
      key: key || undefined,
      url: key ? `${site}/browse/${key}` : undefined,
      title: input.title,
      status: "open",
      raw: data,
    };
  },
  updateIssue: async (ctx, externalId, input) => {
    const config = ctx.connection.config;
    const site = stringOf(config.site).replace(/\/$/, "");
    const token = requireToken(ctx);
    const email = stringOf(config.email);
    const auth = email ? `Basic ${base64(`${email}:${token}`)}` : `Bearer ${token}`;
    if (input.comment) {
      await jsonRequest(ctx.fetchImpl ?? fetch, `${site}/rest/api/3/issue/${externalId}/comment`, {
        method: "POST",
        headers: jsonHeaders({ authorization: auth }),
        body: JSON.stringify({
          body: {
            type: "doc",
            version: 1,
            content: [{ type: "paragraph", content: [{ type: "text", text: input.comment }] }],
          },
        }),
      });
    }
    return { id: externalId, key: externalId, status: input.status, url: `${site}/browse/${externalId}` };
  },
  notify: async (ctx, input) => {
    const config = ctx.connection.config;
    const webhookUrl = stringOf(config.webhookUrl);
    if (!webhookUrl) throw new Error("jira_webhook_not_configured");
    await jsonRequest(ctx.fetchImpl ?? fetch, webhookUrl, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ text: input.text, url: input.url }),
    });
    return { id: "webhook", status: "sent" };
  },
  verifyWebhook: async (req, secret) => {
    const provided = req.headers.get("x-jira-webhook-secret") ?? "";
    return Boolean(secret) && timingSafeEqual(provided, secret ?? "");
  },
  parseWebhook: req => {
    const payload = asRecord(JSON.parse(req.rawBody || "{}"));
    const issue = asRecord(payload.issue);
    if (!issue.key && !issue.id) return null;
    return {
      type: "issue",
      externalId: stringOf(issue.key ?? issue.id),
      status: stringOf(asRecord(issue.fields).status?.toString?.()) || undefined,
      payload,
    };
  },
};

const linearAdapter: IntegrationAdapter = {
  meta: {
    id: "linear",
    title: "Linear",
    description: "Findings and rules -> Linear issues with team mapping.",
    authTypes: ["oauth2", "token"],
    authorizationUrl: "https://linear.app/oauth/authorize",
    tokenUrl: "https://api.linear.app/oauth/token",
    scopes: ["read", "write", "issues:create"],
    capabilities: ["create_issue", "update_issue", "webhook"],
    configFields: ["teamId", "apiBase", "webhookSecret"],
  },
  createIssue: async (ctx, input) => {
    const config = ctx.connection.config;
    const teamId = stringOf(config.teamId);
    if (!teamId) throw new Error("linear_team_required");
    const apiBase = stringOf(config.apiBase) || "https://api.linear.app/graphql";
    const data = asRecord(
      await jsonRequest(ctx.fetchImpl ?? fetch, apiBase, {
        method: "POST",
        headers: jsonHeaders({ authorization: requireToken(ctx) }),
        body: JSON.stringify({
          query: `mutation IssueCreate($input: IssueCreateInput!) {
            issueCreate(input: $input) { success issue { id identifier url title state { name } } }
          }`,
          variables: {
            input: {
              teamId,
              title: input.title,
              description: [input.body, input.url ? `\n\nSt3: ${input.url}` : ""]
                .filter(Boolean)
                .join(""),
            },
          },
        }),
      }),
    );
    if (data.errors) throw new Error(`linear_graphql: ${JSON.stringify(data.errors).slice(0, 240)}`);
    const issue = asRecord(asRecord(asRecord(data.data).issueCreate).issue);
    return {
      id: stringOf(issue.id),
      key: stringOf(issue.identifier) || undefined,
      url: stringOf(issue.url) || undefined,
      title: stringOf(issue.title) || input.title,
      status: stringOf(asRecord(issue.state).name) || "Todo",
      raw: asRecord(data.data),
    };
  },
  updateIssue: async (ctx, externalId, input) => {
    const apiBase = stringOf(ctx.connection.config.apiBase) || "https://api.linear.app/graphql";
    if (input.comment) {
      await jsonRequest(ctx.fetchImpl ?? fetch, apiBase, {
        method: "POST",
        headers: jsonHeaders({ authorization: requireToken(ctx) }),
        body: JSON.stringify({
          query: `mutation CommentCreate($input: CommentCreateInput!) {
            commentCreate(input: $input) { success }
          }`,
          variables: { input: { issueId: externalId, body: input.comment } },
        }),
      });
    }
    return { id: externalId, status: input.status };
  },
  verifyWebhook: async (req, secret) => {
    if (!secret) return false;
    const signature = req.headers.get("linear-signature") ?? "";
    const expected = await hmac(secret, req.rawBody);
    return timingSafeEqual(signature, expected);
  },
  parseWebhook: req => {
    const payload = asRecord(JSON.parse(req.rawBody || "{}"));
    const data = asRecord(payload.data);
    if (!data.id) return null;
    return {
      type: stringOf(payload.type) || "issue",
      externalId: stringOf(data.id),
      status: stringOf(data.state),
      url: stringOf(data.url) || undefined,
      payload,
    };
  },
};

const slackAdapter: IntegrationAdapter = {
  meta: {
    id: "slack",
    title: "Slack",
    description: "Notifications and approval requests in Slack channels.",
    authTypes: ["webhook", "oauth2", "token"],
    authorizationUrl: "https://slack.com/oauth/v2/authorize",
    tokenUrl: "https://slack.com/api/oauth.v2.access",
    scopes: ["chat:write", "channels:read", "commands"],
    capabilities: ["notify", "webhook"],
    configFields: ["webhookUrl", "channel", "signingSecret"],
  },
  notify: async (ctx, input) => {
    const webhookUrl = stringOf(ctx.connection.config.webhookUrl);
    const blocks = [
      { type: "section", text: { type: "mrkdwn", text: input.text } },
      ...(input.actions?.length
        ? [
            {
              type: "actions",
              elements: input.actions.map(action => ({
                type: "button",
                text: { type: "plain_text", text: action.label },
                action_id: action.id,
                ...(action.url ? { url: action.url } : {}),
              })),
            },
          ]
        : []),
    ];
    if (webhookUrl) {
      await jsonRequest(ctx.fetchImpl ?? fetch, webhookUrl, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ text: input.text, blocks }),
      });
      return { id: "webhook", status: "sent" };
    }
    const data = asRecord(
      await jsonRequest(ctx.fetchImpl ?? fetch, "https://slack.com/api/chat.postMessage", {
        method: "POST",
        headers: jsonHeaders({ authorization: `Bearer ${requireToken(ctx)}` }),
        body: JSON.stringify({
          channel: stringOf(ctx.connection.config.channel) || "#general",
          text: input.text,
          blocks,
        }),
      }),
    );
    if (data.ok === false) throw new Error(`slack_error: ${stringOf(data.error)}`);
    return { id: stringOf(asRecord(data.message).ts) || "sent", status: "sent", raw: data };
  },
  verifyWebhook: async (req, secret) => {
    const timestamp = req.headers.get("x-slack-request-timestamp") ?? "";
    const signature = req.headers.get("x-slack-signature") ?? "";
    if (!secret || !timestamp || !signature) return false;
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
    const expected = `v0=${await hmac(secret, `v0:${timestamp}:${req.rawBody}`)}`;
    return timingSafeEqual(signature, expected);
  },
  parseWebhook: req => {
    const payload = asRecord(JSON.parse(req.rawBody || "{}"));
    return {
      type: "slack",
      payload,
    };
  },
};

const teamsAdapter: IntegrationAdapter = {
  meta: {
    id: "teams",
    title: "Microsoft Teams",
    description: "Notifications and approval requests in Teams channels.",
    authTypes: ["webhook", "oauth2"],
    authorizationUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scopes: ["Chat.ReadWrite", "ChannelMessage.Send"],
    capabilities: ["notify", "webhook"],
    configFields: ["webhookUrl", "webhookSecret"],
  },
  notify: async (ctx, input) => {
    const webhookUrl = stringOf(ctx.connection.config.webhookUrl);
    if (!webhookUrl) throw new Error("teams_webhook_required");
    await jsonRequest(ctx.fetchImpl ?? fetch, webhookUrl, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        "@type": "MessageCard",
        "@context": "https://schema.org/extensions",
        summary: input.text.slice(0, 120),
        title: input.level === "critical" ? "St3 critical" : "St3",
        text: input.text,
        potentialAction: input.actions?.flatMap(action =>
          action.url
            ? [
                {
                  "@type": "OpenUri",
                  name: action.label,
                  targets: [{ os: "default", uri: action.url }],
                },
              ]
            : [],
        ) ?? [],
      }),
    });
    return { id: "webhook", status: "sent" };
  },
  verifyWebhook: async (req, secret) => {
    if (!secret) return false;
    const provided = req.headers.get("x-st3-webhook-secret") ?? "";
    return timingSafeEqual(provided, secret);
  },
  parseWebhook: req => ({
    type: "teams",
    payload: asRecord(JSON.parse(req.rawBody || "{}")),
  }),
};

const notionAdapter: IntegrationAdapter = {
  meta: {
    id: "notion",
    title: "Notion",
    description: "Publish tab reports and findings as Notion pages.",
    authTypes: ["oauth2", "token"],
    authorizationUrl: "https://api.notion.com/v1/oauth/authorize",
    tokenUrl: "https://api.notion.com/v1/oauth/token",
    scopes: [],
    capabilities: ["publish_page", "create_issue", "webhook"],
    configFields: ["parentPageId", "databaseId", "version"],
  },
  publishPage: async (ctx, input) => {
    const config = ctx.connection.config;
    const parentType = config.databaseId ? "database_id" : "page_id";
    const parentId = stringOf(config.databaseId || config.parentPageId || input.parentId);
    if (!parentId) throw new Error("notion_parent_required");
    const lines = input.body.split("\n").filter(Boolean).slice(0, 100);
    const data = asRecord(
      await jsonRequest(ctx.fetchImpl ?? fetch, "https://api.notion.com/v1/pages", {
        method: "POST",
        headers: jsonHeaders({
          authorization: `Bearer ${requireToken(ctx)}`,
          "notion-version": stringOf(config.version) || "2022-06-28",
        }),
        body: JSON.stringify({
          parent: { [parentType]: parentId },
          properties: {
            title: { title: [{ text: { content: input.title } }] },
          },
          children: lines.map(line => ({
            object: "block",
            type: "paragraph",
            paragraph: { rich_text: [{ type: "text", text: { content: line.slice(0, 1900) } }] },
          })),
        }),
      }),
    );
    return {
      id: stringOf(data.id),
      url: stringOf(data.url) || undefined,
      title: input.title,
      status: "published",
      raw: data,
    };
  },
  createIssue: async (ctx, input) => {
    return notionAdapter.publishPage!(ctx, {
      title: input.title,
      body: [input.body, input.url ? `\nSt3: ${input.url}` : ""].filter(Boolean).join("\n"),
    });
  },
  verifyWebhook: async (req, secret) => {
    if (!secret) return false;
    const signature = req.headers.get("x-notion-signature") ?? "";
    if (signature) {
      const expected = `sha256=${await hmac(secret, req.rawBody)}`;
      return timingSafeEqual(signature, expected) || timingSafeEqual(signature, await hmac(secret, req.rawBody));
    }
    const verification = req.headers.get("x-notion-verification-token") ?? "";
    return verification ? timingSafeEqual(verification, secret) : false;
  },
};

const confluenceAdapter: IntegrationAdapter = {
  meta: {
    id: "confluence",
    title: "Confluence",
    description: "Publish tab reports and findings as Confluence pages.",
    authTypes: ["oauth2", "token"],
    authorizationUrl: "https://auth.atlassian.com/authorize",
    tokenUrl: "https://auth.atlassian.com/oauth/token",
    scopes: ["read:confluence-content.all", "write:confluence-content"],
    capabilities: ["publish_page", "create_issue", "webhook"],
    configFields: ["site", "spaceKey", "email", "parentId", "webhookSecret"],
  },
  publishPage: async (ctx, input) => {
    const config = ctx.connection.config;
    const site = stringOf(config.site).replace(/\/$/, "");
    const spaceKey = stringOf(config.spaceKey);
    if (!site || !spaceKey) throw new Error("confluence_site_space_required");
    const token = requireToken(ctx);
    const email = stringOf(config.email);
    const auth = email ? `Basic ${base64(`${email}:${token}`)}` : `Bearer ${token}`;
    const parentId = stringOf(config.parentId || input.parentId);
    const data = asRecord(
      await jsonRequest(ctx.fetchImpl ?? fetch, `${site}/wiki/rest/api/content`, {
        method: "POST",
        headers: jsonHeaders({ authorization: auth }),
        body: JSON.stringify({
          type: "page",
          title: input.title,
          space: { key: spaceKey },
          ...(parentId ? { ancestors: [{ id: parentId }] } : {}),
          body: {
            storage: {
              value: `<p>${escapeHtml(input.body).replace(/\n/g, "</p><p>")}</p>`,
              representation: "storage",
            },
          },
        }),
      }),
    );
    const links = asRecord(data._links);
    return {
      id: stringOf(data.id),
      url: links.webui ? `${site}/wiki${stringOf(links.webui)}` : undefined,
      title: input.title,
      status: "published",
      raw: data,
    };
  },
  createIssue: async (ctx, input) => {
    return confluenceAdapter.publishPage!(ctx, {
      title: input.title,
      body: [input.body, input.url ? `\nSt3: ${input.url}` : ""].filter(Boolean).join("\n"),
    });
  },
  verifyWebhook: async (req, secret) => {
    if (!secret) return false;
    const provided = req.headers.get("x-confluence-webhook-secret") ?? "";
    return timingSafeEqual(provided, secret);
  },
};

const googleDocsAdapter: IntegrationAdapter = {
  meta: {
    id: "google-docs",
    title: "Google Docs",
    description: "Export tab reports and findings to Google Docs.",
    authTypes: ["oauth2", "token"],
    authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scopes: [
      "https://www.googleapis.com/auth/documents",
      "https://www.googleapis.com/auth/drive.file",
    ],
    capabilities: ["publish_page", "create_issue"],
    configFields: ["folderId", "driveFolderId"],
  },
  publishPage: async (ctx, input) => {
    const created = asRecord(
      await jsonRequest(ctx.fetchImpl ?? fetch, "https://docs.googleapis.com/v1/documents", {
        method: "POST",
        headers: jsonHeaders({ authorization: `Bearer ${requireToken(ctx)}` }),
        body: JSON.stringify({ title: input.title }),
      }),
    );
    const id = stringOf(created.documentId);
    if (!id) throw new Error("google_docs_id_missing");
    if (input.body) {
      await jsonRequest(ctx.fetchImpl ?? fetch, `https://docs.googleapis.com/v1/documents/${id}:batchUpdate`, {
        method: "POST",
        headers: jsonHeaders({ authorization: `Bearer ${requireToken(ctx)}` }),
        body: JSON.stringify({
          requests: [{ insertText: { location: { index: 1 }, text: input.body.slice(0, 1_000_000) } }],
        }),
      });
    }
    return {
      id,
      url: `https://docs.google.com/document/d/${id}/edit`,
      title: input.title,
      status: "published",
      raw: created,
    };
  },
  createIssue: async (ctx, input) => {
    return googleDocsAdapter.publishPage!(ctx, {
      title: input.title,
      body: [input.body, input.url ? `\nSt3: ${input.url}` : ""].filter(Boolean).join("\n"),
    });
  },
};

export const adapters = {
  github: githubAdapter,
  gitlab: gitlabAdapter,
  jira: jiraAdapter,
  linear: linearAdapter,
  slack: slackAdapter,
  teams: teamsAdapter,
  notion: notionAdapter,
  confluence: confluenceAdapter,
  "google-docs": googleDocsAdapter,
} satisfies Record<IntegrationProviderId, IntegrationAdapter>;

export const listProviderMeta = () =>
  Object.values(adapters).map(adapter => adapter.meta);

export const providerAdapter = (provider: string): IntegrationAdapter | null =>
  (adapters as Record<string, IntegrationAdapter | undefined>)[provider] ?? null;

const envRecord = (env: Env) => env as unknown as Record<string, string | undefined>;

export const oauthClient = (env: Env, provider: IntegrationProviderId) => {
  const record = envRecord(env);
  const key = provider.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const clientId =
    record[`INTEGRATION_${key}_CLIENT_ID`] ??
    (provider === "github" ? record.GITHUB_CLIENT_ID : undefined) ??
    (provider === "google-docs" ? record.GOOGLE_CLIENT_ID : undefined);
  const clientSecret =
    record[`INTEGRATION_${key}_CLIENT_SECRET`] ??
    (provider === "github" ? record.GITHUB_CLIENT_SECRET : undefined) ??
    (provider === "google-docs" ? record.GOOGLE_CLIENT_SECRET : undefined);
  return {
    clientId: clientId || "",
    clientSecret: clientSecret || "",
  };
};

export const buildAuthorizeUrl = (input: {
  env: Env;
  provider: IntegrationProviderId;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}) => {
  const adapter = adapters[input.provider];
  if (!adapter.meta.authorizationUrl) throw new Error("provider_oauth_not_supported");
  const client = oauthClient(input.env, input.provider);
  if (!client.clientId) throw new Error("integration_oauth_client_not_configured");
  const url = new URL(adapter.meta.authorizationUrl);
  url.searchParams.set("client_id", client.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (adapter.meta.scopes.length) {
    url.searchParams.set(
      input.provider === "slack" ? "user_scope" : "scope",
      adapter.meta.scopes.join(" "),
    );
  }
  if (input.provider === "notion") url.searchParams.set("owner", "user");
  return url.toString();
};

export const exchangeOAuthCode = async (input: {
  env: Env;
  provider: IntegrationProviderId;
  code: string;
  redirectUri: string;
  verifier: string;
  fetchImpl?: typeof fetch;
}): Promise<IntegrationTokens> => {
  const adapter = adapters[input.provider];
  if (!adapter.meta.tokenUrl) throw new Error("provider_oauth_not_supported");
  const client = oauthClient(input.env, input.provider);
  if (!client.clientId || !client.clientSecret) {
    throw new Error("integration_oauth_client_not_configured");
  }
  const headers: Record<string, string> = {
    accept: "application/json",
  };
  let body: string;
  if (input.provider === "notion") {
    headers.authorization = `Basic ${base64(`${client.clientId}:${client.clientSecret}`)}`;
    headers["content-type"] = "application/json";
    body = JSON.stringify({
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
    });
  } else {
    headers["content-type"] = "application/x-www-form-urlencoded";
    const form = new URLSearchParams({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
      grant_type: "authorization_code",
      code_verifier: input.verifier,
    });
    body = form.toString();
  }
  const data = asRecord(
    await jsonRequest(input.fetchImpl ?? fetch, adapter.meta.tokenUrl, {
      method: "POST",
      headers,
      body,
    }),
  );
  const nested = asRecord(data.authed_user);
  const accessToken = stringOf(
    data.access_token ?? nested.access_token ?? asRecord(data.data).access_token,
  );
  if (!accessToken) throw new Error(`oauth_token_missing: ${stringOf(data.error)}`);
  const expiresIn = Number(data.expires_in);
  return {
    accessToken,
    refreshToken: stringOf(data.refresh_token) || undefined,
    expiresAt: Number.isFinite(expiresIn) ? Date.now() + expiresIn * 1000 : undefined,
    tokenType: stringOf(data.token_type) || "Bearer",
    scope: stringOf(data.scope),
  };
};

export const pkceChallenge = async (verifier: string) => {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(verifier));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
