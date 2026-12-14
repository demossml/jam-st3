export type IntegrationProviderId =
  | "github"
  | "gitlab"
  | "jira"
  | "linear"
  | "slack"
  | "teams"
  | "notion"
  | "confluence"
  | "google-docs";

export type IntegrationAuthType = "oauth2" | "token" | "webhook";

export type IntegrationCapability =
  | "create_issue"
  | "update_issue"
  | "publish_page"
  | "notify"
  | "webhook";

export type IntegrationProviderMeta = {
  id: IntegrationProviderId;
  title: string;
  description: string;
  authTypes: IntegrationAuthType[];
  authorizationUrl?: string;
  tokenUrl?: string;
  scopes: string[];
  capabilities: IntegrationCapability[];
  configFields: string[];
};

export type IntegrationConnection = {
  id: string;
  ownerId: string;
  provider: IntegrationProviderId;
  name: string;
  status: "connected" | "error" | "disabled";
  authType: IntegrationAuthType;
  config: Record<string, unknown>;
  scopes: string;
  createdAt: number;
  updatedAt: number;
  lastError: string | null;
};

export type IntegrationTokens = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  tokenType?: string;
  scope?: string;
};

export type IntegrationMapping = {
  id: string;
  ownerId: string;
  connectionId: string;
  docId: string;
  tabId: string | null;
  localType: string;
  localId: string;
  externalType: string;
  externalId: string;
  externalKey: string | null;
  externalUrl: string | null;
  title: string | null;
  status: string | null;
  snapshot: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
};

export type IntegrationConnectionContext = {
  connection: IntegrationConnection;
  tokens: IntegrationTokens | null;
  fetchImpl?: typeof fetch;
};

export type ExternalItem = {
  id: string;
  key?: string;
  url?: string;
  title?: string;
  status?: string;
  raw?: Record<string, unknown>;
};

export type IssueInput = {
  title: string;
  body?: string;
  labels?: string[];
  url?: string;
  docId?: string;
  localId?: string;
};

export type PageInput = {
  title: string;
  body: string;
  parentId?: string;
};

export type NotifyInput = {
  text: string;
  url?: string;
  level?: "info" | "warning" | "critical";
  actions?: { id: string; label: string; url?: string }[];
};

export type WebhookRequest = {
  headers: Headers;
  rawBody: string;
  connection: IntegrationConnection;
  tokens: IntegrationTokens | null;
};

export type WebhookEvent = {
  type: string;
  externalId?: string;
  status?: string;
  url?: string;
  payload: Record<string, unknown>;
};

export type IntegrationAdapter = {
  meta: IntegrationProviderMeta;
  createIssue?: (
    ctx: IntegrationConnectionContext,
    input: IssueInput,
  ) => Promise<ExternalItem>;
  updateIssue?: (
    ctx: IntegrationConnectionContext,
    externalId: string,
    input: { status?: string; comment?: string },
  ) => Promise<ExternalItem>;
  publishPage?: (
    ctx: IntegrationConnectionContext,
    input: PageInput,
  ) => Promise<ExternalItem>;
  notify?: (
    ctx: IntegrationConnectionContext,
    input: NotifyInput,
  ) => Promise<ExternalItem>;
  verifyWebhook?: (
    req: WebhookRequest,
    secret: string | undefined,
  ) => Promise<boolean>;
  parseWebhook?: (req: WebhookRequest) => WebhookEvent | null;
  test?: (ctx: IntegrationConnectionContext) => Promise<{ ok: boolean; detail?: string }>;
};
