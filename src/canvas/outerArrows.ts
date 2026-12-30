import { Position, type Transform } from "@xyflow/react";
import { centerOf, overlaps, padded, union } from "../board/geometry";
import type { Rect } from "../board/types";
import { LINE_REACH } from "./arrowPath";
import type { CanvasEdge } from "./edges";
import { CENTER, type CanvasNode } from "./nodes";

/*
 * React Flow draws an arrow only while the box around its two ends is in view, but
 * an arrow that goes around a note leaves this box. While nothing else of it is in
 * view, it ends for React Flow at a hidden node that is everywhere. Its data say
 * where it really ends.
 */

const FAR = 1e9;
const EVERYWHERE = { width: 2 * FAR, height: 2 * FAR };
export const everywhere: CanvasNode = {
  id: "everywhere",
  type: "note",
  position: { x: -FAR, y: -FAR },
  ...EVERYWHERE,
  measured: EVERYWHERE,
  handles: [{ id: CENTER, type: "source", position: Position.Top, x: FAR, y: FAR, width: 0, height: 0 }],
  hidden: true,
  selectable: false,
  // A hidden node is never drawn, so nothing reads the note.
  data: { note: null!, editing: null, isTarget: false },
};

/** Where an arrow ends, and the box around both of its ends. */
export interface ArrowBox {
  target: Rect;
  both: Rect;
}

export function arrowBoxes(nodes: CanvasNode[], edges: CanvasEdge[]): ArrowBox[] {
  const boxes = new Map<string, Rect>();
  for (const { id, position, width, height } of nodes) {
    boxes.set(id, { x: position.x, y: position.y, width: width!, height: height! });
  }
  return edges.map((edge) => {
    const target = boxes.get(edge.target)!;
    return { target, both: union(boxes.get(edge.source)!, target) };
  });
}

/** The places in the list of the arrows that may be in view although the box is not. */
export function findOuterArrows(
  boxes: ArrowBox[],
  { transform: [x, y, zoom], width, height }: { transform: Transform; width: number; height: number },
): number[] {
  const view = { x: -x / zoom, y: -y / zoom, width: width / zoom, height: height / zoom };
  const nearby = padded(view, LINE_REACH);
  const found: number[] = [];
  boxes.forEach(({ both }, index) => {
    if (overlaps(both, nearby) && !overlaps(both, view)) found.push(index);
  });
  return found;
}

/**
 * Gives the same edges, but React Flow draws the outer ones wherever they are. As in
 * edges.ts, an arrow that has not changed keeps its identity, so it is not worked out again.
 */
export function createOuterEdgeBuilder(): (
  edges: CanvasEdge[],
  boxes: ArrowBox[],
  outer: number[],
) => CanvasEdge[] {
  const known = new WeakMap<CanvasEdge, CanvasEdge>();

  return (edges, boxes, outer) => {
    if (outer.length === 0) return edges;
    const next = [...edges];
    for (const index of outer) {
      const edge = edges[index]!;
      const toMiddle = centerOf(boxes[index]!.target);
      const old = known.get(edge);
      const before = old?.data!.toMiddle;
      const same = before && before.x === toMiddle.x && before.y === toMiddle.y;
      next[index] = same
        ? old!
        : { ...edge, target: everywhere.id, data: { ...edge.data!, toMiddle } };
      known.set(edge, next[index]);
    }
    return next;
  };
}
