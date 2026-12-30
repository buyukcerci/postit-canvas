import {
  Boxes,
  centerOf,
  closestOutside,
  contains,
  findFreeSpot,
  GAP,
  includes,
  NOTE_HEIGHT,
  NOTE_WIDTH,
  noteRect,
  overlaps,
  union,
  type Area,
} from "./geometry";
import { tagKey } from "./text";
import type { Arrow, Board, Group, Note, Point, Rect } from "./types";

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

/** Where an arrow to the note ends on the canvas: at the note, or at the collapsed group that hides it. */
export function visibleEnd(board: Board, noteId: string): string {
  return hiddenIn(board, board.notes[noteId]!)?.id ?? noteId;
}

/** Arrows that are drawn as one line, because they have the same two ends on the canvas. */
export interface Bundle {
  /** The ends of the first arrow. */
  from: string;
  to: string;
  arrows: Arrow[];
}

/** The lines on the canvas by their two ends. Arrows inside of a collapsed group have none. */
export function bundleArrows(board: Board): Map<string, Bundle> {
  const bundles = new Map<string, Bundle>();
  for (const arrow of Object.values(board.arrows)) {
    const from = visibleEnd(board, arrow.from);
    const to = visibleEnd(board, arrow.to);
    if (from === to) continue;
    const key = from < to ? `${from} ${to}` : `${to} ${from}`;
    const bundle = bundles.get(key);
    if (bundle) bundle.arrows.push(arrow);
    else bundles.set(key, { from, to, arrows: [arrow] });
  }
  return bundles;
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
    frames.set(id, framed({ x: left, y: top, width: right - left, height: bottom - top }));
  }
  return frames;
}

/** The frame for notes that take up this much. */
export function framed({ x, y, width, height }: Rect): Rect {
  return {
    x: x - FRAME_PADDING,
    y: y - FRAME_HEADER,
    width: width + 2 * FRAME_PADDING,
    height: height + FRAME_HEADER + FRAME_PADDING,
  };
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

/** The box around everything that can be seen of the notes, or null when there are none. */
export function visibleBox(board: Board, notes: Note[]): Rect | null {
  const frames = groupFrames(board);
  const boxes = notes.map((note) => {
    const group = hiddenIn(board, note);
    return group ? groupBox(group, frames.get(group.id)!) : noteRect(note);
  });
  return boxes.length > 0 ? boxes.reduce(union) : null;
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

/**
 * Adds notes to a group. A note that lies elsewhere moves to a free place next to the
 * others in it. A group without room for them moves as a whole to where there is some.
 */
export function addToGroup(board: Board, groupId: string, noteIds: string[]): Board {
  const added = newIn(board, groupId, noteIds);
  if (added.length === 0) return board;
  const next = withoutEmptyGroups(setGroup(board, added, groupId));
  const staying = new Set(findStaying(board, next, groupId, added));
  const arriving = added.filter((id) => !staying.has(id));
  if (arriving.length === 0) return next;

  const space = spaceAround(withoutNotes(next, arriving), groupId);
  const columns = columnsIn(groupFrames(board).get(groupId)!);
  const places =
    placeTogether(space, arriving.length, columns) ?? placeOneByOne(space, arriving.length);
  if (places) return withPlaces(next, arriving, places);

  const size = gridSize(arriving.length, columns);
  const moves = sidesOf(space, size).map((start) => {
    const grown = union(space.frame, framed({ ...start, ...size }));
    return { start, shift: shiftToRoom(grown, space.others) };
  });
  const length = ({ x, y }: Point) => Math.hypot(x, y);
  const { start, shift } = moves.reduce((best, move) =>
    length(move.shift) < length(best.shift) ? move : best,
  );
  const joined = withPlaces(next, arriving, gridPlaces(start, arriving.length, columns));
  return moveGroup(joined, groupId, shift);
}

/** Adds notes that the user has dropped on a group. In an open one they stay where they are. */
export function dropIntoGroup(board: Board, groupId: string, noteIds: string[]): Board {
  const added = newIn(board, groupId, noteIds);
  if (!board.groups[groupId]?.collapsed) {
    return added.length > 0 ? withoutEmptyGroups(setGroup(board, added, groupId)) : board;
  }
  let next = board;
  for (const id of added) {
    const joined = withoutEmptyGroups(setGroup(next, [id], groupId));
    const places = placeTogether(spaceAround(withoutNotes(joined, [id]), groupId), 1, 1);
    // Together they move the group once, and not each on its own.
    if (!places) return addToGroup(board, groupId, added);
    next = withPlaces(joined, [id], places);
  }
  return next;
}

/** Those of the notes that are not in the group yet. */
function newIn(board: Board, groupId: string, noteIds: string[]): string[] {
  if (!board.groups[groupId]) return [];
  return noteIds.filter((id) => board.notes[id] && board.notes[id].groupId !== groupId);
}

/** The added notes that lie in the frame already and do not make it reach anything else. */
function findStaying(before: Board, after: Board, groupId: string, added: string[]): string[] {
  // Dropped on a collapsed group, a note must not end up on top of the hidden ones.
  if (before.groups[groupId]!.collapsed) return [];
  const { frame, others } = spaceAround(withoutNotes(after, added), groupId);
  let grown = frame;
  return added.filter((id) => {
    const rect = noteRect(before.notes[id]!);
    const wider = union(grown, framed(rect));
    if (!contains(frame, centerOf(rect)) || reachesMore(frame, wider, others)) return false;
    grown = wider;
    return true;
  });
}

type Size = Pick<Rect, "width" | "height">;

/** A group and everything else that takes up space. */
export interface Space {
  frame: Rect;
  members: Rect[];
  others: Rect[];
  /** The members and the others. */
  taken: Boxes;
}

export function spaceAround(board: Board, groupId: string): Space {
  const notes = notesOf(board, groupId);
  const members = notes.map(noteRect);
  const others = takenRects(withoutNotes(board, notes.map((note) => note.id)));
  const frame = groupFrames(board).get(groupId)!;
  return { frame, members, others, taken: new Boxes([...members, ...others]) };
}

/** What reaches into the frame already is no reason against a larger one. */
function reachesMore(frame: Rect, grown: Rect, others: Rect[]): boolean {
  return others.some((rect) => overlaps(rect, grown) && !overlaps(rect, frame));
}

/** The places right beside the notes of the group: below, right, left and above. */
function sidesOf({ frame }: Space, size: Size): Point[] {
  const left = frame.x + FRAME_PADDING;
  const top = frame.y + FRAME_HEADER;
  return [
    { x: left, y: frame.y + frame.height - FRAME_PADDING + GAP },
    { x: frame.x + frame.width - FRAME_PADDING + GAP, y: top },
    { x: left - GAP - size.width, y: top },
    { x: left, y: top - GAP - size.height },
  ];
}

/** Added notes lie in a grid that is as wide as the group. */
function columnsIn(frame: Rect): number {
  return Math.max(1, Math.floor((frame.width - 2 * FRAME_PADDING + GAP) / (NOTE_WIDTH + GAP)));
}

function placeTogether(space: Space, count: number, columns: number): Point[] | undefined {
  const start = placeBeside(space, gridSize(count, columns));
  return start && gridPlaces(start, count, columns);
}

function placeOneByOne(space: Space, count: number): Point[] | undefined {
  const size = { width: NOTE_WIDTH, height: NOTE_HEIGHT };
  const { frame, members, others } = space;
  const filling = { frame, members: [...members], others, taken: new Boxes([...members, ...others]) };
  const places: Point[] = [];
  while (places.length < count) {
    const place = placeBeside(filling, size);
    if (!place) return undefined;
    places.push(place);
    addMember(filling, place);
  }
  return places;
}

/** Takes a note into the group, so that the next one finds another place. */
export function addMember(space: Space, place: Point): void {
  const rect = noteRect(place);
  space.frame = union(space.frame, framed(rect));
  space.members.push(rect);
  space.taken.add(rect);
}

/**
 * A free place for more notes of a group. It is right beside the frame where the frame
 * can grow without reaching anything else, or else the closest place where it can.
 */
function placeBeside(space: Space, size: Size): Point | undefined {
  const sides = sidesOf(space, size);
  return sides.find((at) => isClear(space, { ...at, ...size })) ?? findRoom(space, size, sides[0]!);
}

/** Whether something new in the group covers nothing, and its frame reaches nothing else. */
export function isClear({ frame, others, taken }: Space, added: Rect): boolean {
  return !taken.meet(added) && !reachesMore(frame, union(frame, framed(added)), others);
}

/** A place in the group near `wanted` where something new fits, or nothing when the group is closed in. */
export function findRoom(space: Space, size: Size, wanted: Point): Point | undefined {
  // Half a note apart looks tidier than close along the edge of something.
  const spot = findFreeSpot(size, wanted, space.taken);
  return isClear(space, { ...spot, ...size }) ? spot : closestRoom(space, size, wanted);
}

function closestRoom(
  { frame, members, others }: Space,
  { width, height }: Size,
  wanted: Point,
): Point | undefined {
  const space = GAP / 2;
  const covering = [...members, ...others].map((rect) => ({
    left: rect.x - space - width,
    top: rect.y - space - height,
    right: rect.x + rect.width + space,
    bottom: rect.y + rect.height + space,
  }));
  // From somewhere on, the frame reaches what lies beside it, and from there on always.
  const reaching = others
    .filter((rect) => !overlaps(rect, frame))
    .map((rect) => {
      const isRight = rect.x >= frame.x + frame.width;
      const isLeft = rect.x + rect.width <= frame.x;
      const isBelow = rect.y >= frame.y + frame.height;
      const isAbove = rect.y + rect.height <= frame.y;
      return {
        left: isRight ? rect.x - FRAME_PADDING - width : -Infinity,
        right: isLeft ? rect.x + rect.width + FRAME_PADDING : Infinity,
        top: isBelow ? rect.y - FRAME_PADDING - height : -Infinity,
        bottom: isAbove ? rect.y + rect.height + FRAME_HEADER : Infinity,
      };
    });
  // Most of these areas lie in others, for example everything that is behind the first row of notes.
  let outer: Area[] = [];
  for (const area of reaching) if (!outer.some((other) => includes(other, area))) outer.push(area);
  outer = outer.filter((area, index) => !outer.some((other, i) => i > index && includes(other, area)));
  const inner = covering.filter((area) => !outer.some((other) => includes(other, area)));
  return closestOutside(wanted, [...inner, ...outer]);
}

/** The shortest way for a frame to a place where nothing else is in it. In whole numbers, like all moves. */
export function shiftToRoom(frame: Rect, others: Rect[]): Point {
  const areas = others.map((rect) => ({
    left: Math.floor(rect.x - GAP - frame.x - frame.width),
    top: Math.floor(rect.y - GAP - frame.y - frame.height),
    right: Math.ceil(rect.x + rect.width + GAP - frame.x),
    bottom: Math.ceil(rect.y + rect.height + GAP - frame.y),
  }));
  // There is always a place: beside everything.
  return closestOutside({ x: 0, y: 0 }, areas)!;
}

export function moveGroup(board: Board, groupId: string, shift: Point): Board {
  const moved = notesOf(board, groupId).map(
    (note) => [note.id, { ...note, x: note.x + shift.x, y: note.y + shift.y }] as const,
  );
  return { ...board, notes: { ...board.notes, ...Object.fromEntries(moved) } };
}

function withPlaces(board: Board, noteIds: string[], places: Point[]): Board {
  const notes = { ...board.notes };
  noteIds.forEach((id, index) => {
    notes[id] = { ...notes[id]!, ...places[index]! };
  });
  return { ...board, notes };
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
  const taken = takenRects(withoutNotes(board, noteIds));
  const frame = groupFrames(createGroup(board, "frame", "", noteIds)).get("frame")!;
  if (!taken.some((rect) => overlaps(rect, frame))) return board;

  const columns = Math.ceil(Math.sqrt(noteIds.length));
  const size = framed({ x: 0, y: 0, ...gridSize(noteIds.length, columns) });
  const middle = centerOf(frame);
  const wanted = {
    x: Math.round(middle.x - size.width / 2),
    y: Math.round(middle.y - size.height / 2),
  };
  const place = findFreeSpot(size, wanted, taken);
  const start = { x: place.x + FRAME_PADDING, y: place.y + FRAME_HEADER };
  return withPlaces(board, noteIds, gridPlaces(start, noteIds.length, columns));
}

function withoutNotes(board: Board, noteIds: string[]): Board {
  const left = new Set(noteIds);
  const kept = Object.entries(board.notes).filter(([id]) => !left.has(id));
  return { ...board, notes: Object.fromEntries(kept) };
}

function setGroup(board: Board, noteIds: string[], groupId: string | null): Board {
  const notes = { ...board.notes };
  for (const id of noteIds) notes[id] = { ...notes[id]!, groupId };
  return { ...board, notes };
}

function gridSize(count: number, columns: number): Size {
  return {
    width: Math.min(columns, count) * (NOTE_WIDTH + GAP) - GAP,
    height: Math.ceil(count / columns) * (NOTE_HEIGHT + GAP) - GAP,
  };
}

export function gridPlaces(start: Point, count: number, columns: number): Point[] {
  return Array.from({ length: count }, (_, index) => ({
    x: start.x + (index % columns) * (NOTE_WIDTH + GAP),
    y: start.y + Math.floor(index / columns) * (NOTE_HEIGHT + GAP),
  }));
}
