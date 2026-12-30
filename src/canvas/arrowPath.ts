import { distanceFrom, dotOf, facingSide, spaceBetween, union } from "../board/geometry";
import type { Point, Rect, Side } from "../board/types";

/** An arrow meets the dot from straight outside, and turns only this far away from the note. */
const MARGIN = 30;
/** Between the dot and the tip. */
const GAP = 5;
const BEND = 24;
const HEAD_LENGTH = 13;
const HEAD_WIDTH = 11;
/** From the tip to where the head ends. A line without a head needs as much to be seen. */
export const END_LENGTH = HEAD_LENGTH;
/** A click this far beside the thin line still counts, see .arrow-target in styles.css. */
const CLICK_REACH = 9;
/** How far the short line through two dots that lie on each other goes into each note. */
const THROUGH = 18;
/** How far an arrow can reach out of the box around its two ends, with the number on it. */
export const LINE_REACH = MARGIN + CLICK_REACH + 3;

export interface ArrowEnd {
  rect: Rect;
  /** Null takes the side that faces the other end, or one in sight when that is under the other end. */
  side: Side | null;
}

type Sides = [from: Side, to: Side];

/**
 * The corners of an arrow, from its start to its end. It leaves and meets the
 * notes at a right angle and goes around both of them where they are in the way.
 * Where a chosen dot cannot be reached, it lies on the notes, see arrowsOnTop.ts.
 */
export function routeArrow(from: ArrowEnd, to: ArrowEnd): Point[] {
  const space = spaceBetween(from.rect, to.rect);
  const room = Math.max(0, Math.min(MARGIN, space / 2));
  const findWay = ([fromSide, toSide]: Sides) =>
    findDirectWay(from.rect, fromSide, to.rect, toSide, room) ??
    findWayAround(from.rect, fromSide, to.rect, toSide);

  let sides = facingSides(from, to, room);
  let way: Point[] | null = null;
  if (space <= 0) {
    const ways = openSides(from, to, sides).map((sides) => ({ sides, way: findWay(sides) }));
    for (const other of ways) {
      if (!other.way || (way && lengthOf(way) <= lengthOf(other.way))) continue;
      ({ sides, way } = other);
    }
  } else {
    way = findWay(sides);
  }
  const startDot = dotOf(from.rect, sides[0]);
  const endDot = dotOf(to.rect, sides[1]);
  // A dot under the other note cannot be reached.
  if (!way) {
    // The mouse, while an arrow is dragged, has no size and nothing to go into.
    const isShort = distance(startDot, endDot) < 2 * HEAD_LENGTH && to.rect.width > 0;
    return isShort ? wayThrough(from.rect, sides[0], to.rect, sides[1]) : [startDot, endDot];
  }

  const tip = (dot: Point, next: Point) =>
    towards(dot, next, Math.min(GAP, distance(dot, next) / 2));
  const points = [tip(startDot, way[0]!), ...way, tip(endDot, way.at(-1)!)];
  return points.filter((point, index) => index === 0 || distance(point, points[index - 1]!) > 0.01);
}

/** For dots that lie on each other: out of the one note and into the other, through both dots. */
function wayThrough(a: Rect, aSide: Side, b: Rect, bSide: Side): Point[] {
  const [start, end] = [dotOf(a, aSide), dotOf(b, bSide)];
  const reach = THROUGH + distance(start, end) / 2;
  // On the same side the inside of both is the same, so it comes from outside.
  return [
    dotOf(a, aSide, aSide === bSide ? reach : -reach),
    { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
    dotOf(b, bSide, -reach),
  ];
}

function findDirectWay(a: Rect, aSide: Side, b: Rect, bSide: Side, room: number): Point[] | null {
  for (const margin of [MARGIN, room]) {
    const way = [dotOf(a, aSide, margin), dotOf(b, bSide, margin)] as const;
    if (margin > 0 && isFree(...way, [grow(a, margin), grow(b, margin)])) return [...way];
  }
  return null;
}

function findWayAround(a: Rect, aSide: Side, b: Rect, bSide: Side): Point[] | null {
  const boxes = [grow(a, MARGIN), grow(b, MARGIN)];
  const ways = waysOut(a, aSide, b).flatMap((start) =>
    waysOut(b, bSide, a).map((end) => [
      ...start.slice(0, -1),
      ...shortestWay(start.at(-1)!, end.at(-1)!, boxes),
      ...end.toReversed().slice(1),
    ]),
  );
  if (ways.length === 0) return null;
  return ways.reduce((best, way) => (lengthOf(way) < lengthOf(best) ? way : best));
}

/**
 * From a dot to a place at the full margin from both notes. Next to the other
 * note the line first has to follow the side, one way or the other. There is no
 * way when the other note lies on the dot.
 */
function waysOut(rect: Rect, side: Side, other: Rect): Point[][] {
  const room = distanceFrom(rect, side, other);
  // With room before the other note, the line should not brush its corner either.
  const obstacle = room > 0 ? grow(other, GAP) : other;
  const isAhead = !isFree(dotOf(rect, side), dotOf(rect, side, 2 * MARGIN), [obstacle]);
  const margin = isAhead ? room / 2 : MARGIN;
  if (margin <= 0) return [];
  const start = dotOf(rect, side, margin);
  if (isFree(start, start, [grow(other, MARGIN)])) return [[start]];

  const both = grow(union(rect, other), MARGIN);
  const ends =
    side === "left" || side === "right"
      ? [{ x: start.x, y: both.y }, { x: start.x, y: both.y + both.height }]
      : [{ x: both.x, y: start.y }, { x: both.x + both.width, y: start.y }];
  // Better away from the other note than close along it.
  const away = ends.filter((end) => isFree(towards(start, end, GAP), end, [grow(other, GAP)]));
  const open = away.length > 0 ? away : ends.filter((end) => isFree(start, end, [other]));
  return open.map((end) => [start, end]);
}

function facingSides(from: ArrowEnd, to: ArrowEnd, margin: number): Sides {
  // Next to a chosen dot, the other end looks at the place where the line leaves that dot.
  const seen = ({ rect, side }: ArrowEnd): Rect =>
    side ? { ...dotOf(rect, side, margin), width: 0, height: 0 } : rect;
  return [
    from.side ?? facingSide(from.rect, seen(to)),
    to.side ?? facingSide(to.rect, seen(from)),
  ];
}

/**
 * For ends that lie on each other: the sides where the arrow can be seen. These are
 * the facing ones when they are free, or else all that are. The user's own dots stay.
 */
function openSides(from: ArrowEnd, to: ArrowEnd, facing: Sides): Sides[] {
  const all: Side[] = ["right", "left", "bottom", "top"];
  const pairs = (from.side ? [from.side] : all).flatMap((fromSide) =>
    (to.side ? [to.side] : all).map((toSide): Sides => [fromSide, toSide]),
  );
  // Better with room for the head than close along the edge of the other end.
  for (const room of [HEAD_WIDTH / 2, 0]) {
    const isOpen = (rect: Rect, side: Side, other: Rect) =>
      isFree(dotOf(rect, side), dotOf(rect, side, GAP + HEAD_LENGTH), [grow(other, room)]);
    const areOpen = ([fromSide, toSide]: Sides) =>
      (from.side !== null || isOpen(from.rect, fromSide, to.rect)) &&
      (to.side !== null || isOpen(to.rect, toSide, from.rect));
    if (areOpen(facing)) return [facing];
    const open = pairs.filter(areOpen);
    if (open.length > 0) return open;
  }
  return [];
}

function grow({ x, y, width, height }: Rect, by: number): Rect {
  return { x: x - by, y: y - by, width: width + 2 * by, height: height + 2 * by };
}

function lengthOf(points: Point[]): number {
  return points.slice(1).reduce((sum, point, index) => sum + distance(points[index]!, point), 0);
}

function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Like a string pulled tight around the boxes: it can only turn at their corners. */
function shortestWay(start: Point, end: Point, boxes: Rect[]): Point[] {
  if (isFree(start, end, boxes)) return [start, end];
  const corners = boxes.flatMap(({ x, y, width, height }) => [
    { x, y },
    { x: x + width, y },
    { x, y: y + height },
    { x: x + width, y: y + height },
  ]);
  // Dijkstra's algorithm. With ten places at most, a plain list is fast enough.
  const open = new Set([start, ...corners, end].map((at) => ({ at, length: Infinity, way: [at] })));
  const [first] = open;
  first!.length = 0;
  while (open.size > 0) {
    const place = [...open].reduce((best, other) => (other.length < best.length ? other : best));
    if (place.at === end && place.length < Infinity) return place.way;
    open.delete(place);
    for (const next of open) {
      const length = place.length + distance(place.at, next.at);
      if (length >= next.length || !isFree(place.at, next.at, boxes)) continue;
      next.length = length;
      next.way = [...place.way, next.at];
    }
  }
  return [start, end];
}

/** Whether the notes would hide a part of the line, which lies under them. Close along an edge counts as well. */
export function isUnder(points: Point[], rects: Rect[]): boolean {
  const boxes = rects.map((rect) => grow(rect, 1));
  return points.some((point, index) => index > 0 && !isFree(points[index - 1]!, point, boxes));
}

/** Whether the straight line between two points stays out of the boxes. It may run along their edges. */
function isFree(a: Point, b: Point, boxes: Rect[]): boolean {
  return boxes.every((box) => {
    const { x, y, width, height } = grow(box, -0.01);
    // The part of the line, from 0 to 1, that lies between the left and right side and between top and bottom.
    let [enter, leave] = [0, 1];
    for (const [at, step, low, high] of [
      [a.x, b.x - a.x, x, x + width],
      [a.y, b.y - a.y, y, y + height],
    ] as const) {
      if (step === 0) {
        if (at <= low || at >= high) return true;
        continue;
      }
      const [one, two] = [(low - at) / step, (high - at) / step];
      enter = Math.max(enter, Math.min(one, two));
      leave = Math.min(leave, Math.max(one, two));
    }
    return enter >= leave;
  });
}

/** The line through the points, with round corners. */
export function drawLine(points: Point[]): string {
  const last = points.length - 1;
  let line = `M${points[0]!.x},${points[0]!.y}`;
  for (let index = 1; index < last; index++) {
    const [before, corner, after] = [points[index - 1]!, points[index]!, points[index + 1]!];
    // Two corners share the line between them. At the ends the head gets a straight piece.
    const room = (length: number, isEnd: boolean) =>
      isEnd ? Math.max(length - HEAD_LENGTH, length / 2) : length / 2;
    const bend = Math.min(
      BEND,
      room(distance(before, corner), index === 1),
      room(distance(corner, after), index === last - 1),
    );
    const start = towards(corner, before, bend);
    const end = towards(corner, after, bend);
    line += `L${start.x},${start.y}Q${corner.x},${corner.y} ${end.x},${end.y}`;
  }
  return `${line}L${points[last]!.x},${points[last]!.y}`;
}

function towards(from: Point, to: Point, length: number): Point {
  const part = length / (distance(from, to) || 1);
  return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
}

/** The triangle at the end of the points. */
export function drawHead(points: Point[]): string {
  const [from, tip] = [points.at(-2) ?? points[0]!, points.at(-1)!];
  const base = towards(tip, from, HEAD_LENGTH);
  const length = distance(from, tip) || 1;
  const side = {
    x: (-(tip.y - from.y) / length) * (HEAD_WIDTH / 2),
    y: ((tip.x - from.x) / length) * (HEAD_WIDTH / 2),
  };
  return (
    `M${tip.x},${tip.y}` +
    `L${base.x + side.x},${base.y + side.y}` +
    `L${base.x - side.x},${base.y - side.y}Z`
  );
}

/** The place in the middle of the line. */
export function middleOf(points: Point[]): Point {
  let rest = lengthOf(points) / 2;
  for (let index = 0; index < points.length - 1; index++) {
    const length = distance(points[index]!, points[index + 1]!);
    if (rest <= length) return towards(points[index]!, points[index + 1]!, rest);
    rest -= length;
  }
  return points.at(-1)!;
}
