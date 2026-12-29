import type { Board, DeletedNote, Note } from "../board/types";

/** The content of the notes file. The Rust side (src-tauri/src/board.rs) checks every field. */
export interface BoardFile {
  version: 1;
  notes: Note[];
  deleted: DeletedNote[];
}

export function toFile(board: Board): BoardFile {
  return {
    version: 1,
    notes: Object.values(board.notes),
    deleted: Object.values(board.deleted),
  };
}

export function fromFile(file: BoardFile): Board {
  return {
    notes: byId(file.notes),
    deleted: Object.fromEntries(file.deleted.map((entry) => [entry.note.id, entry])),
  };
}

function byId<T extends { id: string }>(items: T[]): Record<string, T> {
  return Object.fromEntries(items.map((item) => [item.id, item]));
}
