import { withoutEmptyGroups } from "../board/groups";
import type { Arrow, Board, DeletedNote, Group, Note } from "../board/types";

/** The content of the notes file. The Rust side (src-tauri/src/board.rs) checks every field. */
export interface BoardFile {
  version: 2;
  notes: Note[];
  groups: Group[];
  arrows: Arrow[];
  deleted: DeletedNote[];
}

export function toFile(board: Board): BoardFile {
  return {
    version: 2,
    notes: Object.values(board.notes),
    groups: Object.values(board.groups),
    arrows: Object.values(board.arrows),
    deleted: Object.values(board.deleted),
  };
}

export function fromFile(file: BoardFile): Board {
  const groups = byId(file.groups);
  // Links to something that is not there could not be drawn or removed.
  const notes = byId(
    file.notes.map((note) =>
      note.groupId && !groups[note.groupId] ? { ...note, groupId: null } : note,
    ),
  );
  return withoutEmptyGroups({
    notes,
    groups,
    arrows: byId(file.arrows.filter(({ from, to }) => notes[from] && notes[to])),
    deleted: Object.fromEntries(file.deleted.map((entry) => [entry.note.id, entry])),
  });
}

/**
 * The board in a file that somebody may have changed by hand. The app draws and
 * removes at most one arrow between two notes, so there must not be a second one.
 */
export function fromImport(file: BoardFile): Board {
  const board = fromFile(file);
  const connected = new Set<string>();
  const arrows = Object.values(board.arrows).filter(({ from, to }) => {
    const pair = JSON.stringify([from, to].sort());
    if (from === to || connected.has(pair)) return false;
    connected.add(pair);
    return true;
  });
  return { ...board, arrows: byId(arrows) };
}

function byId<T extends { id: string }>(items: T[]): Record<string, T> {
  return Object.fromEntries(items.map((item) => [item.id, item]));
}
