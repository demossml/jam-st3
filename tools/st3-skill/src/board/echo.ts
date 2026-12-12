export type IEchoFilter = {
  mark: (rev: number, ids: string[]) => void;
  shouldEmit: (rev: number, ids: string[]) => boolean;
};

export const createEchoFilter = (options?: {
  windowMs?: number;
  now?: () => number;
}): IEchoFilter => {
  const windowMs = options?.windowMs ?? 2_000;
  const now = options?.now ?? Date.now;
  let ownRev = -1;
  let ownIds = new Set<string>();
  let markedAt = 0;
  return {
    mark: (rev, ids) => {
      ownRev = rev;
      ownIds = new Set(ids);
      markedAt = now();
    },
    shouldEmit: (rev, ids) => {
      if (rev === ownRev) return false;
      if (now() - markedAt > windowMs) return true;
      return ids.some(id => !ownIds.has(id));
    },
  };
};
