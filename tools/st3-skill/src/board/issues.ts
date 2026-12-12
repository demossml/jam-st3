import type { IBoardClient } from "./client";
import type { IBoardIssue, IIssueStatus } from "../protocol/types";

export const setIssueStatus = async (
  board: IBoardClient,
  docId: string,
  issueId: string,
  status: IIssueStatus,
) =>
  board.write(docId, current => {
    if (!current) throw new Error("snapshot unavailable");
    const next = structuredClone(current);
    const object = Object.values(next.doc.objects).find(
      item => item.issue?.id === issueId,
    );
    if (!object?.issue) throw new Error(`issue not found: ${issueId}`);
    object.issue = {
      ...object.issue,
      status,
      updatedAt: Date.now(),
    } satisfies IBoardIssue;
    if (status === "resolved" || status === "dismissed") {
      delete object.outline;
    } else {
      object.outline = "red";
    }
    return next;
  });
