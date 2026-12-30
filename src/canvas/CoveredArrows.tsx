import type { NodeProps } from "@xyflow/react";
import { ArrowDrawing } from "./ArrowDrawing";
import type { CanvasNode } from "./nodes";

/** The arrows that a note, photo or collapsed group covers, drawn on it. The box of the drawing is its own. */
export function CoveredArrows(props: NodeProps<CanvasNode>) {
  const { data, width, height, positionAbsoluteX: x, positionAbsoluteY: y } = props;
  if (!data.arrows) return null;
  return (
    <svg className="arrows-on-top" viewBox={`${x} ${y} ${width} ${height}`} aria-hidden>
      {data.arrows.map(({ id, selected, picture }) => (
        <g key={id} className={selected ? "is-selected" : undefined}>
          <ArrowDrawing {...picture} />
        </g>
      ))}
    </svg>
  );
}
