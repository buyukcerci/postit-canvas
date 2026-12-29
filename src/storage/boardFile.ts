import type { Arrow, Board, DeletedNote, Note } from "../board/types";

/** The content of the notes file. The Rust side (src-tauri/src/board.rs) checks every field. */
export interface BoardFile {
  version: 1;
  notes: Note[];
  arrows: Arrow[];
  deleted: DeletedNote[];
}

export function toFile(board: Board): BoardFile {
  return {
    version: 1,
    notes: Object.values(board.notes),
    arrows: Object.values(board.arrows),
    deleted: Object.values(board.deleted),
  };
}

export function fromFile(file: BoardFile): Board {
  const notes = byId(file.notes);
  return {
    notes,
    // An arrow without both of its notes could not be drawn or deleted.
    arrows: byId(file.arrows.filter(({ from, to }) => notes[from] && notes[to])),
    deleted: Object.fromEntries(file.deleted.map((entry) => [entry.note.id, entry])),
  };
}

function byId<T extends { id: string }>(items: T[]): Record<string, T> {
  return Object.fromEntries(items.map((item) => [item.id, item]));
}
