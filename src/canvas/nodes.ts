import { Position, type Node } from "@xyflow/react";
import { NOTE_HEIGHT, NOTE_WIDTH } from "../board/geometry";
import { COLLAPSED_SIZE, groupBox, groupFrames, groupName, hiddenIn } from "../board/groups";
import { noteTitle } from "../board/text";
import type { Group, Note, Point, Rect } from "../board/types";
import { findDropTargets, type AppState, type EditField } from "../state/store";

export type NoteNodeData = { note: Note; editing: EditField | null };
export type NoteNodeType = Node<NoteNodeData, "note">;
export type GroupNodeData = {
  group: Group;
  count: number;
  renaming: boolean;
  /** A note is being dragged over it and would join it. */
  isTarget: boolean;
};
export type GroupNodeType = Node<GroupNodeData, "noteGroup">;
export type CanvasNode = NoteNodeType | GroupNodeType;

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

    const counts = new Map<string, number>();
    for (const { groupId } of Object.values(board.notes)) {
      if (groupId) counts.set(groupId, (counts.get(groupId) ?? 0) + 1);
    }
    const targets = new Set(findDropTargets(board, dragged).values());
    for (const [id, frame] of groupFrames(board, dragged)) {
      const group = board.groups[id];
      if (!group) continue;
      const box = groupBox(group, frame);
      const selected = selection.has(id);
      const data = {
        group,
        count: counts.get(id) ?? 0,
        renaming: editing?.id === id,
        isTarget: targets.has(id),
      };
      const old = previous.get(id);
      const same =
        old?.type === "noteGroup" &&
        old.selected === selected &&
        old.data.group === group &&
        old.data.count === data.count &&
        old.data.renaming === data.renaming &&
        old.data.isTarget === data.isTarget &&
        old.position.x === box.x &&
        old.position.y === box.y &&
        old.width === box.width &&
        old.height === box.height;
      next.set(id, same ? old : groupNode(data, box, selected));
    }

    for (const note of Object.values(board.notes)) {
      if (hiddenIn(board, note.id)) continue;
      const { x, y } = dragged.get(note.id) ?? note;
      const selected = selection.has(note.id);
      const field = editing?.id === note.id ? editing.field : null;
      const old = previous.get(note.id);
      const same =
        old?.type === "note" &&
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

/** The one handle of a node. Arrows point to it; ArrowEdge cuts them off at the edge of the box. */
export const CENTER = "center";

/** So that arrows can be drawn before the element was measured. See Anchor.tsx for the other half. */
function centerHandle({ width, height }: { width: number; height: number }): Node["handles"] {
  return [
    {
      id: CENTER,
      type: "source",
      position: Position.Top,
      x: width / 2,
      y: height / 2,
      width: 0,
      height: 0,
    },
  ];
}

const NOTE_SIZE = { width: NOTE_WIDTH, height: NOTE_HEIGHT };
const NOTE_HANDLES = centerHandle(NOTE_SIZE);
const COLLAPSED_HANDLES = centerHandle(COLLAPSED_SIZE);
/** Frames lie under the arrows and notes. What is selected lies on top of the other notes. */
const FRAME_LAYER = -1;
const SELECTED_LAYER = 1000;

function groupNode(data: GroupNodeData, box: Rect, selected: boolean): GroupNodeType {
  const { group, count } = data;
  const size = { width: box.width, height: box.height };
  return {
    id: group.id,
    type: "noteGroup",
    position: { x: box.x, y: box.y },
    selected,
    data,
    ...size,
    measured: size,
    handles: group.collapsed ? COLLAPSED_HANDLES : [],
    zIndex: group.collapsed ? (selected ? SELECTED_LAYER : 0) : FRAME_LAYER,
    // Inside the frame the mouse reaches the canvas; only the header belongs to the group.
    dragHandle: ".group-header",
    style: { pointerEvents: "none" },
    connectable: false,
    ariaLabel: `Group: ${groupName(group)}, ${count === 1 ? "1 note" : `${count} notes`}`,
  };
}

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
    zIndex: selected ? SELECTED_LAYER : 0,
    ariaLabel: `Note: ${noteTitle(note)}`,
  };
}
