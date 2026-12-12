export const MIN_GAP = 56;
export const ARROW_LANE = 72;
export const DIAGRAM_GAP = 120;

export type IRect = { x: number; y: number; width: number; height: number };

export const rectOf = (
  position: { x: number; y: number },
  size: { width: number; height: number },
): IRect => ({ x: position.x, y: position.y, ...size });

export const axisGap = (a: IRect, b: IRect) => ({
  x: Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width),
  y: Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height),
});

export const intersects = (a: IRect, b: IRect) => {
  const gap = axisGap(a, b);
  return gap.x < 0 && gap.y < 0;
};

export const tooClose = (a: IRect, b: IRect, minGap = MIN_GAP) => {
  const gap = axisGap(a, b);
  return gap.x < minGap && gap.y < minGap;
};

export const isContainerKind = (kind: string) => kind === "section";

export const DIAGNOSTIC_PREFIX = "st3/diagnostics";

export const isDiagnosticId = (id: string) => id.startsWith(DIAGNOSTIC_PREFIX);
