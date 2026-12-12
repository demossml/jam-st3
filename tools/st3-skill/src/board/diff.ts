import type { IBoardSnapshot } from "../protocol/types";

export type ISnapshotDiff = {
  added: string[];
  changed: string[];
  removed: string[];
  connectorsChanged: boolean;
  reordered: boolean;
};

const same = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);

const entry = (snapshot: IBoardSnapshot, id: string) => ({
  object: snapshot.doc.objects[id],
  size: snapshot.doc.sizes[id],
  position: snapshot.positions[id],
});

const objectIds = (snapshot: IBoardSnapshot | null) =>
  new Set(snapshot?.doc.order ?? []);

const changedIds = (
  before: IBoardSnapshot,
  after: IBoardSnapshot,
  previous: Set<string>,
) =>
  [...objectIds(after)].filter(
    id => previous.has(id) && !same(entry(before, id), entry(after, id)),
  );

export const diffSnapshots = (
  before: IBoardSnapshot | null,
  after: IBoardSnapshot,
): ISnapshotDiff => {
  const previous = objectIds(before);
  const next = objectIds(after);
  const added = [...next].filter(id => !previous.has(id));
  const removed = [...previous].filter(id => !next.has(id));
  return {
    added,
    changed: before ? changedIds(before, after, previous) : [],
    removed,
    connectorsChanged:
      !before || !same(before.doc.connectors, after.doc.connectors),
    reordered: before ? !same(before.doc.order, after.doc.order) : false,
  };
};

export const isSemanticChange = (diff: ISnapshotDiff) =>
  diff.added.length > 0 ||
  diff.changed.length > 0 ||
  diff.removed.length > 0 ||
  diff.connectorsChanged;
