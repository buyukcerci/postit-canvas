import { centerOf, contains, findFreeSpot, GAP, NOTE_HEIGHT, NOTE_WIDTH, noteRect, overlaps } from "./geometry";
import { tagKey } from "./text";
import type { Board, Group, Note, Point, Rect } from "./types";

export const FRAME_PADDING = 18;
export const FRAME_HEADER = 40;
export const COLLAPSED_SIZE = { width: NOTE_WIDTH, height: 68 };

export function groupName(group: Group): string {
  return group.name.trim() || "Untitled group";
}

export function notesOf(board: Board, groupId: string): Note[] {
  return Object.values(board.notes).filter((note) => note.groupId === groupId);
}

/** The collapsed group that hides the note, if there is one. */
export function hiddenIn(board: Board, note: Note): Group | undefined {
  const group = note.groupId ? board.groups[note.groupId] : undefined;
  return group?.collapsed ? group : undefined;
}

/**
 * The frame around the notes of every group. It is always computed from the
 * notes and stored nowhere, so it cannot disagree with them. `moved` holds
 * positions that count instead of those on the board, during a drag.
 */
export function groupFrames(board: Board, moved?: ReadonlyMap<string, Point>): Map<string, Rect> {
  const edges = new Map<string, { left: number; top: number; right: number; bottom: number }>();
  for (const note of Object.values(board.notes)) {
    if (!note.groupId) continue;
    const { x, y } = moved?.get(note.id) ?? note;
    const edge = edges.get(note.groupId);
    if (!edge) {
      edges.set(note.groupId, { left: x, top: y, right: x + NOTE_WIDTH, bottom: y + NOTE_HEIGHT });
      continue;
    }
    edge.left = Math.min(edge.left, x);
    edge.top = Math.min(edge.top, y);
    edge.right = Math.max(edge.right, x + NOTE_WIDTH);
    edge.bottom = Math.max(edge.bottom, y + NOTE_HEIGHT);
  }
  const frames = new Map<string, Rect>();
  for (const [id, { left, top, right, bottom }] of edges) {
    frames.set(id, {
      x: left - FRAME_PADDING,
      y: top - FRAME_HEADER,
      width: right - left + 2 * FRAME_PADDING,
      height: bottom - top + FRAME_HEADER + FRAME_PADDING,
    });
  }
  return frames;
}

/** What a group takes up on the screen: the frame, or the small card when it is collapsed. */
export function groupBox(group: Group, frame: Rect): Rect {
  return group.collapsed ? { x: frame.x, y: frame.y, ...COLLAPSED_SIZE } : frame;
}

/** The group at a place on the canvas. */
export function groupAt(
  board: Board,
  frames: ReadonlyMap<string, Rect>,
  point: Point,
): Group | undefined {
  for (const [id, frame] of frames) {
    const group = board.groups[id];
    if (group && contains(groupBox(group, frame), point)) return group;
  }
  return undefined;
}

/** Everything a new note or group should keep clear of. Hidden notes count, because they come back. */
export function takenRects(board: Board): Rect[] {
  const loose = Object.values(board.notes).filter((note) => !note.groupId);
  return [...loose.map(noteRect), ...groupFrames(board).values()];
}

/** Makes a group of the notes, which leave the groups they were in. */
export function createGroup(board: Board, id: string, name: string, noteIds: string[]): Board {
  const members = noteIds.filter((noteId) => board.notes[noteId]);
  if (members.length === 0) return board;
  const groups = { ...board.groups, [id]: { id, name, collapsed: false } };
  return withoutEmptyGroups(setGroup({ ...board, groups }, members, id));
}

/** Adds notes to a group. A note that lies elsewhere moves next to the others in it. */
export function addToGroup(board: Board, groupId: string, noteIds: string[]): Board {
  const added = noteIds.filter((id) => board.notes[id] && board.notes[id].groupId !== groupId);
  const frame = groupFrames(board).get(groupId);
  if (!frame || added.length === 0) return board;

  const notes = { ...board.notes };
  const outside = added.filter(
    // Dropped on a collapsed group, a note must not end up on top of the hidden ones.
    (id) => board.groups[groupId]!.collapsed || !contains(frame, centerOf(noteRect(notes[id]!))),
  );
  const start = { x: frame.x + FRAME_PADDING, y: frame.y + frame.height - FRAME_PADDING + GAP };
  const columns = Math.max(1, Math.floor((frame.width - 2 * FRAME_PADDING + GAP) / (NOTE_WIDTH + GAP)));
  gridPlaces(start, outside.length, columns).forEach((place, index) => {
    const id = outside[index]!;
    notes[id] = { ...notes[id]!, ...place };
  });
  return withoutEmptyGroups(setGroup({ ...board, notes }, added, groupId));
}

/** Takes notes out of their groups. One that would still lie in the frame moves out of it. */
export function removeFromGroup(board: Board, noteIds: string[]): Board {
  const removed = noteIds.filter((id) => board.notes[id]?.groupId);
  if (removed.length === 0) return board;
  let next = withoutEmptyGroups(setGroup(board, removed, null));
  for (const id of removed) {
    const others = { ...next, notes: { ...next.notes } };
    delete (others.notes as Record<string, Note>)[id];
    const note = next.notes[id]!;
    const frame = groupFrames(others).get(board.notes[id]!.groupId!);
    if (!frame || !overlaps(frame, noteRect(note))) continue;
    const size = { width: NOTE_WIDTH, height: NOTE_HEIGHT };
    const place = findFreeSpot(size, note, takenRects(others));
    next = { ...next, notes: { ...next.notes, [id]: { ...note, ...place } } };
  }
  return next;
}

export function changeGroup(board: Board, id: string, change: Partial<Omit<Group, "id">>): Board {
  const group = board.groups[id];
  if (!group) return board;
  const changed = (Object.keys(change) as (keyof typeof change)[]).some(
    (key) => change[key] !== group[key],
  );
  if (!changed) return board;
  return { ...board, groups: { ...board.groups, [id]: { ...group, ...change } } };
}

/** Deletes groups but not the notes in them. */
export function deleteGroups(board: Board, ids: string[]): Board {
  const groups = new Set(ids.filter((id) => board.groups[id]));
  if (groups.size === 0) return board;
  const members = Object.values(board.notes).filter(({ groupId }) => groupId && groups.has(groupId));
  return withoutEmptyGroups(
    setGroup(
      board,
      members.map((note) => note.id),
      null,
    ),
  );
}

/** A group lives as long as it has notes: without them it would have no place on the canvas. */
export function withoutEmptyGroups(board: Board): Board {
  const used = new Set(Object.values(board.notes).map((note) => note.groupId));
  const groups = Object.values(board.groups);
  const kept = groups.filter((group) => used.has(group.id));
  if (kept.length === groups.length) return board;
  return { ...board, groups: Object.fromEntries(kept.map((group) => [group.id, group])) };
}

export interface TagGrouping {
  board: Board;
  groupId: string | null;
  /** How many notes were added to the group. */
  added: number;
  /** How many notes with the tag stay where they are, because they are in another group. */
  elsewhere: number;
}

/**
 * Puts the notes with a tag in one group: the one that has the tag as its name,
 * or a new one. A note that is in another group stays there.
 */
export function groupByTag(board: Board, tag: string, newId: string): TagGrouping {
  const key = tagKey(tag);
  const tagged = Object.values(board.notes).filter((note) => note.tags.some((t) => tagKey(t) === key));
  const free = tagged.filter((note) => !note.groupId).map((note) => note.id);
  const existing = Object.values(board.groups).find((group) => tagKey(group.name.trim()) === key);
  const elsewhere = tagged.filter(({ groupId }) => groupId && groupId !== existing?.id).length;

  if (free.length === 0) {
    return { board, groupId: existing?.id ?? null, added: 0, elsewhere };
  }
  if (existing) {
    const next = addToGroup(board, existing.id, free);
    return { board: next, groupId: existing.id, added: free.length, elsewhere };
  }
  const next = createGroup(gather(board, free), newId, tag, free);
  return { board: next, groupId: newId, added: free.length, elsewhere };
}

/**
 * Moves notes together, so that a frame around them has nothing else in it.
 * When that is already so, they stay where the user has put them.
 */
function gather(board: Board, noteIds: string[]): Board {
  const members = new Set(noteIds);
  const others = Object.values(board.notes).filter((note) => !members.has(note.id));
  const rest = { ...board, notes: Object.fromEntries(others.map((note) => [note.id, note])) };
  const taken = takenRects(rest);
  const frame = groupFrames(createGroup(board, "frame", "", noteIds)).get("frame")!;
  if (!taken.some((rect) => overlaps(rect, frame))) return board;

  const columns = Math.ceil(Math.sqrt(noteIds.length));
  const rows = Math.ceil(noteIds.length / columns);
  const size = {
    width: columns * (NOTE_WIDTH + GAP) - GAP + 2 * FRAME_PADDING,
    height: rows * (NOTE_HEIGHT + GAP) - GAP + FRAME_HEADER + FRAME_PADDING,
  };
  const middle = centerOf(frame);
  const wanted = {
    x: Math.round(middle.x - size.width / 2),
    y: Math.round(middle.y - size.height / 2),
  };
  const place = findFreeSpot(size, wanted, taken);
  const start = { x: place.x + FRAME_PADDING, y: place.y + FRAME_HEADER };
  const notes = { ...board.notes };
  gridPlaces(start, noteIds.length, columns).forEach((at, index) => {
    const id = noteIds[index]!;
    notes[id] = { ...notes[id]!, ...at };
  });
  return { ...board, notes };
}

function setGroup(board: Board, noteIds: string[], groupId: string | null): Board {
  const notes = { ...board.notes };
  for (const id of noteIds) notes[id] = { ...notes[id]!, groupId };
  return { ...board, notes };
}

export function gridPlaces(start: Point, count: number, columns: number): Point[] {
  return Array.from({ length: count }, (_, index) => ({
    x: start.x + (index % columns) * (NOTE_WIDTH + GAP),
    y: start.y + Math.floor(index / columns) * (NOTE_HEIGHT + GAP),
  }));
}
