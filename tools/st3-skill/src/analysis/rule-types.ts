export type RuleKind =
  | "invariant"
  | "precondition"
  | "postcondition"
  | "state_transition"
  | "authorization"
  | "data_contract"
  | "side_effect"
  | "error_policy";

export type RuleSeverity = "blocker" | "high" | "medium" | "low";
export type RuleStatus =
  | "draft"
  | "approved"
  | "active"
  | "covered"
  | "uncovered"
  | "passing"
  | "failing"
  | "unknown"
  | "stale"
  | "dismissed";

export type IBusinessRule = {
  id: string;
  tenantId: string;
  docId: string;
  blockIds: string[];
  title: string;
  statement: string;
  kind: RuleKind;
  severity: RuleSeverity;
  source: "user" | "block" | "code" | "llm";
  confidence: number;
  status: RuleStatus;
  codeRefs: string[];
  evidence: unknown[];
  codeHash?: string;
  testHash?: string;
  approvedAt?: number;
  approvedBy?: string;
  coverage?: string;
  createdAt: number;
  updatedAt: number;
};

export type IBusinessRuleDraft = Omit<
  IBusinessRule,
  "id" | "tenantId" | "createdAt" | "updatedAt" | "status"
> & { status?: RuleStatus };

export type ITestCaseIndex = {
  id: string;
  file: string;
  symbol?: string;
  name: string;
  codeHash: string;
  updatedAt: number;
};

export type IRuleTest = {
  ruleId: string;
  testId: string;
  confidence: number;
  source: "explicit" | "symbol" | "file" | "name" | "llm";
  authoritative: boolean;
};

export type IRuleRun = {
  id: string;
  ruleId: string;
  testId?: string;
  status: "pass" | "fail" | "skip" | "error";
  durationMs: number;
  output: string;
  codeHash: string;
  boardRev: number;
  startedAt: number;
  finishedAt: number;
};
