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

export function deleteNotes(board: Board, ids: Iterable<string>): Board {
  const notes = { ...board.notes };
  let deleted = false;
  for (const id of ids) {
    if (!notes[id]) continue;
    delete notes[id];
    deleted = true;
  }
  return deleted ? { ...board, notes } : board;
}
