import { expect, test } from "vitest";
import { createNote, putNote } from "../board/board";
import { createPhoto, putPhoto, stick } from "../board/photos";
import { emptyBoard } from "../board/types";
import { asText, fromText, readCopy } from "./clipboard";
import sample from "./sample-board.json";

type Loose = Record<string, any>;
const changed = (change: (file: Loose) => void) => {
  const file = structuredClone(sample) as Loose;
  change(file);
  return readCopy(JSON.stringify(file));
};

test("the notes, photos and arrows of the sample file are read, without its groups", () => {
  const copy = readCopy(JSON.stringify(sample))!;
  expect(Object.keys(copy.notes)).toEqual(sample.notes.map(({ id }) => id));
  expect(Object.keys(copy.photos)).toEqual(sample.photos.map(({ id }) => id));
  expect(Object.keys(copy.arrows)).toEqual(sample.arrows.map(({ id }) => id));
  expect(copy).toMatchObject({ groups: {}, deleted: {}, deletedPhotos: {} });
  expect([...Object.values(copy.notes), ...Object.values(copy.photos)].every((item) => item.groupId === null)).toBe(true);
});

test("anything else than a whole board is refused", () => {
  for (const text of ["", "null", "[]", "{}", "{ broken", '"text"', '{"version":3}']) expect(readCopy(text)).toBeNull();
  const changes: Record<string, (file: Loose) => void> = {
    "a newer version": (file) => (file.version = 4),
    "no list": (file) => (file.notes = {}),
    "nothing in it": (file) => (file.notes = file.photos = file.arrows = []),
    "null for a note": (file) => (file.notes[0] = null),
    "a title that is no text": (file) => (file.notes[0].title = 7),
    "a missing text": (file) => delete file.notes[0].body,
    "half a character": (file) => (file.notes[0].body = "\ud83d"),
    "a tag that is no text": (file) => (file.notes[0].tags = ["a", null]),
    "no place": (file) => (file.notes[0].x = null),
    "a place far away": (file) => (file.notes[0].y = 1e300),
    "two equal ids": (file) => (file.photos[0].id = file.notes[0].id),
    "a picture without a size": (file) => (file.photos[0].pixelWidth = 0),
    "a picture with half a pixel": (file) => (file.photos[0].pixelHeight = 1.5),
    "a picture that is far too large": (file) => (file.photos[0].pixelHeight = 2 ** 32),
    "a file name that is no text": (file) => (file.photos[0].file = ["a.jpg"]),
    "a direction that is no answer": (file) => (file.arrows[0].directed = "yes"),
  };
  for (const [what, change] of Object.entries(changes)) expect(changed(change), what).toBeNull();
});

test("wrong sides, links to nothing, second arrows and unknown fields do no harm", () => {
  const copy = changed((file) => {
    const [first] = file.arrows;
    file.arrows = [
      { ...first, fromSide: "middle", toSide: "top" },
      { ...first, id: "again", from: first.to, to: first.from },
      { ...first, id: "loop", to: first.from },
      { ...first, id: "nowhere", to: "nothing" },
    ];
    file.photos[0].noteId = "nothing";
    file.photos[0].width = 90000;
    file.notes[0].surprise = "x";
  })!;
  expect(Object.values(copy.arrows)).toMatchObject([{ fromSide: null, toSide: "top" }]);
  const photo = Object.values(copy.photos)[0]!;
  expect(photo.noteId).toBeNull();
  expect(photo.width).toBeLessThanOrEqual(1200);
  expect(Object.values(copy.notes)[0]).not.toHaveProperty("surprise");
});

const noteOf = (text: string) => {
  const copy = fromText(text);
  return copy && Object.values(copy.notes).map(({ title, body }) => [title, body])[0];
};

test("the first line of a text is the title when it is short enough", () => {
  const [short, long] = ["a".repeat(80), "a".repeat(81)];
  expect(noteOf("Milk")).toEqual(["Milk", ""]);
  expect(noteOf(`${short}\nrest\n\nmore`)).toEqual([short, "rest\n\nmore"]);
  expect(noteOf(`${long}\nrest`)).toEqual(["", `${long}\nrest`]);
  expect(noteOf(`${"🎉".repeat(80)}\nrest`)).toEqual(["🎉".repeat(80), "rest"]);
  expect(noteOf("🎉".repeat(81))).toEqual(["", "🎉".repeat(81)]);
});

test("the line breaks of Windows are handled, and a text without anything in it gives no note", () => {
  expect(noteOf("\r\n \r\nTitle \r\n  - one\r\n\r\n**two**\r\n")).toEqual(["Title", "  - one\n\n**two**"]);
  expect(noteOf("one\rtwo\vthree")).toEqual(["one", "two\nthree"]);
  expect(noteOf("cut \ud83d")).toEqual(["cut \ufffd", ""]);
  expect(noteOf("Title\n\n \n  First paragraph\n\nSecond")).toEqual(["Title", "  First paragraph\n\nSecond"]);
  for (const text of ["", " ", "\r\n\r\n", "\t\n"]) expect(noteOf(text)).toBeNull();
});

test("a text of a megabyte is read at once, whatever is in it", () => {
  for (const part of ["word ", "a", "\n", " ", " \n", "\r\n", "**a** ", "🎉"]) {
    const text = part.repeat(1_000_000 / part.length);
    const start = performance.now();
    fromText(text);
    fromText(`${text}x`);
    expect(performance.now() - start, JSON.stringify(part)).toBeLessThan(500);
  }
});

test("notes give their texts by their places, and photos their titles", () => {
  const note = (id: string, x: number, y: number, title: string, body = "") => ({
    ...createNote(id, { x, y }, 1),
    ...{ title, body, tags: ["secret"] },
  });
  const photo = (id: string, x: number, y: number, title: string) => ({
    ...createPhoto(id, { x, y }, { file: "a.jpg", pixelWidth: 4, pixelHeight: 3 }, 1),
    title,
  });
  let board = [
    note("low", 0, 900, "Low", "**bold**\n- [ ] item\n"),
    note("right", 500, 0, "Right"),
    note("left", 0, 0, "", "only text"),
    note("empty", 0, 300, " "),
  ].reduce(putNote, emptyBoard);
  board = putPhoto(putPhoto(board, photo("free", 100, 600, "Sea")), photo("none", 0, 700, ""));
  board = stick(putPhoto(board, photo("on", 20, -50, "On left")), "on", "left");
  expect(asText(board)).toBe("only text\n\nOn left\n\nRight\n\nSea\n\nLow\n**bold**\n- [ ] item\n");
  expect(asText(putPhoto(emptyBoard, photo("none", 0, 0, "")))).toBe("");
});
