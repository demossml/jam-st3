export type DocId = string;
export type ThreadId = string;
export type RunNonce = string;
export type Origin = "user" | "bridge" | "agent";

export type ICorrelation = {
  docId?: DocId;
  threadId?: ThreadId;
  runNonce?: RunNonce;
  msgKey?: string;
};
