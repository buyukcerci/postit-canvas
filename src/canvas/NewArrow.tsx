import { useReactFlow, type ConnectionLineComponentProps } from "@xyflow/react";
import { createContext, useContext } from "react";
import { nearestSide, noteRect } from "../board/geometry";
import type { Point, Side } from "../board/types";
import { useApp } from "../state/store";
import { drawHead, drawLine, routeArrow, type ArrowEnd } from "./arrowPath";

/** The dot from which the user is dragging a new arrow. */
export const StartSide = createContext<Side | null>(null);

/** The note or group at a place in the window. */
export function nodeAt({ x, y }: Point): string | null {
  const node = document.elementFromPoint(x, y)?.closest("[data-id].react-flow__node");
  return node?.getAttribute("data-id") ?? null;
}

/** The arrow while it is dragged. Over a note it looks as it will after the drop. */
export function NewArrow({ fromNode, pointer }: ConnectionLineComponentProps) {
  const side = useContext(StartSide);
  const notes = useApp((state) => state.board.notes);
  const { screenToFlowPosition } = useReactFlow();

  const from = notes[fromNode.id];
  if (!from) return null;
  const canvas = document.querySelector(".canvas")!.getBoundingClientRect();
  const mouse = { x: canvas.left + pointer.x, y: canvas.top + pointer.y };
  const at = screenToFlowPosition(mouse);
  const target = notes[nodeAt(mouse) ?? ""];
  const to: ArrowEnd =
    target && target !== from
      ? { rect: noteRect(target), side: nearestSide(noteRect(target), at) }
      : { rect: { ...at, width: 0, height: 0 }, side: null };
  const points = routeArrow({ rect: noteRect(from), side }, to);
  return (
    <>
      <path className="react-flow__connection-path" d={drawLine(points)} />
      <path className="arrow-head" d={drawHead(points)} />
    </>
  );
}
