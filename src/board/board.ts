import type { Board, Note, Point } from "./types";

export function createNote(id: string, at: Point, now: number): Note {
  return { id, x: at.x, y: at.y, title: "", body: "", tags: [], createdAt: now, updatedAt: now };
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
  const notes = { ...board.notes };
  const deleted = { ...board.deleted };
  let changed = false;
  for (const id of ids) {
    const note = notes[id];
    if (!note) continue;
    delete notes[id];
    deleted[id] = { note, deletedAt: now };
    changed = true;
  }
  return changed ? { ...board, notes, deleted } : board;
}

export function restoreNote(board: Board, id: string): Board {
  const entry = board.deleted[id];
  if (!entry) return board;
  const { [id]: _restored, ...deleted } = board.deleted;
  return { ...putNote(board, entry.note), deleted };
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
