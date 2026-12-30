import { itemOf } from "./cards";
import { withoutEmptyGroups } from "./groups";
import { placeOf } from "./photos";
import type { Arrow, Board, DeletedNote, DeletedPhoto, Note, Point, Side } from "./types";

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

export const DAYS_IN_RECENTLY_DELETED = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Deletes notes, together with the photos that stick to them, and photos. */
export function deleteItems(board: Board, ids: Iterable<string>, now: number): Board {
  const given = new Set([...ids].filter((id) => itemOf(board, id)));
  if (given.size === 0) return board;

  const notes = { ...board.notes };
  const photos = { ...board.photos };
  const arrows = { ...board.arrows };
  const deleted = { ...board.deleted };
  const deletedPhotos = { ...board.deletedPhotos };
  for (const photo of Object.values(board.photos)) {
    const withNote = photo.noteId !== null && given.has(photo.noteId);
    if (!withNote && !given.has(photo.id)) continue;
    const place = placeOf(board, photo);
    deletedPhotos[photo.id] = { photo, deletedAt: now, arrows: [], place, withNote };
    delete photos[photo.id];
  }
  for (const id of given) {
    if (!notes[id]) continue;
    deleted[id] = { note: notes[id], deletedAt: now, arrows: [] };
    delete notes[id];
  }
  for (const arrow of Object.values(board.arrows)) {
    const ends = [arrow.from, arrow.to].filter((id) => !notes[id] && !photos[id]);
    if (ends.length === 0) continue;
    delete arrows[arrow.id];
    for (const id of ends) (deleted[id] ?? deletedPhotos[id])!.arrows.push(arrow);
  }
  return withoutEmptyGroups({ ...board, notes, photos, arrows, deleted, deletedPhotos });
}

/** The photos that come back together with a deleted note. */
export function photosWith(board: Board, noteId: string): DeletedPhoto[] {
  return Object.values(board.deletedPhotos).filter(
    ({ photo, withNote }) => withNote && photo.noteId === noteId,
  );
}

/**
 * Puts a deleted note or photo back, with its arrows and in its group as far as those are
 * still there. A note brings its photos, and a photo goes back on its note.
 */
export function restoreItem(board: Board, id: string): Board {
  const entry = board.deleted[id];
  const photoEntry = board.deletedPhotos[id];
  if (!entry && !photoEntry) return board;

  const notes = { ...board.notes };
  const photos = { ...board.photos };
  const deleted: Record<string, DeletedNote> = { ...board.deleted };
  const deletedPhotos: Record<string, DeletedPhoto> = { ...board.deletedPhotos };
  const inGroup = <T extends { groupId: string | null }>(item: T): T =>
    item.groupId && !board.groups[item.groupId] ? { ...item, groupId: null } : item;
  if (entry) {
    delete deleted[id];
    notes[id] = inGroup(entry.note);
  }
  const back = entry ? photosWith(board, id) : [photoEntry!];
  for (const { photo, place } of back) {
    delete deletedPhotos[photo.id];
    const isStuck = photo.noteId !== null && notes[photo.noteId];
    photos[photo.id] = isStuck
      ? photo
      : inGroup({ ...photo, ...place, noteId: null });
  }

  const arrows = { ...board.arrows };
  for (const arrow of [...(entry?.arrows ?? []), ...back.flatMap((photo) => photo.arrows)]) {
    const missing = [arrow.from, arrow.to].filter((end) => !notes[end] && !photos[end]);
    if (missing.length === 0) arrows[arrow.id] = arrow;
    // The other end is deleted as well: it brings the arrow when it is restored.
    for (const end of missing) {
      const other = deleted[end] ?? deletedPhotos[end];
      if (!other || other.arrows.some(({ id }) => id === arrow.id)) continue;
      const next = { ...other, arrows: [...other.arrows, arrow] };
      if ("note" in next) deleted[end] = next;
      else deletedPhotos[end] = next;
    }
  }
  return { ...board, notes, photos, arrows, deleted, deletedPhotos };
}

export function findArrow(board: Board, a: string, b: string): Arrow | undefined {
  return Object.values(board.arrows).find(
    ({ from, to }) => (from === a && to === b) || (from === b && to === a),
  );
}

/** Adds an arrow, unless its two ends are connected already. The ends themselves stay as they are. */
export function connect(
  board: Board,
  id: string,
  from: string,
  to: string,
  fromSide: Side | null = null,
  toSide: Side | null = null,
): Board {
  if (from === to || !itemOf(board, from) || !itemOf(board, to)) return board;
  if (findArrow(board, from, to)) return board;
  const arrow = { id, from, to, directed: true, fromSide, toSide };
  return { ...board, arrows: { ...board.arrows, [id]: arrow } };
}

/** Attaches an arrow to other dots, given by the ids of its two ends. */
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

/** Whole days until something disappears from the list, at least 1 while it is there. */
export function daysLeft(deletedAt: number, now: number): number {
  return Math.ceil(DAYS_IN_RECENTLY_DELETED - (now - deletedAt) / DAY_MS);
}

/** Lets go of the notes and photos whose time in "Recently deleted" is over. */
export function dropExpired(board: Board, now: number): Board {
  const deleted = youngOf(board.deleted, now);
  const deletedPhotos = youngOf(board.deletedPhotos, now);
  if (deleted === board.deleted && deletedPhotos === board.deletedPhotos) return board;
  return { ...board, deleted, deletedPhotos };
}

function youngOf<T extends { deletedAt: number }>(
  entries: Readonly<Record<string, T>>,
  now: number,
): Readonly<Record<string, T>> {
  const all = Object.entries(entries);
  const kept = all.filter(([, { deletedAt }]) => daysLeft(deletedAt, now) > 0);
  return kept.length === all.length ? entries : Object.fromEntries(kept);
}
