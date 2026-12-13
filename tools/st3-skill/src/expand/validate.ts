/* oxlint-disable complexity, max-lines-per-function */
import type { IBoardSnapshot } from "../protocol/types";

export type IHierarchyIssue = {
  code: string;
  severity: "error" | "warning";
  message: string;
  objectIds: string[];
  edgeIds: string[];
};

const issue = (
  code: string,
  severity: IHierarchyIssue["severity"],
  message: string,
  objectIds: string[],
): IHierarchyIssue => ({ code, severity, message, objectIds, edgeIds: [] });

export const expansionIssues = (
  snapshot: IBoardSnapshot,
  ids: string[],
): IHierarchyIssue[] => {
  const issues: IHierarchyIssue[] = [];
  const seenExpansions = new Map<string, string>();
  const objects = snapshot.doc.objects;
  for (const id of ids) {
    const object = objects[id];
    const expansion = object?.expansion;
    if (!expansion) continue;
    if (seenExpansions.has(expansion.id)) {
      issues.push(
        issue("H103", "error", "Duplicate expansion id", [
          seenExpansions.get(expansion.id)!,
          id,
        ]),
      );
    } else {
      seenExpansions.set(expansion.id, id);
    }
    if (expansion.parentId !== id) {
      issues.push(issue("H108", "error", "Expansion parentId mismatch", [id]));
    }
    if (expansion.childIds.length > 64 || expansion.level > 3) {
      issues.push(issue("H106", "error", "Expansion exceeds depth/children limit", [id]));
    }
    if (expansion.status === "stale") {
      issues.push(issue("H104", "warning", "Expansion is stale", [id]));
    }
    if (expansion.status === "draft" && !expansion.anchor) {
      issues.push(issue("H109", "error", "Draft expansion has no anchor", [id]));
    }
    if (expansion.anchor) {
      const anchor = { x: expansion.anchor.x, y: expansion.anchor.y, width: 200, height: 64 };
      for (const otherId of Object.keys(objects)) {
        if (otherId === id || expansion.childIds.includes(otherId)) continue;
        const pos = snapshot.positions[otherId];
        const size = snapshot.doc.sizes[otherId];
        if (!pos || !size || objects[otherId]?.hidden) continue;
        const overlap =
          anchor.x < pos.x + size.width &&
          anchor.x + anchor.width > pos.x &&
          anchor.y < pos.y + size.height &&
          anchor.y + anchor.height > pos.y;
        if (overlap) {
          issues.push(issue("H110", "warning", "Draft anchor overlaps a block", [id, otherId]));
          break;
        }
      }
    }
    for (const childId of expansion.childIds) {
      const child = objects[childId];
      if (!child) {
        issues.push(issue("H102", "error", "Expansion child is missing", [id, childId]));
        continue;
      }
      if (child.parentId !== id) {
        issues.push(issue("H105", "error", "Child points to another parent", [id, childId]));
      }
      let current: string | undefined = id;
      const chain = new Set<string>();
      while (current) {
        if (current === childId) {
          issues.push(issue("H101", "error", "Hierarchy cycle", [id, childId]));
          break;
        }
        if (chain.has(current)) break;
        chain.add(current);
        current = objects[current]?.parentId;
      }
    }
  }
  return issues;
};
