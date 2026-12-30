import { cardIds, cardsById, cardsOf, findCards, groupIdOf, rectOf, shiftCards } from "./cards";
import {
  Boxes,
  centerOf,
  closestOutside,
  contains,
  findFreeSpot,
  GAP,
  includes,
  NOTE_WIDTH,
  overlaps,
  union,
  type Area,
} from "./geometry";
import { tagKey } from "./text";
import type { Arrow, Board, Group, Note, Photo, Point, Rect } from "./types";

export const FRAME_PADDING = 18;
export const FRAME_HEADER = 40;
export const COLLAPSED_SIZE = { width: NOTE_WIDTH, height: 68 };

export function groupName(group: Group): string {
  return group.name.trim() || "Untitled group";
}

export function notesOf(board: Board, groupId: string): Note[] {
  return Object.values(board.notes).filter((note) => note.groupId === groupId);
}

/** All photos in the group, also those that stick to a note in it. */
export function photosOf(board: Board, groupId: string): Photo[] {
  return Object.values(board.photos).filter(({ id }) => groupIdOf(board, id) === groupId);
}

/** The collapsed group that hides the note or photo, if there is one. */
export function hiddenIn(board: Board, id: string): Group | undefined {
  const groupId = groupIdOf(board, id);
  const group = groupId ? board.groups[groupId] : undefined;
  return group?.collapsed ? group : undefined;
}

/** Where an arrow to a note or photo ends on the canvas: there, or at the collapsed group that hides it. */
export function visibleEnd(board: Board, id: string): string {
  return hiddenIn(board, id)?.id ?? id;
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
 * The frame around everything in every group. It is always computed from the notes
 * and photos and stored nowhere, so it cannot disagree with them. `moved` holds
 * positions that count instead of those on the board, during a drag.
 */
export function groupFrames(board: Board, moved?: ReadonlyMap<string, Point>): Map<string, Rect> {
  const edges = new Map<string, { left: number; top: number; right: number; bottom: number }>();
  const cards = moved ? findCards(board, moved) : cardsById(board);
  for (const { groupId, x, y, width, height } of cards.values()) {
    if (!groupId) continue;
    const edge = edges.get(groupId);
    if (!edge) {
      edges.set(groupId, { left: x, top: y, right: x + width, bottom: y + height });
      continue;
    }
    edge.left = Math.min(edge.left, x);
    edge.top = Math.min(edge.top, y);
    edge.right = Math.max(edge.right, x + width);
    edge.bottom = Math.max(edge.bottom, y + height);
  }
  const frames = new Map<string, Rect>();
  for (const [id, { left, top, right, bottom }] of edges) {
    frames.set(id, framed({ x: left, y: top, width: right - left, height: bottom - top }));
  }
  return frames;
}

/** The frame for notes and photos that take up this much. */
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

/** The box around everything that can be seen of the notes and photos, or null when there are none. */
export function visibleBox(board: Board, ids: string[]): Rect | null {
  const frames = groupFrames(board);
  const boxes = ids.map((id) => {
    const group = hiddenIn(board, id);
    return group ? groupBox(group, frames.get(group.id)!) : rectOf(board, id)!;
  });
  return boxes.length > 0 ? boxes.reduce(union) : null;
}

/** Everything that something new should keep clear of. What is hidden counts, because it comes back. */
export function takenRects(board: Board): Rect[] {
  const loose = cardsOf(board).filter((card) => !card.groupId);
  return [...loose, ...groupFrames(board).values()];
}

/*
 * From here on, notes and photos are given by their ids. A photo that sticks to a note
 * stands for the note, because it is always where the note is.
 */

/** Makes a group of notes and photos, which leave the groups they were in. */
export function createGroup(board: Board, id: string, name: string, ids: string[]): Board {
  const members = cardIds(board, ids);
  if (members.length === 0) return board;
  const groups = { ...board.groups, [id]: { id, name, collapsed: false } };
  return withoutEmptyGroups(setGroup({ ...board, groups }, members, id));
}

/**
 * Adds notes and photos to a group. What lies elsewhere moves to a free place next to the
 * others in it. A group without room for them moves as a whole to where there is some.
 */
export function addToGroup(board: Board, groupId: string, ids: string[]): Board {
  const added = newIn(board, groupId, ids);
  if (added.length === 0) return board;
  const next = withoutEmptyGroups(setGroup(board, added, groupId));
  const staying = new Set(findStaying(board, next, groupId, added));
  const arriving = added.filter((id) => !staying.has(id));
  if (arriving.length === 0) return next;

  const space = spaceAround(withoutCards(next, arriving), groupId);
  const sizes = arriving.map((id) => cardsById(next).get(id)!);
  const rows = inRows(sizes, widthOf(columnsIn(groupFrames(board).get(groupId)!)));
  const places = placeTogether(space, rows) ?? placeOneByOne(space, sizes);
  if (places) return withPlaces(next, arriving, places);

  const moves = sidesOf(space, rows.size).map((start) => {
    const grown = union(space.frame, framed({ ...start, ...rows.size }));
    return { start, shift: shiftToRoom(grown, space.others) };
  });
  const length = ({ x, y }: Point) => Math.hypot(x, y);
  const { start, shift } = moves.reduce((best, move) =>
    length(move.shift) < length(best.shift) ? move : best,
  );
  const joined = withPlaces(next, arriving, startingAt(start, rows));
  return moveGroup(joined, groupId, shift);
}

/** Adds what the user has dropped on a group. In an open one it stays where it is. */
export function dropIntoGroup(board: Board, groupId: string, ids: string[]): Board {
  const added = newIn(board, groupId, ids);
  if (!board.groups[groupId]?.collapsed) {
    return added.length > 0 ? withoutEmptyGroups(setGroup(board, added, groupId)) : board;
  }
  let next = board;
  for (const id of added) {
    const joined = withoutEmptyGroups(setGroup(next, [id], groupId));
    const row = inRows([cardsById(joined).get(id)!], NOTE_WIDTH);
    const places = placeTogether(spaceAround(withoutCards(joined, [id]), groupId), row);
    // Together they move the group once, and not each on its own.
    if (!places) return addToGroup(board, groupId, added);
    next = withPlaces(joined, [id], places);
  }
  return next;
}

/** The cards that are not in the group yet. */
function newIn(board: Board, groupId: string, ids: string[]): string[] {
  if (!board.groups[groupId]) return [];
  return cardIds(board, ids).filter((id) => groupIdOf(board, id) !== groupId);
}

/** The added cards that lie in the frame already and do not make it reach anything else. */
function findStaying(before: Board, after: Board, groupId: string, added: string[]): string[] {
  // Dropped on a collapsed group, a note must not end up on top of the hidden ones.
  if (before.groups[groupId]!.collapsed) return [];
  const { frame, others } = spaceAround(withoutCards(after, added), groupId);
  let grown = frame;
  return added.filter((id) => {
    const rect = cardsById(before).get(id)!;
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
  const members: Rect[] = cardsOf(board).filter((card) => card.groupId === groupId);
  const others: Rect[] = cardsOf(board).filter((card) => !card.groupId);
  for (const [id, frame] of groupFrames(board)) if (id !== groupId) others.push(frame);
  const frame = groupFrames(board).get(groupId)!;
  return { frame, members, others, taken: new Boxes([...members, ...others]) };
}

/** What reaches into the frame already is no reason against a larger one. */
function reachesMore(frame: Rect, grown: Rect, others: Rect[]): boolean {
  return others.some((rect) => overlaps(rect, grown) && !overlaps(rect, frame));
}

/** The places right beside what is in the group: below, right, left and above. */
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

/** Added cards lie in rows that are as wide as the group, counted in notes. */
function columnsIn(frame: Rect): number {
  return Math.max(1, Math.floor((frame.width - 2 * FRAME_PADDING + GAP) / (NOTE_WIDTH + GAP)));
}

function widthOf(columns: number): number {
  return columns * (NOTE_WIDTH + GAP) - GAP;
}

function placeTogether(space: Space, rows: Rows): Point[] | undefined {
  const start = placeBeside(space, rows.size);
  return start && startingAt(start, rows);
}

function placeOneByOne(space: Space, sizes: Size[]): Point[] | undefined {
  const { frame, members, others } = space;
  const filling = { frame, members: [...members], others, taken: new Boxes([...members, ...others]) };
  const places: Point[] = [];
  for (const { width, height } of sizes) {
    const place = placeBeside(filling, { width, height });
    if (!place) return undefined;
    places.push(place);
    addMember(filling, { ...place, width, height });
  }
  return places;
}

/** Takes something into the group, so that the next one finds another place. */
export function addMember(space: Space, rect: Rect): void {
  space.frame = union(space.frame, framed(rect));
  space.members.push(rect);
  space.taken.add(rect);
}

/**
 * A free place for more cards of a group. It is right beside the frame where the frame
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

/** Moves a group with everything in it, also what was deleted from it. */
export function moveGroup(board: Board, groupId: string, shift: Point): Board {
  const members = cardsOf(board).filter((card) => card.groupId === groupId);
  const next = shiftCards(board, new Map(members.map(({ id }) => [id, shift])));
  return moveDeleted(next, new Map([[groupId, shift]]));
}

/**
 * Takes along what was deleted from the groups and notes that move, for the time when it is
 * restored. The ways are given by the ids of the groups and of notes and photos in none.
 */
export function moveDeleted(board: Board, ways: ReadonlyMap<string, Point>): Board {
  const shifted = <T extends Point>(item: T, way: Point): T => ({ ...item, x: item.x + way.x, y: item.y + way.y });
  const deleted = { ...board.deleted };
  for (const [id, entry] of Object.entries(deleted)) {
    const way = ways.get(entry.note.groupId ?? "");
    if (way) deleted[id] = { ...entry, note: shifted(entry.note, way) };
  }
  const deletedPhotos = { ...board.deletedPhotos };
  for (const [id, entry] of Object.entries(deletedPhotos)) {
    const { noteId, groupId } = entry.photo;
    const note = noteId ? (board.notes[noteId] ?? board.deleted[noteId]?.note) : undefined;
    const way = ways.get(note?.groupId ?? groupId ?? noteId ?? id);
    if (!way) continue;
    // On a note its place is given from the note.
    const photo = noteId ? entry.photo : shifted(entry.photo, way);
    deletedPhotos[id] = { ...entry, photo, place: shifted(entry.place, way) };
  }
  return { ...board, deleted, deletedPhotos };
}

function withPlaces(board: Board, ids: string[], places: Point[]): Board {
  const cards = cardsById(board);
  const ways = ids.map((id, index) => {
    const { x, y } = cards.get(id)!;
    return [id, { x: places[index]!.x - x, y: places[index]!.y - y }] as const;
  });
  return shiftCards(board, new Map(ways));
}

/** Takes notes and photos out of their groups. What would still lie in the frame moves out of it. */
export function removeFromGroup(board: Board, ids: string[]): Board {
  const removed = cardIds(board, ids).filter((id) => groupIdOf(board, id));
  if (removed.length === 0) return board;
  let next = withoutEmptyGroups(setGroup(board, removed, null));
  for (const id of removed) {
    const others = withoutCards(next, [id]);
    const card = cardsById(next).get(id)!;
    const frame = groupFrames(others).get(groupIdOf(board, id)!);
    if (!frame || !overlaps(frame, card)) continue;
    next = withPlaces(next, [id], [findFreeSpot(card, card, takenRects(others))]);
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

/** Deletes groups but not what is in them. */
export function deleteGroups(board: Board, ids: string[]): Board {
  const groups = new Set(ids.filter((id) => board.groups[id]));
  if (groups.size === 0) return board;
  const members = cardsOf(board).filter(({ groupId }) => groupId && groups.has(groupId));
  return withoutEmptyGroups(
    setGroup(
      board,
      members.map((card) => card.id),
      null,
    ),
  );
}

/** A group lives as long as something is in it: otherwise it would have no place on the canvas. */
export function withoutEmptyGroups(board: Board): Board {
  const items = [...Object.values(board.notes), ...Object.values(board.photos)];
  const used = new Set(items.map((item) => item.groupId));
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
  const taken = takenRects(withoutCards(board, noteIds));
  const frame = groupFrames(createGroup(board, "frame", "", noteIds)).get("frame")!;
  if (!taken.some((rect) => overlaps(rect, frame))) return board;

  const columns = Math.ceil(Math.sqrt(noteIds.length));
  const rows = inRows(
    noteIds.map((id) => cardsById(board).get(id)!),
    widthOf(columns),
  );
  const size = framed({ x: 0, y: 0, ...rows.size });
  const middle = centerOf(frame);
  const wanted = {
    x: Math.round(middle.x - size.width / 2),
    y: Math.round(middle.y - size.height / 2),
  };
  const place = findFreeSpot(size, wanted, taken);
  const start = { x: place.x + FRAME_PADDING, y: place.y + FRAME_HEADER };
  return withPlaces(board, noteIds, startingAt(start, rows));
}

/** The board for finding places on it. The photos on a note that is left out are no longer cards. */
function withoutCards(board: Board, ids: string[]): Board {
  const left = new Set(ids);
  const kept = <T>(items: Readonly<Record<string, T>>) =>
    Object.fromEntries(Object.entries(items).filter(([id]) => !left.has(id)));
  return { ...board, notes: kept(board.notes), photos: kept(board.photos) };
}

function setGroup(board: Board, ids: string[], groupId: string | null): Board {
  const notes = { ...board.notes };
  const photos = { ...board.photos };
  for (const id of ids) {
    if (notes[id]) notes[id] = { ...notes[id], groupId };
    else photos[id] = { ...photos[id]!, groupId };
  }
  return { ...board, notes, photos };
}

/** Places next to each other, given from the first one, and the size of all of them. */
interface Rows {
  places: Point[];
  size: Size;
}

/** Starts a new row whenever the next one would go beyond the width. */
function inRows(sizes: Size[], width: number): Rows {
  const places: Point[] = [];
  const size = { width: 0, height: 0 };
  let [x, y] = [0, 0];
  for (const next of sizes) {
    if (x > 0 && x + next.width > width) [x, y] = [0, size.height + GAP];
    places.push({ x, y });
    size.width = Math.max(size.width, x + next.width);
    size.height = Math.max(size.height, y + next.height);
    x += next.width + GAP;
  }
  return { places, size };
}

function startingAt(start: Point, { places }: Rows): Point[] {
  return places.map(({ x, y }) => ({ x: start.x + x, y: start.y + y }));
}
