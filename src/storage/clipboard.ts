import { createNote, putNote } from "../board/board";
import { sides } from "../board/geometry";
import { emptyBoard, type Arrow, type Board, type Note, type Photo, type Point, type Side } from "../board/types";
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

/**
 * The same notes for other programs: title and text, from top to bottom and then from left to
 * right. The titles of the photos on a note come after it.
 */
export function asText(copy: Board): string {
  const byPlace = (a: Point, b: Point) => a.y - b.y || a.x - b.x;
  const photos = Object.values(copy.photos).sort(byPlace);
  const items = [...Object.values(copy.notes), ...photos.filter(({ noteId }) => !noteId)].sort(byPlace);
  const texts = items.flatMap((item) => {
    if (!("body" in item)) return [item.title];
    const lines = [item.title, item.body].filter((text) => text.trim());
    return [lines.join("\n"), ...photos.filter(({ noteId }) => noteId === item.id).map(({ title }) => title)];
  });
  return texts.filter((text) => text.trim()).join("\n\n");
}

/** A longer first line is no title but the start of a text. */
const LONGEST_TITLE = 80;

const EMPTY_LINES = /^(?:[^\S\n]*\n)+/;

/** A note with the text of another program, or null when there is nothing in it. */
export function fromText(text: string): Board | null {
  const lines = text
    // The second one is how Word breaks a line within a paragraph.
    .replace(/\r\n?|\v/g, "\n")
    // Half of a character cannot be saved.
    .replace(/\p{Surrogate}/gu, "\ufffd")
    // Empty lines around the text.
    .replace(EMPTY_LINES, "")
    .trimEnd();
  if (!lines) return null;
  const end = lines.indexOf("\n");
  const first = (end < 0 ? lines : lines.slice(0, end)).trim();
  // Counted as they are seen: an emoji is one character, but two in the length.
  const isTitle = first.length <= 2 * LONGEST_TITLE && [...first].length <= LONGEST_TITLE;
  const body = !isTitle ? lines : end < 0 ? "" : lines.slice(end + 1).replace(EMPTY_LINES, "");
  return putNote(emptyBoard, { ...createNote("text", { x: 0, y: 0 }, 0), title: isTitle ? first : "", body });
}
