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

/** The smallest box around both. */
export function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

export function contains(rect: Rect, point: Point): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

export function centerOf(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** Where a line from the middle of a box towards `target` leaves the box, `gap` outside of it. */
export function leavePoint(
  center: Point,
  size: { width: number; height: number },
  target: Point,
  gap: number,
): Point {
  const dx = target.x - center.x;
  const dy = target.y - center.y;
  const distance = Math.hypot(dx, dy);
  if (distance === 0) return center;
  const share = Math.min(
    dx === 0 ? Infinity : size.width / 2 / Math.abs(dx),
    dy === 0 ? Infinity : size.height / 2 / Math.abs(dy),
  );
  // Never past the middle between the two, also when the boxes overlap.
  const part = Math.min(share + gap / distance, 0.5);
  return { x: center.x + dx * part, y: center.y + dy * part };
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
