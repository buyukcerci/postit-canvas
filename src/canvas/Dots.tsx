import { Handle, Position } from "@xyflow/react";
import { CENTER } from "./nodes";

const sides = [Position.Top, Position.Right, Position.Bottom, Position.Left];

/** Where arrows are pulled out. Only where the mouse is: four on everything would slow down a full canvas. */
export function Dots() {
  return sides.map((side) => (
    <Handle
      key={side}
      id={CENTER}
      type="source"
      position={side}
      title="Drag to another note or photo to connect"
    />
  ));
}
