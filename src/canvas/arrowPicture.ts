import type { Point, Rect } from "../board/types";
import { drawHead, drawLine, middleOf, routeArrow } from "./arrowPath";
import type { CanvasEdge } from "./edges";

/** What is drawn of an arrow, in places of the canvas. */
export interface ArrowPicture {
  /** The corners from its start to its end. */
  points: Point[];
  /** The whole way, also where a head covers it. */
  way: string;
  /** What is seen of the way: it stops inside the heads. */
  line: string;
  heads: string[];
  middle: Point;
  /** How many arrows it stands for. */
  count: number;
}

export function pictureOf(data: NonNullable<CanvasEdge["data"]>, from: Rect, to: Rect): ArrowPicture {
  const { arrows, fromSide, toSide, headAtFrom, headAtTo } = data;
  const points = routeArrow({ rect: from, side: fromSide }, { rect: to, side: toSide });
  const heads = [];
  if (headAtTo) heads.push(drawHead(points));
  if (headAtFrom) heads.push(drawHead(points.toReversed()));
  return {
    points,
    way: drawLine(points),
    line: drawLine(points, { headAtStart: headAtFrom, headAtEnd: headAtTo }),
    heads,
    middle: middleOf(points),
    count: arrows.length,
  };
}
