export type ISettleGate = {
  noteWrite: (rev: number) => void;
  canReapply: (rev: number) => boolean;
};

const NO_WRITE = -1;

export const createSettleGate = (options?: {
  windowMs?: number;
  now?: () => number;
}): ISettleGate => {
  const windowMs = options?.windowMs ?? 1_500;
  const now = options?.now ?? Date.now;
  let lastRev = NO_WRITE;
  let lastAt = 0;
  return {
    noteWrite: rev => {
      lastRev = rev;
      lastAt = now();
    },
    canReapply: rev => {
      if (lastRev === NO_WRITE) return true;
      if (rev !== lastRev) return false;
      return now() - lastAt >= windowMs;
    },
  };
};
