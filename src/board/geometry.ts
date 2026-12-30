import type { Point, Rect, Side } from "./types";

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

/** How much of the canvas both boxes cover. */
export function overlapOf(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, width) * Math.max(0, height);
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

export const sides: Side[] = ["right", "left", "bottom", "top"];

/** The middle of a side, or a place that far outside of it. */
export function dotOf(rect: Rect, side: Side, outside = 0): Point {
  const { x, y } = centerOf(rect);
  switch (side) {
    case "right":
      return { x: rect.x + rect.width + outside, y };
    case "left":
      return { x: rect.x - outside, y };
    case "bottom":
      return { x, y: rect.y + rect.height + outside };
    case "top":
      return { x, y: rect.y - outside };
  }
}

/** The side whose dot is closest to a point. */
export function nearestSide(rect: Rect, point: Point): Side {
  const distance = (side: Side) => {
    const dot = dotOf(rect, side);
    return Math.hypot(dot.x - point.x, dot.y - point.y);
  };
  return sides.reduce((best, side) => (distance(side) < distance(best) ? side : best));
}

/** How far a box lies away from a side of another one. Negative when it does not lie on that side. */
export function distanceFrom(rect: Rect, side: Side, other: Rect): number {
  switch (side) {
    case "right":
      return other.x - (rect.x + rect.width);
    case "left":
      return rect.x - (other.x + other.width);
    case "bottom":
      return other.y - (rect.y + rect.height);
    case "top":
      return rect.y - (other.y + other.height);
  }
}

/** The side that looks towards the other box. Of two boxes the sides always look at each other. */
export function facingSide(rect: Rect, other: Rect): Side {
  return sides.reduce((best, side) =>
    distanceFrom(rect, side, other) > distanceFrom(rect, best, other) ? side : best,
  );
}

/** The free space between two boxes, seen from the side or from above. Zero or less when they touch. */
export function spaceBetween(a: Rect, b: Rect): number {
  return Math.max(...sides.map((side) => distanceFrom(a, side, b)));
}

/** Of the places on a grid around `wanted` the closest one that is free, looking in growing rings. */
export function nearestPlace(
  wanted: Point,
  rings: number,
  isFree: (at: Point) => boolean,
): Point | undefined {
  for (let ring = 0; ring < rings; ring++) {
    for (const step of stepsOf(ring)) {
      const at = { x: wanted.x + step.x, y: wanted.y + step.y };
      if (isFree(at)) return at;
    }
  }
  return undefined;
}

const ringSteps: Point[][] = [];

/** The steps from the middle to the places on a ring, the closest first. They are kept for the next search. */
function stepsOf(ring: number): Point[] {
  const known = ringSteps[ring];
  if (known) return known;
  const length = (NOTE_WIDTH + GAP) / 2;
  const steps: Point[] = [];
  for (let i = -ring; i <= ring; i++) {
    const isEnd = Math.abs(i) === ring;
    for (let j = -ring; j <= ring; j += isEnd ? 1 : 2 * ring) {
      steps.push({ x: i * length, y: j * length });
    }
  }
  steps.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
  ringSteps[ring] = steps;
  return steps;
}

/** A part of the canvas that may go on without an end. Its edges do not belong to it. */
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Whether all of the second area is in the first one. */
export function includes(area: Area, { left, top, right, bottom }: Area): boolean {
  return area.left <= left && area.top <= top && area.right >= right && area.bottom >= bottom;
}

/** Of all places that are in none of the areas the closest one to `wanted`. */
export function closestOutside(wanted: Point, areas: Area[]): Point | undefined {
  // The closest place is straight above, below or beside, or else on a left or right edge.
  const lines = [...new Set([wanted.x, ...areas.flatMap(({ left, right }) => [left, right])])]
    .filter(Number.isFinite)
    .sort((a, b) => Math.abs(a - wanted.x) - Math.abs(b - wanted.x));
  const byTop = areas.toSorted((a, b) => a.top - b.top);
  const byBottom = areas.toSorted((a, b) => b.bottom - a.bottom);
  let closest: Point | undefined;
  let distance = Infinity;
  for (const x of lines) {
    const across = Math.abs(x - wanted.x);
    if (across >= distance) break;
    let [up, down] = [wanted.y, wanted.y];
    for (const { left, top, right, bottom } of byTop) {
      if (left < x && x < right && top < down && down < bottom) down = bottom;
    }
    for (const { left, top, right, bottom } of byBottom) {
      if (left < x && x < right && top < up && up < bottom) up = top;
    }
    for (const y of [down, up]) {
      const length = Math.hypot(across, y - wanted.y);
      if (length < distance) [closest, distance] = [{ x, y }, length];
    }
  }
  return closest;
}

/** The box with some space on every side. */
export function padded({ x, y, width, height }: Rect, space: number): Rect {
  return { x: x - space, y: y - space, width: width + 2 * space, height: height + 2 * space };
}

/**
 * Boxes on the canvas, sorted into cells about as large as a note. To find out whether
 * a place is taken, only the boxes in the cells there have to be looked at.
 */
export class Boxes {
  private cells = new Map<number, Map<number, Rect[]>>();
  /** Boxes over very many cells. There are few of them. */
  private large: Rect[] = [];

  constructor(boxes: Rect[] = []) {
    for (const box of boxes) this.add(box);
  }

  add(box: Rect): void {
    const { left, top, right, bottom } = cellsOf(box);
    if ((right - left + 1) * (bottom - top + 1) > 4000) {
      this.large.push(box);
      return;
    }
    for (let x = left; x <= right; x++) {
      const column = this.cells.get(x) ?? new Map<number, Rect[]>();
      this.cells.set(x, column);
      for (let y = top; y <= bottom; y++) {
        const cell = column.get(y);
        if (cell) cell.push(box);
        else column.set(y, [box]);
      }
    }
  }

  /** Whether one of the boxes overlaps this one. */
  meet(box: Rect): boolean {
    const { left, top, right, bottom } = cellsOf(box);
    const all = (right - left + 1) * (bottom - top + 1) > 4000;
    if (all) return this.all().some((other) => overlaps(other, box));
    for (let x = left; x <= right; x++) {
      const column = this.cells.get(x);
      if (!column) continue;
      for (let y = top; y <= bottom; y++) {
        if (column.get(y)?.some((other) => overlaps(other, box))) return true;
      }
    }
    return this.large.some((other) => overlaps(other, box));
  }

  private all(): Rect[] {
    const columns = [...this.cells.values()].flatMap((column) => [...column.values()]);
    return [...columns.flat(), ...this.large];
  }
}

function cellsOf({ x, y, width, height }: Rect): Area {
  return {
    left: Math.floor(x / NOTE_WIDTH),
    top: Math.floor(y / NOTE_HEIGHT),
    right: Math.floor((x + width) / NOTE_WIDTH),
    bottom: Math.floor((y + height) / NOTE_HEIGHT),
  };
}

/** The free place for `size` that is closest to `wanted`. */
export function findFreeSpot(
  size: { width: number; height: number },
  wanted: Point,
  taken: Rect[] | Boxes,
): Point {
  const boxes = taken instanceof Boxes ? taken : new Boxes(taken);
  const isFree = ({ x, y }: Point) =>
    !boxes.meet(padded({ x, y, width: size.width, height: size.height }, GAP / 2));
  return nearestPlace(wanted, 200, isFree) ?? wanted;
}
