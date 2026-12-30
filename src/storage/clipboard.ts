import { sides } from "../board/geometry";
import type { Arrow, Board, Note, Photo, Side } from "../board/types";
import { fromImport, toFile } from "./boardFile";

/** Notes and photos on the clipboard, in the format of the notes file. Other programs ignore it. */
export const COPY_TYPE = "application/x-postit-canvas";

export function writeCopy(copy: Board): string {
  return JSON.stringify(toFile(copy));
}

/**
 * The notes and photos from the clipboard. Any program can have put them there, so they are
 * checked as strictly as src-tauri/src/board.rs checks a file: anything else than a whole
 * board gives null. What the app could not save must not get on the canvas.
 */
export function readCopy(text: string): Board | null {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(file) || file.version !== 3) return null;
  const notes = readAll(file.notes, readNote);
  const photos = readAll(file.photos, readPhoto);
  const arrows = readAll(file.arrows, readArrow);
  if (!notes || !photos || !arrows || notes.length + photos.length === 0) return null;
  const ids = [...notes, ...photos, ...arrows].map(({ id }) => id);
  if (new Set(ids).size < ids.length) return null;
  return fromImport({ version: 3, notes, photos, arrows, groups: [], deleted: [], deletedPhotos: [] });
}

type Fields = Record<string, unknown>;

function isRecord(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Null when it is no list, or when anything in it is not as it should be. */
function readAll<T>(list: unknown, read: (fields: Fields) => T | null): T[] | null {
  if (!Array.isArray(list)) return null;
  const items: T[] = [];
  for (const entry of list) {
    const item = isRecord(entry) ? read(entry) : null;
    if (!item) return null;
    items.push(item);
  }
  return items;
}

/** Half of a character, as in a text that was cut in the wrong place, cannot be saved. */
const isText = (value: unknown): value is string =>
  typeof value === "string" && !/\p{Surrogate}/u.test(value);

/** Far beyond this, places could no longer be told apart or added up. */
const FARTHEST = 1e9;
const isPlace = (value: unknown): value is number =>
  typeof value === "number" && Math.abs(value) <= FARTHEST;

const isPixels = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) > 0 && (value as number) < 2 ** 32;

// Only the known fields are taken over. The times and the group are those of the paste.

function readNote({ id, x, y, title, body, tags }: Fields): Note | null {
  if (!isText(id) || !isPlace(x) || !isPlace(y) || !isText(title) || !isText(body)) return null;
  if (!Array.isArray(tags) || !tags.every(isText)) return null;
  return { id, x, y, title, body, tags: [...tags], groupId: null, createdAt: 0, updatedAt: 0 };
}

function readPhoto(fields: Fields): Photo | null {
  const { id, x, y, width, file, pixelWidth, pixelHeight, title, noteId } = fields;
  if (!isText(id) || !isPlace(x) || !isPlace(y) || !isPlace(width) || !isText(file)) return null;
  if (!isPixels(pixelWidth) || !isPixels(pixelHeight) || !isText(title)) return null;
  if (noteId !== null && !isText(noteId)) return null;
  return { id, x, y, width, file, pixelWidth, pixelHeight, title, noteId, groupId: null, createdAt: 0 };
}

function readArrow({ id, from, to, directed, fromSide, toSide }: Fields): Arrow | null {
  if (!isText(id) || !isText(from) || !isText(to) || typeof directed !== "boolean") return null;
  return { id, from, to, directed, fromSide: readSide(fromSide), toSide: readSide(toSide) };
}

/** Anything else than a side means that the app chooses one, as in a file. */
function readSide(value: unknown): Side | null {
  return sides.find((side) => side === value) ?? null;
}
