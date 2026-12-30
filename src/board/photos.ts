import { NOTE_WIDTH } from "./geometry";
import type { Board, Photo, Point, Rect } from "./types";

/** The light frame of an instant photo. The title is written on its wide lower edge. */
export const PHOTO_BORDER = 10;
export const PHOTO_FOOT = 44;

/** A smaller photo could hardly be clicked, a larger one would not fit in the window. */
const MIN_WIDTH = 96;
const MAX_SIDE = 1200;

/** A picture that the app keeps, and its size as it is seen. */
export type Picture = Pick<Photo, "file" | "pixelWidth" | "pixelHeight">;
type Shape = Pick<Photo, "pixelWidth" | "pixelHeight">;

/** All of the picture is visible, so its shape and the width decide how high the photo is. */
function heightFor({ pixelWidth, pixelHeight }: Shape, width: number): number {
  const picture = ((width - 2 * PHOTO_BORDER) * pixelHeight) / pixelWidth;
  return PHOTO_BORDER + Math.max(1, Math.round(picture)) + PHOTO_FOOT;
}

/** The allowed width that is closest to the wanted one. */
export function photoWidth(shape: Shape, wanted: number): number {
  const highest = MAX_SIDE - PHOTO_BORDER - PHOTO_FOOT;
  const forHighest = Math.floor((highest * shape.pixelWidth) / shape.pixelHeight);
  const most = Math.min(MAX_SIDE, Math.max(1, forHighest) + 2 * PHOTO_BORDER);
  return Math.round(Math.max(Math.min(MIN_WIDTH, most), Math.min(most, wanted)));
}

/** The width at which the lower right corner of a photo is closest to where it is pulled. */
export function widthFor(shape: Shape, { x, y }: Point): number {
  const byHeight = ((y - PHOTO_BORDER - PHOTO_FOOT) * shape.pixelWidth) / shape.pixelHeight;
  return photoWidth(shape, Math.max(x, byHeight + 2 * PHOTO_BORDER));
}

export function photoSize(photo: Shape & { width: number }): { width: number; height: number } {
  return { width: photo.width, height: heightFor(photo, photo.width) };
}

export function photoRect(board: Board, photo: Photo): Rect {
  return { ...placeOf(board, photo), ...photoSize(photo) };
}

/** Where a photo is on the canvas. One that sticks to a note says how far it is from its corner. */
export function placeOf({ notes }: Board, { noteId, x, y }: Photo): Point {
  const note = noteId ? notes[noteId] : undefined;
  return note ? { x: note.x + x, y: note.y + y } : { x, y };
}

export function createPhoto(id: string, at: Point, picture: Picture, now: number): Photo {
  const { file, pixelWidth, pixelHeight } = picture;
  return {
    id,
    x: at.x,
    y: at.y,
    width: photoWidth(picture, NOTE_WIDTH),
    file,
    pixelWidth,
    pixelHeight,
    title: "",
    groupId: null,
    noteId: null,
    createdAt: now,
  };
}

export function putPhoto(board: Board, photo: Photo): Board {
  return { ...board, photos: { ...board.photos, [photo.id]: photo } };
}

export function changePhoto(board: Board, id: string, change: Partial<Photo>): Board {
  const photo = board.photos[id];
  if (!photo) return board;
  const changed = (Object.keys(change) as (keyof Photo)[]).some((key) => change[key] !== photo[key]);
  return changed ? putPhoto(board, { ...photo, ...change }) : board;
}

/** Lets a photo stick to a note, or to nothing. On the canvas it stays where it is. */
export function stick(board: Board, id: string, noteId: string | null): Board {
  const photo = board.photos[id];
  if (!photo || photo.noteId === noteId) return board;
  const { x, y } = placeOf(board, photo);
  const note = noteId ? board.notes[noteId]! : { x: 0, y: 0 };
  return putPhoto(board, { ...photo, x: x - note.x, y: y - note.y, noteId, groupId: null });
}

export function photoTitle(photo: { title: string }): string {
  return photo.title.trim() || "Untitled photo";
}
