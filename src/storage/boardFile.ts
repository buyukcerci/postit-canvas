import { withoutEmptyGroups } from "../board/groups";
import { photoWidth } from "../board/photos";
import type { Arrow, Board, DeletedNote, DeletedPhoto, Group, Note, Photo } from "../board/types";

/** The content of the notes file. The Rust side (src-tauri/src/board.rs) checks every field. */
export interface BoardFile {
  version: 3;
  notes: Note[];
  groups: Group[];
  arrows: Arrow[];
  deleted: DeletedNote[];
  photos: Photo[];
  deletedPhotos: DeletedPhoto[];
}

export function toFile(board: Board): BoardFile {
  return {
    version: 3,
    notes: Object.values(board.notes),
    groups: Object.values(board.groups),
    arrows: Object.values(board.arrows),
    deleted: Object.values(board.deleted),
    photos: Object.values(board.photos),
    deletedPhotos: Object.values(board.deletedPhotos),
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
  const photos = byId(
    file.photos.map((photo) => {
      const noteId = photo.noteId && notes[photo.noteId] ? photo.noteId : null;
      const groupId = !noteId && photo.groupId && groups[photo.groupId] ? photo.groupId : null;
      return { ...photo, noteId, groupId, width: photoWidth(photo, photo.width) };
    }),
  );
  const isHere = (id: string) => notes[id] ?? photos[id];
  return withoutEmptyGroups({
    notes,
    groups,
    arrows: byId(file.arrows.filter(({ from, to }) => isHere(from) && isHere(to))),
    deleted: Object.fromEntries(file.deleted.map((entry) => [entry.note.id, entry])),
    photos,
    deletedPhotos: Object.fromEntries(
      file.deletedPhotos.map(({ photo, ...entry }) => {
        const width = photoWidth(photo, photo.width);
        return [photo.id, { photo: { ...photo, width }, ...entry }];
      }),
    ),
  });
}

/**
 * The board in a file that somebody may have changed by hand. The app draws and
 * removes at most one arrow between two ends, so there must not be a second one.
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
