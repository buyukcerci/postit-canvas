import { useReactFlow, type ConnectionLineComponentProps } from "@xyflow/react";
import { createContext, useContext } from "react";
import { rectOf } from "../board/cards";
import { nearestSide } from "../board/geometry";
import type { Point, Side } from "../board/types";
import { useApp } from "../state/store";
import { drawHead, drawLine, routeArrow, type ArrowEnd } from "./arrowPath";

/** The dot from which the user is dragging a new arrow. */
export const StartSide = createContext<Side | null>(null);

/** The note, photo or group at a place in the window. */
export function nodeAt({ x, y }: Point): string | null {
  const node = document.elementFromPoint(x, y)?.closest("[data-id].react-flow__node");
  return node?.getAttribute("data-id") ?? null;
}

/** The arrow while it is dragged. Over a note or photo it looks as it will after the drop. */
export function NewArrow({ fromNode, pointer }: ConnectionLineComponentProps) {
  const side = useContext(StartSide);
  const board = useApp((state) => state.board);
  const { screenToFlowPosition } = useReactFlow();

  const from = rectOf(board, fromNode.id);
  if (!from) return null;
  const canvas = document.querySelector(".canvas")!.getBoundingClientRect();
  const mouse = { x: canvas.left + pointer.x, y: canvas.top + pointer.y };
  const at = screenToFlowPosition(mouse);
  const id = nodeAt(mouse);
  const target = id && id !== fromNode.id ? rectOf(board, id) : undefined;
  const to: ArrowEnd = target
    ? { rect: target, side: nearestSide(target, at) }
    : { rect: { ...at, width: 0, height: 0 }, side: null };
  const points = routeArrow({ rect: from, side }, to);
  return (
    <>
      <path className="react-flow__connection-path" d={drawLine(points, { headAtEnd: true })} />
      <path className="arrow-head" d={drawHead(points)} />
    </>
  );
}
