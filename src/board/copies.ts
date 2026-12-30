import { cardsOf, itemOf, shiftCards } from "./cards";
import { centerOf, union } from "./geometry";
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

/** The same things once more, with ids of their own and their common middle at `center`. */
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
  const middle = centerOf(cardsOf(board).reduce<Rect>(union, cardsOf(board)[0]!));
  return shifted(board, { x: Math.round(center.x - middle.x), y: Math.round(center.y - middle.y) });
}

/** Moves everything by the same way. */
function shifted(board: Board, way: Point): Board {
  return shiftCards(board, new Map(cardsOf(board).map(({ id }) => [id, way])));
}

function byId<T extends { id: string }>(items: T[]): Record<string, T> {
  return Object.fromEntries(items.map((item) => [item.id, item]));
}
