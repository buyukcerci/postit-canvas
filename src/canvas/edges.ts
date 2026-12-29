import type { Edge } from "@xyflow/react";
import { noteTitle } from "../board/text";
import type { Arrow, Board } from "../board/types";
import type { AppState } from "../state/store";
import { CENTER } from "./nodes";

export type CanvasEdge = Edge<{ arrow: Arrow }, "arrow">;

export function describeArrow(board: Board, { from, to, directed }: Arrow): string {
  const [first, second] = [from, to].map((id) => {
    const note = board.notes[id];
    return note ? noteTitle(note) : "";
  });
  return directed ? `Arrow from ${first} to ${second}` : `Line between ${first} and ${second}`;
}

/** Like the node builder: an edge that has not changed keeps its identity. */
export function createEdgeBuilder(): (input: Pick<AppState, "board" | "selection">) => CanvasEdge[] {
  let previous = new Map<string, CanvasEdge>();

  return ({ board, selection }) => {
    const next = new Map<string, CanvasEdge>();
    for (const arrow of Object.values(board.arrows)) {
      const selected = selection.has(arrow.id);
      const old = previous.get(arrow.id);
      const same = old && old.data!.arrow === arrow && old.selected === selected;
      next.set(arrow.id, same ? old : arrowEdge(arrow, selected));
    }
    previous = next;
    return [...next.values()];
  };
}

function arrowEdge(arrow: Arrow, selected: boolean): CanvasEdge {
  return {
    id: arrow.id,
    type: "arrow",
    source: arrow.from,
    target: arrow.to,
    sourceHandle: CENTER,
    targetHandle: CENTER,
    selected,
    data: { arrow },
    ariaLabel: arrow.directed ? "Arrow" : "Line",
  };
}
