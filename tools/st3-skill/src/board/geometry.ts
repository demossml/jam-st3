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

export const segmentHitsRect = (
  a: { x: number; y: number },
  b: { x: number; y: number },
  rect: IRect,
) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const checks: Array<[number, number]> = [
    [-dx, a.x - rect.x],
    [dx, rect.x + rect.width - a.x],
    [-dy, a.y - rect.y],
    [dy, rect.y + rect.height - a.y],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
};

export type IPoint = { x: number; y: number };

export const sidePoint = (rect: IRect, side: "n" | "e" | "s" | "w"): IPoint => {
  if (side === "n") return { x: rect.x + rect.width / 2, y: rect.y };
  if (side === "s")
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height };
  if (side === "e")
    return { x: rect.x + rect.width, y: rect.y + rect.height / 2 };
  return { x: rect.x, y: rect.y + rect.height / 2 };
};

export const sideNormal = (side: "n" | "e" | "s" | "w"): IPoint => {
  if (side === "n") return { x: 0, y: -1 };
  if (side === "s") return { x: 0, y: 1 };
  if (side === "e") return { x: 1, y: 0 };
  return { x: -1, y: 0 };
};

const elbowPoints = (
  a: IPoint,
  b: IPoint,
  fromNormal: IPoint,
  toNormal: IPoint,
): IPoint[] => {
  const stub = 24;
  const a2 = { x: a.x + fromNormal.x * stub, y: a.y + fromNormal.y * stub };
  const b2 = { x: b.x + toNormal.x * stub, y: b.y + toNormal.y * stub };
  const fromHorizontal = Math.abs(fromNormal.x) > 0.5;
  const toHorizontal = Math.abs(toNormal.x) > 0.5;
  let points: IPoint[];
  if (fromHorizontal && toHorizontal) {
    const midX = (a2.x + b2.x) / 2;
    points = [a, a2, { x: midX, y: a2.y }, { x: midX, y: b2.y }, b2, b];
  } else if (!fromHorizontal && !toHorizontal) {
    const midY = (a2.y + b2.y) / 2;
    points = [a, a2, { x: a2.x, y: midY }, { x: b2.x, y: midY }, b2, b];
  } else if (fromHorizontal) {
    points = [a, a2, { x: a2.x, y: b2.y }, b2, b];
  } else {
    points = [a, a2, { x: b2.x, y: a2.y }, b2, b];
  }
  return points.filter(
    (point, index) =>
      index === 0 ||
      Math.hypot(
        point.x - points[index - 1]!.x,
        point.y - points[index - 1]!.y,
      ) > 0.5,
  );
};

const isCollinear = (previous: IPoint, point: IPoint, next: IPoint) =>
  (previous.x === point.x && point.x === next.x) ||
  (previous.y === point.y && point.y === next.y);

const simplifyRoute = (points: IPoint[]): IPoint[] => {
  const out: IPoint[] = [];
  for (const point of points) {
    const last = out.at(-1);
    if (last && last.x === point.x && last.y === point.y) continue;
    out.push({ x: point.x, y: point.y });
  }
  let index = 1;
  while (index < out.length - 1) {
    if (isCollinear(out[index - 1]!, out[index]!, out[index + 1]!)) {
      out.splice(index, 1);
    } else {
      index += 1;
    }
  }
  return out;
};

const stubFor = (
  route: IPoint[],
  at: number,
  normal: IPoint,
): IPoint | null => {
  const point = route[at]!;
  const neighbor = at === 0 ? route[1]! : route[route.length - 2]!;
  if (normal.x !== 0 && neighbor.y !== point.y) {
    return { x: point.x + normal.x * 24, y: point.y };
  }
  if (normal.y !== 0 && neighbor.x !== point.x) {
    return { x: point.x, y: point.y + normal.y * 24 };
  }
  return null;
};

const normalizeRoute = (
  input: IPoint[],
  startNormal: IPoint,
  endNormal: IPoint,
): IPoint[] => {
  if (input.length < 2) return input;
  const route = input.map(point => ({ ...point }));
  const startStub = stubFor(route, 0, startNormal);
  if (startStub) route.splice(1, 0, startStub);
  const endStub = stubFor(route, route.length - 1, endNormal);
  if (endStub) route.splice(route.length - 1, 0, endStub);
  return simplifyRoute(route);
};

export const elbowRoute = (
  start: IPoint,
  end: IPoint,
  startNormal: IPoint,
  endNormal: IPoint,
  waypoints?: IPoint[],
): IPoint[] => {
  const base =
    waypoints === undefined
      ? [
          start,
          ...elbowPoints(start, end, startNormal, endNormal).slice(1, -1),
          end,
        ]
      : [start, ...waypoints, end];
  return simplifyRoute(normalizeRoute(base, startNormal, endNormal));
};
