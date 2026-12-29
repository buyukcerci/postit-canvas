import type { Point, Rect } from "./types";

/** Every note has the same size, so positions and frames can be computed without measuring the page. */
export const NOTE_WIDTH = 240;
export const NOTE_HEIGHT = 200;
export const GAP = 24;

export function noteRect(note: Point): Rect {
  return { x: note.x, y: note.y, width: NOTE_WIDTH, height: NOTE_HEIGHT };
}

export function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  );
}

/** The free place for `size` that is closest to `wanted`, looking in growing rings around it. */
export function findFreeSpot(
  size: { width: number; height: number },
  wanted: Point,
  taken: Rect[],
): Point {
  const isFree = (at: Point) => {
    const padded = {
      x: at.x - GAP / 2,
      y: at.y - GAP / 2,
      width: size.width + GAP,
      height: size.height + GAP,
    };
    return !taken.some((rect) => overlaps(rect, padded));
  };
  const step = (NOTE_WIDTH + GAP) / 2;
  for (let ring = 0; ring < 200; ring++) {
    const candidates: Point[] = [];
    for (let i = -ring; i <= ring; i++) {
      for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        candidates.push({ x: wanted.x + i * step, y: wanted.y + j * step });
      }
    }
    candidates.sort(
      (a, b) =>
        Math.hypot(a.x - wanted.x, a.y - wanted.y) - Math.hypot(b.x - wanted.x, b.y - wanted.y),
    );
    const free = candidates.find(isFree);
    if (free) return free;
  }
  return wanted;
}
