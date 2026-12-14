import { authHeaders } from "../board/client";

export type IntegrationProvider = {
  id: string;
  title: string;
  description: string;
  authTypes: string[];
  scopes: string[];
  capabilities: string[];
  configFields: string[];
};

export type IntegrationConnection = {
  id: string;
  provider: string;
  name: string;
  status: string;
  authType: string;
  config: Record<string, unknown>;
  scopes: string;
  createdAt: number;
  updatedAt: number;
  lastError: string | null;
};

export type IntegrationMapping = {
  id: string;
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
};

export type IntegrationEvent = {
  id: number;
  connectionId: string;
  docId: string | null;
  type: string;
  payload: Record<string, unknown>;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: number;
};

export type IntegrationCreateIssueInput = {
  connectionId: string;
  docId: string;
  tabId?: string;
  title: string;
  body?: string;
  labels?: string[];
  url?: string;
  localType?: string;
  localId?: string;
  idempotencyKey?: string;
};

export type IntegrationPublishInput = {
  connectionId: string;
  docId: string;
  tabId?: string;
  title: string;
  body: string;
  parentId?: string;
  localId?: string;
};

export type IntegrationNotifyInput = {
  connectionId: string;
  docId?: string;
  text: string;
  url?: string;
  level?: "info" | "warning" | "critical";
  actions?: { id: string; label: string; url?: string }[];
  idempotencyKey?: string;
};

export type IntegrationClientOptions = {
  api: string;
  token?: string;
  cookie?: string;
  fetchImpl?: typeof fetch;
};

export type IIntegrationClient = {
  providers: () => Promise<IntegrationProvider[]>;
  listConnections: () => Promise<IntegrationConnection[]>;
  getConnection: (id: string) => Promise<IntegrationConnection | null>;
  connect: (input: {
    provider: string;
    name?: string;
    authType?: string;
    config?: Record<string, unknown>;
    token?: string;
  }) => Promise<IntegrationConnection>;
  oauthStart: (input: {
    provider: string;
    name?: string;
    config?: Record<string, unknown>;
  }) => Promise<{ url: string; state: string; provider: string }>;
  disconnect: (id: string) => Promise<void>;
  test: (id: string) => Promise<{ ok: boolean; detail?: string }>;
  listMappings: (filter?: {
    docId?: string;
    connectionId?: string;
  }) => Promise<IntegrationMapping[]>;
  linkMapping: (input: Record<string, unknown>) => Promise<IntegrationMapping>;
  deleteMapping: (id: string) => Promise<void>;
  createIssue: (input: IntegrationCreateIssueInput) => Promise<{
    mapping: IntegrationMapping;
    item: Record<string, unknown>;
  }>;
  syncIssue: (input: {
    mappingId: string;
    status?: string;
    comment?: string;
  }) => Promise<{ mapping: IntegrationMapping; item: Record<string, unknown> }>;
  publishReport: (input: IntegrationPublishInput) => Promise<{
    mapping: IntegrationMapping;
    item: Record<string, unknown>;
  }>;
  notify: (input: IntegrationNotifyInput) => Promise<{ ok: boolean; item: Record<string, unknown> }>;
  listEvents: (limit?: number) => Promise<IntegrationEvent[]>;
  retryEvent: (id: number) => Promise<{ ok: boolean; changes: number }>;
};

export const createIntegrationClient = (
  options: IntegrationClientOptions,
): IIntegrationClient => {
  const fetcher = options.fetchImpl ?? fetch;
  const request = async <T>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetcher(`${options.api}/api/integrations${path}`, {
        ...init,
        headers: {
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...(init.headers as Record<string, string> | undefined),
          ...authHeaders(options),
        },
        signal: controller.signal,
      });
      const text = await response.text();
      const data = text ? (JSON.parse(text) as unknown) : {};
      if (!response.ok) {
        const detail =
          data && typeof data === "object" && "error" in data && typeof data.error === "string"
            ? data.error
            : undefined;
        throw new Error(
          `integration_api_${response.status}: ${detail ?? text.slice(0, 200)}`,
        );
      }
      return data as T;
    } finally {
      clearTimeout(timer);
    }
  };
  const json = (body: unknown): RequestInit => ({
    method: "POST",
    body: JSON.stringify(body),
  });
  return {
    providers: async () =>
      (await request<{ providers: IntegrationProvider[] }>("/providers")).providers ??
      [],
    listConnections: async () =>
      (await request<{ connections: IntegrationConnection[] }>("/"))
        .connections ?? [],
    getConnection: async id => {
      try {
        const data = await request<{ connection: IntegrationConnection }>(
          `/${encodeURIComponent(id)}`,
        );
        return data.connection ?? null;
      } catch (error) {
        if (String(error).includes("404")) return null;
        throw error;
      }
    },
    connect: async input =>
      (
        await request<{ connection: IntegrationConnection }>(
          "/connect",
          json(input),
        )
      ).connection,
    oauthStart: async input =>
      request<{ url: string; state: string; provider: string }>(
        "/oauth/start",
        json(input),
      ),
    disconnect: async id => {
      await request(`/${encodeURIComponent(id)}`, { method: "DELETE" });
    },
    test: async id =>
      request<{ ok: boolean; detail?: string }>(
        `/${encodeURIComponent(id)}/test`,
        { method: "POST" },
      ),
    listMappings: async filter => {
      const params = new URLSearchParams();
      if (filter?.docId) params.set("docId", filter.docId);
      if (filter?.connectionId) params.set("connectionId", filter.connectionId);
      const suffix = params.toString() ? `?${params.toString()}` : "";
      return (
        await request<{ mappings: IntegrationMapping[] }>(`/mappings${suffix}`)
      ).mappings ?? [];
    },
    linkMapping: async input =>
      (await request<{ mapping: IntegrationMapping }>("/mappings", json(input)))
        .mapping,
    deleteMapping: async id => {
      await request(`/mappings/${encodeURIComponent(id)}`, { method: "DELETE" });
    },
    createIssue: async input =>
      request<{
        mapping: IntegrationMapping;
        item: Record<string, unknown>;
      }>("/create-issue", json(input)),
    syncIssue: async input =>
      request<{
        mapping: IntegrationMapping;
        item: Record<string, unknown>;
      }>("/sync-issue", json(input)),
    publishReport: async input =>
      request<{
        mapping: IntegrationMapping;
        item: Record<string, unknown>;
      }>("/publish-report", json(input)),
    notify: async input =>
      request<{ ok: boolean; item: Record<string, unknown> }>(
        "/notify",
        json(input),
      ),
    listEvents: async (limit = 100) =>
      (
        await request<{ events: IntegrationEvent[] }>(
          `/events?limit=${encodeURIComponent(String(limit))}`,
        )
      ).events ?? [],
    retryEvent: async id =>
      request<{ ok: boolean; changes: number }>(
        `/events/${encodeURIComponent(String(id))}/retry`,
        { method: "POST" },
      ),
  };
};
