import type { EdgeProps } from "@xyflow/react";
import { memo } from "react";
import { leavePoint } from "../board/geometry";
import type { Point } from "../board/types";
import type { CanvasEdge } from "./edges";

const GAP = 5;
const HEAD_LENGTH = 13;
const HEAD_WIDTH = 11;

export const ArrowEdge = memo(function ArrowEdge(props: EdgeProps<CanvasEdge>) {
  const from = { x: props.sourceX, y: props.sourceY };
  const to = { x: props.targetX, y: props.targetY };
  const { arrows, fromSize, toSize, headAtFrom, headAtTo } = props.data!;
  const start = leavePoint(from, fromSize, to, GAP);
  const end = leavePoint(to, toSize, from, GAP);
  const line = `M${start.x},${start.y}L${end.x},${end.y}`;

  return (
    <>
      <path className="react-flow__edge-path arrow-line" d={line} />
      {headAtTo && <path className="arrow-head" d={head(start, end)} />}
      {headAtFrom && <path className="arrow-head" d={head(end, start)} />}
      {/* Wide and invisible, so that the thin line is easy to click. */}
      <path className="arrow-target" d={line} />
      {arrows.length > 1 && (
        <g transform={`translate(${(start.x + end.x) / 2},${(start.y + end.y) / 2})`}>
          <title>Expand the group to see each of these arrows</title>
          <circle className="arrow-count" r={11} />
          <text className="arrow-count-text" textAnchor="middle" dy="0.35em">
            {arrows.length}
          </text>
        </g>
      )}
    </>
  );
});

/** A triangle with its tip at `tip`. */
function head(from: Point, tip: Point): string {
  const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const ux = (tip.x - from.x) / length;
  const uy = (tip.y - from.y) / length;
  const base = { x: tip.x - ux * HEAD_LENGTH, y: tip.y - uy * HEAD_LENGTH };
  const side = { x: (-uy * HEAD_WIDTH) / 2, y: (ux * HEAD_WIDTH) / 2 };
  return (
    `M${tip.x},${tip.y}` +
    `L${base.x + side.x},${base.y + side.y}` +
    `L${base.x - side.x},${base.y - side.y}Z`
  );
}
