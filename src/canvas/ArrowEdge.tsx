import type { EdgeProps } from "@xyflow/react";
import { memo } from "react";
import type { Rect } from "../board/types";
import { drawHead, drawLine, middleOf, routeArrow } from "./arrowPath";
import type { CanvasEdge } from "./edges";

/** The box around the middle of a node, which is all that React Flow tells about it here. */
function boxAround(x: number, y: number, { width, height }: { width: number; height: number }): Rect {
  return { x: x - width / 2, y: y - height / 2, width, height };
}

export const ArrowEdge = memo(function ArrowEdge(props: EdgeProps<CanvasEdge>) {
  const { arrows, fromSize, toSize, fromSide, toSide, headAtFrom, headAtTo, toMiddle } = props.data!;
  const points = routeArrow(
    { rect: boxAround(props.sourceX, props.sourceY, fromSize), side: fromSide },
    {
      rect: boxAround(toMiddle?.x ?? props.targetX, toMiddle?.y ?? props.targetY, toSize),
      side: toSide,
    },
  );
  const line = drawLine(points);
  const middle = middleOf(points);

  return (
    <>
      <path className="react-flow__edge-path arrow-line" d={line} />
      {headAtTo && <path className="arrow-head" d={drawHead(points)} />}
      {headAtFrom && <path className="arrow-head" d={drawHead(points.toReversed())} />}
      {/* Wide and invisible, so that the thin line is easy to click. */}
      <path className="arrow-target" d={line} />
      {arrows.length > 1 && (
        <g transform={`translate(${middle.x},${middle.y})`}>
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
