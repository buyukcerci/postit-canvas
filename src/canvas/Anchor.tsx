import { Position } from "@xyflow/react";
import { CENTER } from "./nodes";

/**
 * Marks the middle of a node. When the browser reports the size of a node,
 * React Flow looks for its handles in the page again and forgets those it does
 * not find, and without a handle there is no arrow. A plain element is enough
 * and much cheaper than a Handle on every note.
 */
export function Anchor() {
  return (
    <div
      className="anchor source"
      data-handleid={CENTER}
      data-handlepos={Position.Top}
    />
  );
}
