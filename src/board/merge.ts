import { openGroup } from "./aside";
import { dropExpired, restoreItem } from "./board";
import { cardsById, itemOf } from "./cards";
import { groupFrames } from "./groups";
import { placeItems } from "./place";
import {
  emptyBoard,
  type Arrow,
  type Board,
  type DeletedNote,
  type DeletedPhoto,
  type Note,
  type Photo,
  type Point,
} from "./types";

export interface Merge {
  /** The same object as before when there was nothing to add. */
  board: Board;
  /** The ids of the notes and photos that are new on the canvas. */
  added: string[];
  /** How many notes and photos of the file were on the canvas already. */
  present: number;
  arrows: number;
  /** How many notes and photos are new in "Recently deleted". */
  deleted: number;
  deletedPhotos: number;
}

/**
 * Adds what is in `file` but not on the board, and changes nothing that is there. Only
 * an open group that has no room for what is added to it moves, and what is in the way of
 * a collapsed one, because it opens.
 * A note counts as there when its title, text and tags are the same, wherever it is, and
 * a photo when its picture and title are. A new note always brings the photos on it.
 */
export function addBoard(board: Board, file: Board, newId: () => string, now: number): Merge {
  const imported = dropExpired(file, now);
  const present = findPresent(board.notes, imported.notes, contentKey, (id) => board.deleted[id]?.note);
  const missing = Object.values(imported.notes).filter(({ id }) => !present.has(id));

  const used = usedIds(board);
  /** Something new keeps its id, unless something else has it here. */
  const freeId = (id: string) => {
    const free = used.has(id) ? newId() : id;
    used.add(free);
    return free;
  };

  // What comes back from "Recently deleted" brings the arrows and photos that it had here.
  let next = board;
  const ids = new Map(present);
  const newNotes = new Set<string>();
  for (const note of missing) {
    const entry = board.deleted[note.id];
    if (entry && contentKey(entry.note) === contentKey(note)) {
      next = restoreItem(next, note.id);
      ids.set(note.id, note.id);
    } else {
      newNotes.add(note.id);
      ids.set(note.id, freeId(note.id));
    }
  }

  const isOnNewNote = (photo: Photo) => photo.noteId !== null && newNotes.has(photo.noteId);
  const photos = Object.values(imported.photos);
  const presentPhotos = findPresent(
    next.photos,
    Object.fromEntries(photos.filter((photo) => !isOnNewNote(photo)).map((photo) => [photo.id, photo])),
    photoKey,
    (id) => next.deletedPhotos[id]?.photo,
  );
  const missingPhotos = photos.filter(({ id }) => !presentPhotos.has(id));
  for (const [id, here] of presentPhotos) ids.set(id, here);
  for (const photo of missingPhotos) {
    const entry = next.deletedPhotos[photo.id];
    const isBack = entry && !isOnNewNote(photo) && photoKey(entry.photo) === photoKey(photo);
    if (isBack) next = restoreItem(next, photo.id);
    ids.set(photo.id, isBack ? photo.id : freeId(photo.id));
  }

  const groupIds = new Map<string, string>();
  const groups = { ...next.groups };
  // What is added has to be seen.
  const opening: string[] = [];
  for (const id of new Set([...missing, ...missingPhotos].map((item) => item.groupId))) {
    if (!id) continue;
    const group = groups[id] ?? { ...imported.groups[id]!, id: freeId(id), collapsed: false };
    groupIds.set(id, group.id);
    groups[group.id] = group;
    if (group.collapsed) opening.push(group.id);
  }

  const renamed = <T extends Note | Photo>(item: T): T => ({
    ...item,
    id: ids.get(item.id)!,
    groupId: item.groupId && groupIds.get(item.groupId)!,
  });
  const newPhotos = missingPhotos.map((photo) => ({
    ...renamed(photo),
    noteId: photo.noteId && ids.get(photo.noteId)!,
  }));
  const arrivals = {
    ...emptyBoard,
    notes: byId(missing.map(renamed)),
    photos: byId(newPhotos),
  };
  const added = [...Object.keys(arrivals.notes), ...Object.keys(arrivals.photos)];
  if (added.length > 0) {
    const others = without(next, added);
    // The photos on a note that is here already need no place: they stick to it.
    const onPresent = newPhotos.filter(({ noteId }) => noteId && !arrivals.notes[noteId]);
    // A note that is back has the photos that it had here on it as well.
    const onArrivals = Object.values(others.photos).filter(({ noteId }) => noteId && arrivals.notes[noteId]);
    const placed = placeItems(
      { ...others, groups, photos: { ...others.photos, ...byId(onPresent) } },
      { ...arrivals, photos: { ...arrivals.photos, ...byId(onArrivals) } },
      groupShifts(board, imported, ids, groupIds),
    );
    // In the order of the file: of several equal notes, the next import of the file then
    // finds the same one for each, and with it the arrows that are there already.
    next = {
      ...placed,
      notes: inOrder(placed.notes, others.notes, arrivals.notes),
      photos: inOrder(placed.photos, others.photos, arrivals.photos),
    };
    for (const id of opening) next = openGroup(next, id);
  }

  const arrows = missingArrows(next, imported, ids, freeId);
  if (arrows.length > 0) {
    next = { ...next, arrows: { ...next.arrows, ...byId(arrows) } };
  }

  const deleted = missingDeleted(next, imported, ids, freeId);
  if (deleted.notes.length + deleted.photos.length > 0) {
    const entries = deleted.notes.map((entry) => [entry.note.id, entry]);
    const photoEntries = deleted.photos.map((entry) => [entry.photo.id, entry]);
    next = {
      ...next,
      deleted: { ...next.deleted, ...Object.fromEntries(entries) },
      deletedPhotos: { ...next.deletedPhotos, ...Object.fromEntries(photoEntries) },
    };
  }
  return {
    board: next,
    added,
    present: present.size + presentPhotos.size,
    arrows: arrows.length,
    deleted: deleted.notes.length,
    deletedPhotos: deleted.photos.length,
  };
}

function without(board: Board, ids: string[]): Board {
  const notes = { ...board.notes };
  const photos = { ...board.photos };
  for (const id of ids) {
    delete notes[id];
    delete photos[id];
  }
  return { ...board, notes, photos };
}

/** What was there before, and then what has come. */
function inOrder<T>(
  all: Readonly<Record<string, T>>,
  ...parts: Readonly<Record<string, T>>[]
): Record<string, T> {
  return Object.fromEntries(parts.flatMap(Object.keys).map((id) => [id, all[id]!]));
}

/** Equal for two notes that say the same. The order of the tags does not matter. */
function contentKey({ title, body, tags }: Note): string {
  return JSON.stringify([title, body, [...tags].sort()]);
}

/** Equal for two photos with the same picture and title. */
function photoKey({ file, title }: Photo): string {
  return JSON.stringify([file, title]);
}

/**
 * Which note on the board each note of the file is, and the same for photos. One on the
 * board stands for one of the file only, so that two equal ones in the file are two here as
 * well. The id counts first; a second version from an earlier import has another id, but
 * the same content.
 */
function findPresent<T extends { id: string }>(
  here: Readonly<Record<string, T>>,
  file: Readonly<Record<string, T>>,
  keyOf: (item: T) => string,
  deletedHere: (id: string) => T | undefined,
): Map<string, string> {
  const present = new Map<string, string>();
  const byContent = new Map<string, string[]>();
  for (const item of Object.values(here)) {
    const key = keyOf(item);
    const twin = file[item.id];
    if (twin && keyOf(twin) === key) {
      present.set(item.id, item.id);
      continue;
    }
    const equal = byContent.get(key);
    if (equal) equal.push(item.id);
    else byContent.set(key, [item.id]);
  }
  for (const item of Object.values(file)) {
    if (present.has(item.id)) continue;
    const key = keyOf(item);
    const deleted = deletedHere(item.id);
    // This one comes back from "Recently deleted".
    if (deleted && keyOf(deleted) === key) continue;
    const equal = byContent.get(key)?.shift();
    if (equal) present.set(item.id, equal);
  }
  return present;
}

function usedIds(board: Board): Set<string> {
  const deleted = [...Object.values(board.deleted), ...Object.values(board.deletedPhotos)];
  return new Set([
    ...Object.keys(board.notes),
    ...Object.keys(board.photos),
    ...Object.keys(board.groups),
    ...Object.keys(board.arrows),
    ...Object.keys(board.deleted),
    ...Object.keys(board.deletedPhotos),
    ...deleted.flatMap((entry) => entry.arrows.map((arrow) => arrow.id)),
  ]);
}

/** How far each group on the board has moved since the file was saved. */
function groupShifts(
  board: Board,
  file: Board,
  ids: ReadonlyMap<string, string>,
  groupIds: ReadonlyMap<string, string>,
): Map<string, Point> {
  const shifts = new Map<string, Point>();
  const frames = groupFrames(board);
  const fileFrames = groupFrames(file);
  for (const [id, hereId] of groupIds) {
    const frame = frames.get(hereId);
    if (!frame) continue;
    const members = [...cardsById(file).values()].filter((card) => card.groupId === id);
    let from: Point = fileFrames.get(id)!;
    let to: Point = frame;
    for (const member of members) {
      const here = itemOf(board, member.id) ?? itemOf(board, ids.get(member.id)!);
      if (here?.groupId !== hereId) continue;
      from = itemOf(file, member.id)!;
      to = here;
      break;
    }
    shifts.set(hereId, { x: to.x - from.x, y: to.y - from.y });
  }
  return shifts;
}

const pairOf = (a: string, b: string) => JSON.stringify([a, b].sort());

/** The arrows of the file between notes and photos that are not connected here. */
function missingArrows(
  board: Board,
  file: Board,
  ids: ReadonlyMap<string, string>,
  freeId: (id: string) => string,
): Arrow[] {
  const connected = new Set(Object.values(board.arrows).map(({ from, to }) => pairOf(from, to)));
  return Object.values(file.arrows).flatMap((arrow) => {
    const from = ids.get(arrow.from)!;
    const to = ids.get(arrow.to)!;
    if (connected.has(pairOf(from, to))) return [];
    return [{ ...arrow, id: freeId(arrow.id), from, to }];
  });
}

/** The notes and photos that are deleted in the file and unknown here. */
function missingDeleted(
  board: Board,
  file: Board,
  ids: ReadonlyMap<string, string>,
  freeId: (id: string) => string,
): { notes: DeletedNote[]; photos: DeletedPhoto[] } {
  const isUnknown = (id: string) =>
    !itemOf(board, id) && !board.deleted[id] && !board.deletedPhotos[id];
  const notes = Object.values(file.deleted).filter(({ note }) => isUnknown(note.id));
  const photos = Object.values(file.deletedPhotos).filter(({ photo }) => isUnknown(photo.id));
  const unknown = [...notes.map(({ note }) => note), ...photos.map(({ photo }) => photo)];
  const deletedIds = new Map(unknown.map(({ id }) => [id, freeId(id)]));
  const idOf = (id: string) => deletedIds.get(id) ?? ids.get(id) ?? id;
  // An arrow between two deleted notes is in both entries and stays one arrow.
  const arrowIds = new Map<string, string>();
  const arrowIdOf = (id: string) => {
    if (!arrowIds.has(id)) arrowIds.set(id, freeId(id));
    return arrowIds.get(id)!;
  };
  const renamed = (arrows: Arrow[]) =>
    arrows.map((arrow) => ({
      ...arrow,
      id: arrowIdOf(arrow.id),
      from: idOf(arrow.from),
      to: idOf(arrow.to),
    }));
  return {
    notes: notes.map((entry) => ({
      ...entry,
      note: { ...entry.note, id: idOf(entry.note.id) },
      arrows: renamed(entry.arrows),
    })),
    photos: photos.map((entry) => {
      const { id, noteId } = entry.photo;
      const photo = { ...entry.photo, id: idOf(id), noteId: noteId && idOf(noteId) };
      return { ...entry, photo, arrows: renamed(entry.arrows) };
    }),
  };
}

function byId<T extends { id: string }>(items: T[]): Record<string, T> {
  return Object.fromEntries(items.map((item) => [item.id, item]));
}
