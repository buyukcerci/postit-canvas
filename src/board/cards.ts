import { NOTE_HEIGHT, NOTE_WIDTH, noteRect, union } from "./geometry";
import { photoRect, photoSize, placeOf } from "./photos";
import type { Board, Note, Photo, Point, Rect } from "./types";

/**
 * What has a place of its own on the canvas: a note together with the photos that stick to
 * it, or a photo that sticks to nothing. The box is around all of it. Everything that
 * looks for places or puts things in groups works with cards.
 */
export interface Card extends Rect {
  /** The id of the note or photo. */
  id: string;
  groupId: string | null;
}

const known = new WeakMap<Board, ReadonlyMap<string, Card>>();

/** The cards by their ids, the notes first. A board never changes, so they are worked out once. */
export function cardsById(board: Board): ReadonlyMap<string, Card> {
  const before = known.get(board);
  if (before) return before;
  const cards = findCards(board);
  known.set(board, cards);
  return cards;
}

export function cardsOf(board: Board): Card[] {
  return [...cardsById(board).values()];
}

/**
 * The same during a drag, with positions that count instead of those on the board. A photo
 * that is pulled off its note by itself belongs to no card.
 */
export function findCards(board: Board, moved?: ReadonlyMap<string, Point>): Map<string, Card> {
  const cards = new Map<string, Card>();
  for (const note of Object.values(board.notes)) {
    const { x, y } = moved?.get(note.id) ?? note;
    const { id, groupId } = note;
    cards.set(id, { id, groupId, x, y, width: NOTE_WIDTH, height: NOTE_HEIGHT });
  }
  for (const photo of Object.values(board.photos)) {
    const { id, noteId, groupId } = photo;
    if (!noteId) {
      const { x, y } = moved?.get(id) ?? photo;
      cards.set(id, { id, groupId, x, y, ...photoSize(photo) });
      continue;
    }
    const card = cards.get(noteId);
    if (!card || (moved?.has(id) && !moved.has(noteId))) continue;
    const { x, y } = moved?.get(noteId) ?? board.notes[noteId]!;
    Object.assign(card, union(card, { x: x + photo.x, y: y + photo.y, ...photoSize(photo) }));
  }
  return cards;
}

export function itemOf(board: Board, id: string): Note | Photo | undefined {
  return board.notes[id] ?? board.photos[id];
}

/** The box of a note or photo alone. */
export function rectOf(board: Board, id: string): Rect | undefined {
  const note = board.notes[id];
  if (note) return noteRect(note);
  const photo = board.photos[id];
  return photo && photoRect(board, photo);
}

/** The group of a note or photo. A photo that sticks to a note is where the note is. */
export function groupIdOf(board: Board, id: string): string | null {
  const noteId = board.photos[id]?.noteId;
  return (noteId ? board.notes[noteId] : itemOf(board, id))?.groupId ?? null;
}

/** The cards that notes and photos belong to. */
export function cardIds(board: Board, ids: Iterable<string>): string[] {
  const cards = [...ids].filter((id) => itemOf(board, id)).map((id) => board.photos[id]?.noteId ?? id);
  return [...new Set(cards)];
}

/** Moves cards by a way of their own. */
export function shiftCards(board: Board, ways: ReadonlyMap<string, Point>): Board {
  const notes = { ...board.notes };
  const photos = { ...board.photos };
  for (const [id, { x, y }] of ways) {
    const note = notes[id];
    if (note) notes[id] = { ...note, x: note.x + x, y: note.y + y };
    else photos[id] = { ...photos[id]!, x: photos[id]!.x + x, y: photos[id]!.y + y };
  }
  return { ...board, notes, photos };
}

/** Puts notes and photos at places on the canvas. */
export function moveItems(board: Board, positions: ReadonlyMap<string, Point>): Board {
  const notes = { ...board.notes };
  let next: Board = { ...board, notes };
  let moved = false;
  for (const [id, { x, y }] of positions) {
    const note = notes[id];
    if (!note || (note.x === x && note.y === y)) continue;
    notes[id] = { ...note, x, y };
    moved = true;
  }
  const photos = { ...board.photos };
  for (const [id, { x, y }] of positions) {
    const photo = photos[id];
    if (!photo) continue;
    const at = placeOf(next, photo);
    if (at.x === x && at.y === y) continue;
    photos[id] = { ...photo, x: photo.x + x - at.x, y: photo.y + y - at.y };
    moved = true;
  }
  next = { ...next, photos };
  return moved ? next : board;
}
