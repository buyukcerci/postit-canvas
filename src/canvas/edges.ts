import type { Edge } from "@xyflow/react";
import { itemOf } from "../board/cards";
import { NOTE_HEIGHT, NOTE_WIDTH } from "../board/geometry";
import { bundleArrows, COLLAPSED_SIZE, visibleEnd } from "../board/groups";
import { photoSize, photoTitle } from "../board/photos";
import { noteTitle } from "../board/text";
import type { Arrow, Board, Point, Side } from "../board/types";
import type { AppState } from "../state/store";
import { CENTER } from "./nodes";

type Size = { width: number; height: number };

type ArrowEdgeData = {
  /** Usually one. More when a collapsed group has several arrows to the same place. */
  arrows: Arrow[];
  fromSize: Size;
  toSize: Size;
  /** Null lets the line choose, as in arrowPath.ts. */
  fromSide: Side | null;
  toSide: Side | null;
  headAtFrom: boolean;
  headAtTo: boolean;
  /** The middle of the end, when React Flow is given another one. See outerArrows.ts. */
  toMiddle?: Point;
};
export type CanvasEdge = Edge<ArrowEdgeData, "arrow">;

const NOTE_SIZE: Size = { width: NOTE_WIDTH, height: NOTE_HEIGHT };

export function describeArrow(board: Board, { from, to, directed }: Arrow): string {
  const [first, second] = [from, to].map((id) => {
    const note = board.notes[id];
    const photo = board.photos[id];
    return note ? noteTitle(note) : photo ? photoTitle(photo) : "";
  });
  return directed ? `Arrow from ${first} to ${second}` : `Line between ${first} and ${second}`;
}

/**
 * Turns the arrows into React Flow edges. An arrow to something in a collapsed
 * group ends at the group. Several arrows that would lie on top of each other
 * become one line with a number. Like the nodes, unchanged edges keep their identity.
 */
export function createEdgeBuilder(): (input: Pick<AppState, "board" | "selection">) => CanvasEdge[] {
  let previous = new Map<string, CanvasEdge>();

  return ({ board, selection }) => {
    const next = new Map<string, CanvasEdge>();
    for (const [key, { from, to, arrows }] of bundleArrows(board)) {
      const id = arrows.length === 1 ? arrows[0]!.id : key;
      const selected = selection.has(id);
      const label =
        arrows.length === 1 ? describeArrow(board, arrows[0]!) : `${arrows.length} arrows`;
      const old = previous.get(id);
      const same =
        old &&
        old.selected === selected &&
        old.ariaLabel === label &&
        old.source === from &&
        old.target === to &&
        isSize(old.data!.fromSize, sizeOf(board, from)) &&
        isSize(old.data!.toSize, sizeOf(board, to)) &&
        old.data!.arrows.length === arrows.length &&
        old.data!.arrows.every((arrow, index) => arrow === arrows[index]);
      next.set(id, same ? old : { ...arrowEdge(board, id, from, to, arrows), selected, ariaLabel: label });
    }
    previous = next;
    return [...next.values()];
  };
}

/** The size of a note, a photo or a collapsed group. */
function sizeOf(board: Board, id: string): Size {
  const photo = board.photos[id];
  if (photo) return photoSize(photo);
  return board.notes[id] ? NOTE_SIZE : COLLAPSED_SIZE;
}

function isSize(a: Size, b: Size): boolean {
  return a.width === b.width && a.height === b.height;
}

function arrowEdge(
  board: Board,
  id: string,
  from: string,
  to: string,
  arrows: Arrow[],
): CanvasEdge {
  const pointsTo = (end: string) =>
    arrows.some(({ directed, to }) => directed && visibleEnd(board, to) === end);
  // The dots are on notes and photos: a collapsed group has none, and several arrows may use different ones.
  const [only] = arrows.length === 1 ? arrows : [];
  return {
    id,
    type: "arrow",
    source: from,
    target: to,
    sourceHandle: CENTER,
    targetHandle: CENTER,
    // Several arrows at once cannot be edited: it would not be clear which one is meant.
    selectable: arrows.length === 1,
    data: {
      arrows,
      fromSize: sizeOf(board, from),
      toSize: sizeOf(board, to),
      fromSide: only && itemOf(board, from) ? only.fromSide : null,
      toSide: only && itemOf(board, to) ? only.toSide : null,
      headAtFrom: pointsTo(from),
      headAtTo: pointsTo(to),
    },
  };
}
