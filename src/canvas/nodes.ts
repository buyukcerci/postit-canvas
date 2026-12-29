import type { Node } from "@xyflow/react";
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

const NOTE_SIZE = { width: NOTE_WIDTH, height: NOTE_HEIGHT };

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
    handles: [],
    ariaLabel: `Note: ${noteTitle(note)}`,
  };
}
