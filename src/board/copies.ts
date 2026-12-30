import { cardsOf, itemOf, rectOf, shiftCards } from "./cards";
import {
  centerOf,
  closestOutside,
  GAP,
  NOTE_HEIGHT,
  NOTE_WIDTH,
  noteRect,
  overlapOf,
  overlaps,
  padded,
  union,
  type Area,
} from "./geometry";
import { hiddenIn, shiftToRoom, takenRects } from "./groups";
import { placeOf } from "./photos";
import { emptyBoard, type Arrow, type Board, type Note, type Photo, type Point, type Rect } from "./types";

/**
 * The given notes with the photos on them, the given photos, and the arrows between all of
 * these, as a board of their own without groups. Null when there is no note or photo among them.
 */
export function copyOf(board: Board, ids: Iterable<string>): Board | null {
  const given = new Set([...ids].filter((id) => itemOf(board, id)));
  if (given.size === 0) return null;
  const notes = Object.values(board.notes)
    .filter(({ id }) => given.has(id))
    .map((note) => ({ ...note, groupId: null }));
  const photos = Object.values(board.photos).flatMap((photo) => {
    if (photo.noteId && given.has(photo.noteId)) return [photo];
    if (!given.has(photo.id)) return [];
    // Without its note it lies where it is seen now.
    return [{ ...photo, ...placeOf(board, photo), noteId: null, groupId: null }];
  });
  const copied = new Set([...notes, ...photos].map(({ id }) => id));
  const arrows = Object.values(board.arrows).filter(({ from, to }) => copied.has(from) && copied.has(to));
  return { ...emptyBoard, notes: byId(notes), photos: byId(photos), arrows: byId(arrows) };
}

/**
 * The same things once more, with ids of their own and their common middle at `center`. The
 * photos on a note do not count for the middle, as they do not count when a note is dropped
 * on a group: a single note has its own middle there.
 */
export function asNew(copy: Board, center: Point, now: number): Board {
  const ids = new Map<string, string>();
  const renamed = <T extends Note | Photo | Arrow>(item: T): T => {
    const id = crypto.randomUUID();
    ids.set(item.id, id);
    return { ...item, id };
  };
  const notes = Object.values(copy.notes).map((note) => ({ ...renamed(note), createdAt: now, updatedAt: now }));
  const photos = Object.values(copy.photos).map((photo) => ({
    ...renamed(photo),
    noteId: ids.get(photo.noteId ?? "") ?? null,
    createdAt: now,
  }));
  const arrows = Object.values(copy.arrows).flatMap((arrow) => {
    const [from, to] = [ids.get(arrow.from), ids.get(arrow.to)];
    return from && to ? [{ ...renamed(arrow), from, to }] : [];
  });
  const board = { ...emptyBoard, notes: byId(notes), photos: byId(photos), arrows: byId(arrows) };
  const middle = centerOf(cardsOf(board).map(({ id }) => rectOf(board, id)!).reduce(union));
  return shifted(board, { x: Math.round(center.x - middle.x), y: Math.round(center.y - middle.y) });
}

/**
 * Moves new things, all by the same way, when somebody could think that nothing was added or
 * that something is gone. A new note lies above the other notes and the photos on them, but
 * below the photos that lie on their own. A new photo lies above the other photos.
 * - Where a note would cover another note almost completely, or a photo another photo, as after
 *   a second paste at the same place, they go a little to the right and down.
 * - Where a note would be behind photos, they go to the closest place next to these.
 */
export function offOthers(board: Board, arrivals: Board): Board {
  const covered = findCovered(board, arrivals);
  const behind = findBehind(board, arrivals);
  let step = 0;
  while (covered({ x: step, y: step }).length > 0) step += GAP;
  let way = { x: step, y: step };
  if (behind(way).length > 0) {
    const areas: Area[] = [];
    for (let found: Area[] = []; ; areas.push(...found)) {
      way = closestOutside({ x: 0, y: 0 }, areas)!;
      // Every area that is found has this way in it, so none is found twice.
      found = [...covered(way), ...behind(way)];
      if (found.length === 0) break;
      if (areas.length + found.length > MOST_AREAS) {
        way = outOfAll(board, arrivals);
        break;
      }
    }
  }
  return way.x === 0 && way.y === 0 ? arrivals : shifted(arrivals, way);
}

/** With more of them the search would take too long. That takes hundreds of notes and photos. */
const MOST_AREAS = 400;

/** The shortest way to where the box around all new things touches nothing. */
function outOfAll(board: Board, arrivals: Board): Point {
  const box = cardsOf(arrivals).reduce<Rect>(union, cardsOf(arrivals)[0]!);
  return shiftToRoom(box, takenRects(board));
}

/** For a way of the new things: the ways around it that are no good. */
type Search = (way: Point) => Area[];

/**
 * Finds the ways on which something is covered by something new of its kind, so that less than
 * one step of it shows in both directions.
 */
function findCovered(board: Board, arrivals: Board): Search {
  const isSeen = ({ id }: Note | Photo) => !hiddenIn(board, id);
  const boxes = (from: Board, photos: Photo[]) => photos.map(({ id }) => rectOf(from, id)!);
  const seenPhotos = boxes(board, Object.values(board.photos).filter(isSeen));
  const photos = boxes(arrivals, Object.values(arrivals.photos));
  const notes = Object.values(arrivals.notes).map(noteRect);
  // Only notes with nearly the same corner matter, and there can be thousands of others.
  const size = 2 * GAP;
  const cellOf = (value: number) => Math.floor(value / size);
  const cells = new Map<string, Rect[]>();
  for (const note of Object.values(board.notes).filter(isSeen)) {
    const key = `${cellOf(note.x)} ${cellOf(note.y)}`;
    cells.set(key, [...(cells.get(key) ?? []), noteRect(note)]);
  }
  const around = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((y) => ({ x, y })));
  const notesNear = (x: number, y: number) =>
    around.flatMap((cell) => cells.get(`${cellOf(x) + cell.x} ${cellOf(y) + cell.y}`) ?? []);

  return (way) => [
    ...notes.flatMap((note) =>
      notesNear(note.x + way.x, note.y + way.y).flatMap((other) => waysOver(note, other, way)),
    ),
    ...photos.flatMap((photo) => seenPhotos.flatMap((other) => waysOver(photo, other, way))),
  ];
}

/** The ways on which one box nearly covers the other, if the given way is among them. */
function waysOver(box: Rect, other: Rect, way: Point): Area[] {
  // The end of the way to the right or down counts from where the far edges meet.
  const area = {
    left: Math.floor(other.x - box.x + other.width - box.width - GAP),
    top: Math.floor(other.y - box.y + other.height - box.height - GAP),
    right: Math.ceil(other.x - box.x + GAP),
    bottom: Math.ceil(other.y - box.y + GAP),
  };
  return isInside(area, way) ? [area] : [];
}

/** When less than this part of a new note can be seen, it is as good as hidden. */
const SEEN_FROM = 1 / 4;

/** Finds the ways on which a new note is hidden, and says how far it would lie on each photo there. */
function findBehind(board: Board, arrivals: Board): Search {
  const photos = Object.values(board.photos)
    .filter(({ id, noteId }) => !noteId && !hiddenIn(board, id))
    .map(({ id }) => rectOf(board, id)!);
  const notes = Object.values(arrivals.notes).map(noteRect);
  return (way) =>
    notes.flatMap((note) => {
      const box = { ...note, x: note.x + way.x, y: note.y + way.y };
      const over = photos.filter((photo) => overlaps(photo, box));
      if (over.length === 0 || uncovered(box, over) >= SEEN_FROM * NOTE_WIDTH * NOTE_HEIGHT) return [];
      return over.map((photo) => {
        const { x, y, width, height } = padded(photo, GAP / 2);
        return {
          left: Math.floor(x - note.x - note.width),
          top: Math.floor(y - note.y - note.height),
          right: Math.ceil(x + width - note.x),
          bottom: Math.ceil(y + height - note.y),
        };
      });
    });
}

/** How much of a box is not covered by any of the others. */
function uncovered(box: Rect, others: Rect[]): number {
  const [first, ...rest] = others;
  if (!first) return box.width * box.height;
  if (overlapOf(box, first) === 0) return uncovered(box, rest);
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const top = Math.max(box.y, first.y);
  const low = Math.min(bottom, first.y + first.height);
  // What is above the other box, below it, and on its left and right.
  const parts = [
    { ...box, height: top - box.y },
    { ...box, y: low, height: bottom - low },
    { x: box.x, y: top, width: first.x - box.x, height: low - top },
    { x: first.x + first.width, y: top, width: right - first.x - first.width, height: low - top },
  ].filter(({ width, height }) => width > 0 && height > 0);
  return parts.reduce((sum, part) => sum + uncovered(part, rest), 0);
}

function isInside({ left, top, right, bottom }: Area, { x, y }: Point): boolean {
  return left < x && x < right && top < y && y < bottom;
}

/** Moves everything by the same way. */
function shifted(board: Board, way: Point): Board {
  return shiftCards(board, new Map(cardsOf(board).map(({ id }) => [id, way])));
}

function byId<T extends { id: string }>(items: T[]): Record<string, T> {
  return Object.fromEntries(items.map((item) => [item.id, item]));
}
