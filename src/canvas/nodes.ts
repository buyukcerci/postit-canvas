import { Position, type Node } from "@xyflow/react";
import { NOTE_HEIGHT, NOTE_WIDTH } from "../board/geometry";
import { groupIdOf } from "../board/cards";
import { COLLAPSED_SIZE, groupBox, groupFrames, groupName, hiddenIn } from "../board/groups";
import { photoSize, photoTitle, placeOf } from "../board/photos";
import { noteTitle } from "../board/text";
import type { Board, Group, Note, Photo, Point, Rect } from "../board/types";
import {
  countItems,
  findDropTargets,
  findNotesUnder,
  type AppState,
  type EditField,
} from "../state/store";
import type { ArrowOnTop } from "./arrowsOnTop";

/** Drawn on it because it covers their ends, see arrowsOnTop.ts. */
type WithArrows = { arrows?: ArrowOnTop[] };
export type NoteNodeData = WithArrows & {
  note: Note;
  editing: EditField | null;
  /** A photo is being dragged over it and would stick to it. */
  isTarget: boolean;
};
export type NoteNodeType = Node<NoteNodeData, "note">;
export type GroupNodeData = WithArrows & {
  group: Group;
  /** How many notes and photos are in it, in words. */
  count: string;
  renaming: boolean;
  /** A note or photo is being dragged over it and would join it. */
  isTarget: boolean;
};
export type GroupNodeType = Node<GroupNodeData, "noteGroup">;
export type PhotoNodeData = WithArrows & {
  photo: Photo;
  editing: boolean;
  /** The note below it is being written, so the photo makes way for the text. */
  isAside: boolean;
};
export type PhotoNodeType = Node<PhotoNodeData, "photo">;
export type CanvasNode = NoteNodeType | GroupNodeType | PhotoNodeType;

/** Positions of notes and photos while they are being dragged. The board gets them when the drag ends. */
export type DragPositions = ReadonlyMap<string, Point>;

type Input = Pick<AppState, "board" | "selection" | "editing"> & {
  dragged: DragPositions;
  /** The groups that are dragged as a whole. */
  draggedGroups?: ReadonlySet<string>;
};

/**
 * Turns the board into React Flow nodes. A node that has not changed keeps its
 * identity, so that React Flow and React skip it: that is what keeps a drag
 * smooth when there are many notes.
 */
export function createNodeBuilder(): (input: Input) => CanvasNode[] {
  let previous = new Map<string, CanvasNode>();

  return ({ board, selection, editing, dragged, draggedGroups }) => {
    const next = new Map<string, CanvasNode>();

    const counts = new Map<string, { notes: number; photos: number }>();
    for (const kind of ["notes", "photos"] as const) {
      for (const id of Object.keys(board[kind])) {
        const groupId = groupIdOf(board, id);
        if (!groupId) continue;
        const count = counts.get(groupId) ?? { notes: 0, photos: 0 };
        count[kind]++;
        counts.set(groupId, count);
      }
    }
    const under = findNotesUnder(board, dragged, draggedGroups);
    const targetNotes = new Set(under.values());
    const targets = new Set(findDropTargets(board, dragged, under).values());
    for (const [id, frame] of groupFrames(board, dragged)) {
      const group = board.groups[id];
      if (!group) continue;
      const box = groupBox(group, frame);
      const selected = selection.has(id);
      const { notes, photos } = counts.get(id) ?? { notes: 0, photos: 0 };
      const data = {
        group,
        count: countItems(notes, photos),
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

    const photos = photosByNote(board);
    const addPhoto = (photo: Photo, isNoteSelected: boolean) => {
      const { x, y } = placeInDrag(board, photo, dragged);
      const selected = selection.has(photo.id);
      const data = {
        photo,
        editing: editing?.id === photo.id,
        isAside: editing !== null && editing.id === photo.noteId,
      };
      const zIndex = selected || isNoteSelected ? SELECTED_LAYER : 0;
      const old = previous.get(photo.id);
      const same =
        old?.type === "photo" &&
        old.data.photo === photo &&
        old.data.editing === data.editing &&
        old.data.isAside === data.isAside &&
        old.selected === selected &&
        old.zIndex === zIndex &&
        old.position.x === x &&
        old.position.y === y;
      next.set(photo.id, same ? old : photoNode(data, { x, y }, selected, zIndex));
    };

    for (const note of Object.values(board.notes)) {
      if (hiddenIn(board, note.id)) continue;
      const { x, y } = dragged.get(note.id) ?? note;
      const selected = selection.has(note.id);
      const field = editing?.id === note.id ? editing.field : null;
      const isTarget = targetNotes.has(note.id);
      const old = previous.get(note.id);
      const same =
        old?.type === "note" &&
        old.data.note === note &&
        old.data.editing === field &&
        old.data.isTarget === isTarget &&
        old.selected === selected &&
        old.position.x === x &&
        old.position.y === y;
      next.set(
        note.id,
        same ? old : noteNode({ note, editing: field, isTarget }, { x, y }, selected),
      );
      // Right after the note, so that they lie on it but not on a note above it.
      for (const photo of photos.get(note.id) ?? []) addPhoto(photo, selected);
    }
    for (const photo of photos.get(null) ?? []) {
      if (!hiddenIn(board, photo.id)) addPhoto(photo, false);
    }
    previous = next;
    return [...next.values()];
  };
}

/** The photos on each note, and those on none. */
function photosByNote(board: Board): Map<string | null, Photo[]> {
  const photos = new Map<string | null, Photo[]>();
  for (const photo of Object.values(board.photos)) {
    const others = photos.get(photo.noteId);
    if (others) others.push(photo);
    else photos.set(photo.noteId, [photo]);
  }
  return photos;
}

function placeInDrag(board: Board, photo: Photo, dragged: DragPositions): Point {
  const note = photo.noteId ? dragged.get(photo.noteId) : undefined;
  return (
    dragged.get(photo.id) ??
    (note ? { x: note.x + photo.x, y: note.y + photo.y } : placeOf(board, photo))
  );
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
    ariaLabel: `Group: ${groupName(group)}, ${count}`,
  };
}

function photoNode(
  data: PhotoNodeData,
  position: Point,
  selected: boolean,
  zIndex: number,
): PhotoNodeType {
  const size = photoSize(data.photo);
  return {
    id: data.photo.id,
    type: "photo",
    position,
    selected,
    data,
    ...size,
    measured: size,
    handles: centerHandle(size),
    zIndex,
    ariaLabel: `Photo: ${photoTitle(data.photo)}`,
    ...(data.isAside && { className: "is-aside", style: { pointerEvents: "none" } }),
  };
}

function noteNode(data: NoteNodeData, position: Point, selected: boolean): NoteNodeType {
  const { note } = data;
  return {
    id: note.id,
    type: "note",
    position,
    selected,
    data,
    ...NOTE_SIZE,
    measured: NOTE_SIZE,
    handles: NOTE_HANDLES,
    zIndex: selected ? SELECTED_LAYER : 0,
    ariaLabel: `Note: ${noteTitle(note)}`,
  };
}
