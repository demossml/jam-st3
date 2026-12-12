import type { IBoardSnapshot } from "../protocol/types";
import type { IScene } from "./draw";
import {
  intersects,
  isContainerKind,
  isDiagnosticId,
  rectOf,
  tooClose,
  type IRect,
} from "./geometry";

export type ICollision = { a: string; b: string; overlap: boolean };

export const snapshotBoxes = (snapshot: IBoardSnapshot) =>
  Object.keys(snapshot.doc.objects)
    .map(id => {
      const object = snapshot.doc.objects[id];
      const position = snapshot.positions[id];
      const size = snapshot.doc.sizes[id];
      if (!object || !position || !size) return null;
      if (isContainerKind(object.kind) || isDiagnosticId(id)) return null;
      return { id, rect: rectOf(position, size) };
    })
    .filter((entry): entry is { id: string; rect: IRect } => entry !== null);

export const collisionPairs = (
  snapshot: IBoardSnapshot,
  ids?: Set<string>,
): ICollision[] => {
  const boxes = snapshotBoxes(snapshot);
  const result: ICollision[] = [];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const left = boxes[i]!;
      const right = boxes[j]!;
      if (ids && !ids.has(left.id) && !ids.has(right.id)) continue;
      const overlap = intersects(left.rect, right.rect);
      const close = tooClose(left.rect, right.rect);
      if (overlap || close) {
        result.push({ a: left.id, b: right.id, overlap });
      }
    }
  }
  return result;
};

export const assertClear = (
  snapshot: IBoardSnapshot,
  ids: Set<string>,
  label: string,
) => {
  const hits = collisionPairs(snapshot, ids);
  if (hits.length === 0) return;
  const first = hits[0]!;
  const kind = first.overlap ? "overlap" : "gap below minimum";
  throw new Error(
    `${label} rejected: ${kind} ${first.a} <-> ${first.b} (${hits.length} conflict(s))`,
  );
};

export const sceneBoxes = (scene: IScene) =>
  scene.objects.map(object => rectOf(object.position, object.size));

export const sceneBounds = (scene: IScene) => {
  const boxes = sceneBoxes(scene);
  if (boxes.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  const minX = Math.min(...boxes.map(box => box.x));
  const minY = Math.min(...boxes.map(box => box.y));
  const maxX = Math.max(...boxes.map(box => box.x + box.width));
  const maxY = Math.max(...boxes.map(box => box.y + box.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
};

export const shiftScene = (scene: IScene, dx: number, dy: number): IScene => ({
  ...scene,
  objects: scene.objects.map(object => ({
    ...object,
    position: { x: object.position.x + dx, y: object.position.y + dy },
  })),
  connectors: scene.connectors.map(connector =>
    connector.waypoints
      ? {
          ...connector,
          waypoints: connector.waypoints.map(point => ({
            x: point.x + dx,
            y: point.y + dy,
          })),
        }
      : connector,
  ),
});
