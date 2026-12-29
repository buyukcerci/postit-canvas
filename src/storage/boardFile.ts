import type { Board, Note } from "../board/types";

/** The content of the notes file. The Rust side (src-tauri/src/board.rs) checks every field. */
export interface BoardFile {
  version: 1;
  notes: Note[];
}

export function toFile(board: Board): BoardFile {
  return { version: 1, notes: Object.values(board.notes) };
}

export function fromFile(file: BoardFile): Board {
  return { notes: byId(file.notes) };
}

function byId<T extends { id: string }>(items: T[]): Record<string, T> {
  return Object.fromEntries(items.map((item) => [item.id, item]));
}
