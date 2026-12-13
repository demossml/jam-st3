export type AnalysisCategory =
  | "coverage"
  | "business_logic"
  | "types"
  | "data"
  | "tests"
  | "security"
  | "performance";

export type AnalysisSeverity = "blocker" | "high" | "medium" | "low";

export type AnalysisEvidence =
  | { kind: "block"; objectId: string; text: string; state?: string }
  | { kind: "code"; file: string; symbol: string; startLine: number; endLine: number }
  | { kind: "test"; file: string; symbol?: string }
  | { kind: "api"; method: string; path: string; file: string; line: number }
  | { kind: "storage"; mechanism: string; name: string; file: string; line: number };

export type AnalysisFinding = {
  id: string;
  runId: string;
  category: AnalysisCategory;
  severity: AnalysisSeverity;
  confidence: number;
  title: string;
  detail: string;
  recommendation: string;
  evidence: AnalysisEvidence[];
  blockIds: string[];
  codeRefs: string[];
  status: "open" | "accepted" | "dismissed" | "fixed";
};

export type AnalysisRun = {
  id: string;
  docId: string;
  focusId?: string;
  rootObjectIds?: string[];
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  scopeHash: string;
  codeHash: string;
  stats: Record<string, number>;
  error?: string;
  createdAt: number;
  finishedAt?: number;
};

export type AnalysisInput = {
  docId: string;
  focusId?: string;
  rootObjectIds?: string[];
  depth?: number;
  codeRoots: string[];
  includeTests?: boolean;
  useLlm?: boolean;
};

export type AnalysisResult = {
  run: AnalysisRun;
  findings: AnalysisFinding[];
};
