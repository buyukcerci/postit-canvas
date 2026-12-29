import { Position, type Node } from "@xyflow/react";
import { NOTE_HEIGHT, NOTE_WIDTH } from "../board/geometry";
import { noteTitle } from "../board/text";
import type { Note, Point } from "../board/types";
import type { AppState, EditField } from "../state/store";

export type NoteNodeData = { note: Note; editing: EditField | null };
export type NoteNodeType = Node<NoteNodeData, "note">;
export type CanvasNode = NoteNodeType;

/** Positions of notes while they are being dragged. The board gets them when the drag ends. */
export type DragPositions = ReadonlyMap<string, Point>;

type Input = Pick<AppState, "board" | "selection" | "editing"> & { dragged: DragPositions };

/**
 * Turns the board into React Flow nodes. A node that has not changed keeps its
 * identity, so that React Flow and React skip it: that is what keeps a drag
 * smooth when there are many notes.
 */
export function createNodeBuilder(): (input: Input) => CanvasNode[] {
  let previous = new Map<string, CanvasNode>();

  return ({ board, selection, editing, dragged }) => {
    const next = new Map<string, CanvasNode>();
    for (const note of Object.values(board.notes)) {
      const { x, y } = dragged.get(note.id) ?? note;
      const selected = selection.has(note.id);
      const field = editing?.id === note.id ? editing.field : null;
      const old = previous.get(note.id);
      const same =
        old &&
        old.data.note === note &&
        old.data.editing === field &&
        old.selected === selected &&
        old.position.x === x &&
        old.position.y === y;
      next.set(note.id, same ? old : noteNode(note, { x, y }, selected, field));
    }
    previous = next;
    return [...next.values()];
  };
}

/** The places on the edge of a note where an arrow can be pulled out. */
export const sides = [
  { id: "top", position: Position.Top, x: 0.5, y: 0 },
  { id: "right", position: Position.Right, x: 1, y: 0.5 },
  { id: "bottom", position: Position.Bottom, x: 0.5, y: 1 },
  { id: "left", position: Position.Left, x: 0, y: 0.5 },
];

/** Existing arrows point to the middle; ArrowEdge cuts them off at the edge of the box. */
export const CENTER = "center";

/** React Flow gets the handles from here, so it does not have to measure any element. */
function handlesFor({ width, height }: { width: number; height: number }): Node["handles"] {
  return [{ id: CENTER, position: Position.Top, x: 0.5, y: 0.5 }, ...sides].map((side) => ({
    id: side.id,
    type: "source",
    position: side.position,
    x: side.x * width,
    y: side.y * height,
    width: 0,
    height: 0,
  }));
}

const NOTE_SIZE = { width: NOTE_WIDTH, height: NOTE_HEIGHT };
const NOTE_HANDLES = handlesFor(NOTE_SIZE);

function noteNode(
  note: Note,
  position: Point,
  selected: boolean,
  editing: EditField | null,
): NoteNodeType {
  return {
    id: note.id,
    type: "note",
    position,
    selected,
    data: { note, editing },
    ...NOTE_SIZE,
    measured: NOTE_SIZE,
    handles: NOTE_HANDLES,
    ariaLabel: `Note: ${noteTitle(note)}`,
  };
}
