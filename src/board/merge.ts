import { dropExpired, restoreNote } from "./board";
import { groupFrames } from "./groups";
import { placeNotes } from "./place";
import type { Arrow, Board, DeletedNote, Note, Point } from "./types";

export interface Merge {
  /** The same object as before when there was nothing to add. */
  board: Board;
  /** The ids of the notes that are new on the canvas. */
  added: string[];
  /** How many notes of the file were on the canvas already. */
  present: number;
  arrows: number;
  /** How many notes are new in "Recently deleted". */
  deleted: number;
}

/**
 * Adds what is in `file` but not on the board, and changes nothing that is there. Only
 * a group that has no room for its added notes moves.
 * A note counts as there when its title, text and tags are the same, wherever it is.
 */
export function addBoard(board: Board, file: Board, newId: () => string, now: number): Merge {
  const imported = dropExpired(file, now);
  const present = findPresent(board, imported);
  const missing = Object.values(imported.notes).filter(({ id }) => !present.has(id));

  const used = usedIds(board);
  /** Something new keeps its id, unless something else has it here. */
  const freeId = (id: string) => {
    const free = used.has(id) ? newId() : id;
    used.add(free);
    return free;
  };

  // Notes that come back from "Recently deleted" bring the arrows that they had here.
  let next = board;
  const ids = new Map(present);
  for (const note of missing) {
    const entry = board.deleted[note.id];
    if (entry && contentKey(entry.note) === contentKey(note)) {
      next = restoreNote(next, note.id);
      ids.set(note.id, note.id);
    } else {
      ids.set(note.id, freeId(note.id));
    }
  }

  const groupIds = new Map<string, string>();
  const groups = { ...next.groups };
  for (const id of new Set(missing.map((note) => note.groupId))) {
    if (!id) continue;
    const group = groups[id] ?? { ...imported.groups[id]!, id: freeId(id) };
    groupIds.set(id, group.id);
    // The added notes have to be seen.
    groups[group.id] = { ...group, collapsed: false };
  }

  const arrivals = missing.map((note) => ({
    ...note,
    id: ids.get(note.id)!,
    groupId: note.groupId && groupIds.get(note.groupId)!,
  }));
  const added = arrivals.map((note) => note.id);
  if (arrivals.length > 0) {
    const others = { ...next.notes };
    for (const id of added) delete others[id];
    const placed = placeNotes(
      { ...next, notes: others, groups },
      arrivals,
      groupShifts(board, imported, ids, groupIds),
    );
    // In the order of the file: of several equal notes, the next import of the file then
    // finds the same one for each, and with it the arrows that are there already.
    const inOrder = added.map((id) => [id, placed.notes[id]!]);
    const present = Object.keys(others).map((id) => [id, placed.notes[id]!]);
    next = { ...placed, notes: Object.fromEntries([...present, ...inOrder]) };
  }

  const arrows = missingArrows(next, imported, ids, freeId);
  if (arrows.length > 0) {
    next = { ...next, arrows: { ...next.arrows, ...byId(arrows) } };
  }

  const deleted = missingDeleted(next, imported, ids, freeId);
  if (deleted.length > 0) {
    const entries = deleted.map((entry) => [entry.note.id, entry]);
    next = { ...next, deleted: { ...next.deleted, ...Object.fromEntries(entries) } };
  }
  return {
    board: next,
    added,
    present: present.size,
    arrows: arrows.length,
    deleted: deleted.length,
  };
}

/** Equal for two notes that say the same. The order of the tags does not matter. */
function contentKey({ title, body, tags }: Note): string {
  return JSON.stringify([title, body, [...tags].sort()]);
}

/**
 * Which note on the board each note of the file is. A note stands for one of the file
 * only, so that two equal notes in the file are two here as well. The id counts first;
 * a second version from an earlier import has another id, but the same content.
 */
function findPresent(board: Board, file: Board): Map<string, string> {
  const present = new Map<string, string>();
  const byContent = new Map<string, string[]>();
  for (const note of Object.values(board.notes)) {
    const key = contentKey(note);
    const twin = file.notes[note.id];
    if (twin && contentKey(twin) === key) {
      present.set(note.id, note.id);
      continue;
    }
    const equal = byContent.get(key);
    if (equal) equal.push(note.id);
    else byContent.set(key, [note.id]);
  }
  for (const note of Object.values(file.notes)) {
    if (present.has(note.id)) continue;
    const key = contentKey(note);
    const entry = board.deleted[note.id];
    // This one comes back from "Recently deleted".
    if (entry && contentKey(entry.note) === key) continue;
    const equal = byContent.get(key)?.shift();
    if (equal) present.set(note.id, equal);
  }
  return present;
}

function usedIds(board: Board): Set<string> {
  const deleted = Object.values(board.deleted);
  return new Set([
    ...Object.keys(board.notes),
    ...Object.keys(board.groups),
    ...Object.keys(board.arrows),
    ...Object.keys(board.deleted),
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
    const members = Object.values(file.notes).filter((note) => note.groupId === id);
    let from: Point = fileFrames.get(id)!;
    let to: Point = frame;
    for (const member of members) {
      const here = board.notes[member.id] ?? board.notes[ids.get(member.id)!];
      if (here?.groupId !== hereId) continue;
      from = member;
      to = here;
      break;
    }
    shifts.set(hereId, { x: to.x - from.x, y: to.y - from.y });
  }
  return shifts;
}

const pairOf = (a: string, b: string) => JSON.stringify([a, b].sort());

/** The arrows of the file between notes that are not connected here. */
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

/** The notes that are deleted in the file and unknown here. */
function missingDeleted(
  board: Board,
  file: Board,
  ids: ReadonlyMap<string, string>,
  freeId: (id: string) => string,
): DeletedNote[] {
  const unknown = Object.values(file.deleted).filter(
    ({ note }) => !board.notes[note.id] && !board.deleted[note.id],
  );
  const deletedIds = new Map(unknown.map(({ note }) => [note.id, freeId(note.id)]));
  const idOf = (id: string) => deletedIds.get(id) ?? ids.get(id) ?? id;
  // An arrow between two deleted notes is in both entries and stays one arrow.
  const arrowIds = new Map<string, string>();
  const arrowIdOf = (id: string) => {
    if (!arrowIds.has(id)) arrowIds.set(id, freeId(id));
    return arrowIds.get(id)!;
  };
  return unknown.map(({ note, deletedAt, arrows }) => ({
    note: { ...note, id: idOf(note.id) },
    deletedAt,
    arrows: arrows.map((arrow) => ({
      ...arrow,
      id: arrowIdOf(arrow.id),
      from: idOf(arrow.from),
      to: idOf(arrow.to),
    })),
  }));
}

function byId<T extends { id: string }>(items: T[]): Record<string, T> {
  return Object.fromEntries(items.map((item) => [item.id, item]));
}
