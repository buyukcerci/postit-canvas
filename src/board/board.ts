import { withoutEmptyGroups } from "./groups";
import type { Arrow, Board, DeletedNote, Note, Point, Side } from "./types";

export function createNote(id: string, at: Point, now: number): Note {
  return {
    id,
    x: at.x,
    y: at.y,
    title: "",
    body: "",
    tags: [],
    groupId: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function putNote(board: Board, note: Note): Board {
  return { ...board, notes: { ...board.notes, [note.id]: note } };
}

export type NoteText = Pick<Note, "title" | "body" | "tags">;

export function editNote(board: Board, id: string, text: Partial<NoteText>, now: number): Board {
  const note = board.notes[id];
  if (!note) return board;
  const changed = (Object.keys(text) as (keyof NoteText)[]).some((key) => text[key] !== note[key]);
  return changed ? putNote(board, { ...note, ...text, updatedAt: now }) : board;
}

export function moveNotes(board: Board, positions: ReadonlyMap<string, Point>): Board {
  const notes = { ...board.notes };
  let moved = false;
  for (const [id, { x, y }] of positions) {
    const note = notes[id];
    if (!note || (note.x === x && note.y === y)) continue;
    notes[id] = { ...note, x, y };
    moved = true;
  }
  return moved ? { ...board, notes } : board;
}

export const DAYS_IN_RECENTLY_DELETED = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function deleteNotes(board: Board, ids: Iterable<string>, now: number): Board {
  const gone = [...new Set(ids)].filter((id) => board.notes[id]);
  if (gone.length === 0) return board;

  const notes = { ...board.notes };
  const arrows = { ...board.arrows };
  const deleted = { ...board.deleted };
  for (const id of gone) {
    deleted[id] = { note: board.notes[id]!, deletedAt: now, arrows: [] };
    delete notes[id];
  }
  for (const arrow of Object.values(board.arrows)) {
    const ends = [arrow.from, arrow.to].filter((id) => !notes[id]);
    if (ends.length === 0) continue;
    delete arrows[arrow.id];
    for (const id of ends) deleted[id]!.arrows.push(arrow);
  }
  return withoutEmptyGroups({ ...board, notes, arrows, deleted });
}

/** Puts a deleted note back, with its arrows and in its group as far as those are still there. */
export function restoreNote(board: Board, id: string): Board {
  const entry = board.deleted[id];
  if (!entry) return board;

  const deleted: Record<string, DeletedNote> = { ...board.deleted };
  delete deleted[id];
  const arrows = { ...board.arrows };
  for (const arrow of entry.arrows) {
    const otherId = arrow.from === id ? arrow.to : arrow.from;
    const other = deleted[otherId];
    if (board.notes[otherId]) {
      arrows[arrow.id] = arrow;
    } else if (other && !other.arrows.some(({ id }) => id === arrow.id)) {
      // The other note is deleted as well: it brings the arrow when it is restored.
      deleted[otherId] = { ...other, arrows: [...other.arrows, arrow] };
    }
  }
  const { groupId } = entry.note;
  const note = groupId && !board.groups[groupId] ? { ...entry.note, groupId: null } : entry.note;
  return { ...putNote(board, note), arrows, deleted };
}

export function findArrow(board: Board, a: string, b: string): Arrow | undefined {
  return Object.values(board.arrows).find(
    ({ from, to }) => (from === a && to === b) || (from === b && to === a),
  );
}

/** Adds an arrow, unless the notes are connected already. The notes themselves stay as they are. */
export function connect(
  board: Board,
  id: string,
  from: string,
  to: string,
  fromSide: Side | null = null,
  toSide: Side | null = null,
): Board {
  if (from === to || !board.notes[from] || !board.notes[to]) return board;
  if (findArrow(board, from, to)) return board;
  const arrow = { id, from, to, directed: true, fromSide, toSide };
  return { ...board, arrows: { ...board.arrows, [id]: arrow } };
}

/** Attaches an arrow to other dots, given by the ids of its two notes. */
export function moveEnds(board: Board, id: string, sides: Record<string, Side | null>): Board {
  const arrow = board.arrows[id];
  if (!arrow) return board;
  const { [arrow.from]: fromSide = arrow.fromSide, [arrow.to]: toSide = arrow.toSide } = sides;
  if (fromSide === arrow.fromSide && toSide === arrow.toSide) return board;
  return { ...board, arrows: { ...board.arrows, [id]: { ...arrow, fromSide, toSide } } };
}

export function setDirected(board: Board, id: string, directed: boolean): Board {
  const arrow = board.arrows[id];
  if (!arrow || arrow.directed === directed) return board;
  return { ...board, arrows: { ...board.arrows, [id]: { ...arrow, directed } } };
}

export function reverseArrow(board: Board, id: string): Board {
  const arrow = board.arrows[id];
  if (!arrow?.directed) return board;
  const reversed = {
    ...arrow,
    from: arrow.to,
    to: arrow.from,
    fromSide: arrow.toSide,
    toSide: arrow.fromSide,
  };
  return { ...board, arrows: { ...board.arrows, [id]: reversed } };
}

export function deleteArrows(board: Board, ids: Iterable<string>): Board {
  const arrows = { ...board.arrows };
  let changed = false;
  for (const id of ids) {
    if (!arrows[id]) continue;
    delete arrows[id];
    changed = true;
  }
  return changed ? { ...board, arrows } : board;
}

/** Whole days until the note disappears from the list, at least 1 while it is there. */
export function daysLeft(deletedAt: number, now: number): number {
  return Math.ceil(DAYS_IN_RECENTLY_DELETED - (now - deletedAt) / DAY_MS);
}

/** Lets go of the notes whose time in "Recently deleted" is over. */
export function dropExpired(board: Board, now: number): Board {
  const kept = Object.entries(board.deleted).filter(
    ([, { deletedAt }]) => daysLeft(deletedAt, now) > 0,
  );
  if (kept.length === Object.keys(board.deleted).length) return board;
  return { ...board, deleted: Object.fromEntries(kept) };
}
