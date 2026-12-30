import type { EdgeProps } from "@xyflow/react";
import { memo } from "react";
import type { Rect } from "../board/types";
import { ArrowDrawing } from "./ArrowDrawing";
import { pictureOf } from "./arrowPicture";
import type { CanvasEdge } from "./edges";

/** The box around the middle of a node, which is all that React Flow tells about it here. */
function boxAround(x: number, y: number, { width, height }: { width: number; height: number }): Rect {
  return { x: x - width / 2, y: y - height / 2, width, height };
}

export const ArrowEdge = memo(function ArrowEdge(props: EdgeProps<CanvasEdge>) {
  const data = props.data!;
  const { fromSize, toSize, toMiddle } = data;
  const picture = pictureOf(
    data,
    boxAround(props.sourceX, props.sourceY, fromSize),
    boxAround(toMiddle?.x ?? props.targetX, toMiddle?.y ?? props.targetY, toSize),
  );
  return (
    <>
      {/* Wide and invisible, so that the thin line is easy to click. */}
      <path className="arrow-target" d={picture.line} />
      <ArrowDrawing {...picture} />
    </>
  );
});
