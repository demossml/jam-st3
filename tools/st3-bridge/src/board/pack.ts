import { tooClose, type IRect } from "./geometry";

const STEP = 24;

export const findFreeOrigin = (
  occupied: IRect[],
  size: { width: number; height: number },
  gap: number,
) => {
  const maxX = Math.max(0, ...occupied.map(rect => rect.x + rect.width));
  const maxY = Math.max(0, ...occupied.map(rect => rect.y + rect.height));
  const candidate = { x: 0, y: 0, ...size };
  for (let y = 0; y <= maxY + gap; y += STEP) {
    for (let x = 0; x <= maxX + gap; x += STEP) {
      candidate.x = x;
      candidate.y = y;
      if (!occupied.some(rect => tooClose(rect, candidate, gap)))
        return { x, y };
    }
  }
  return { x: 0, y: maxY + gap };
};
