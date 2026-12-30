import { describe, expect, test } from "vitest";
import { connect, createNote, deleteItems, editNote, putNote } from "./board";
import { cardsOf, rectOf } from "./cards";
import { overlaps } from "./geometry";
import { createGroup } from "./groups";
import { addBoard } from "./merge";
import { changePhoto, createPhoto, putPhoto, stick } from "./photos";
import { emptyBoard, type Board } from "./types";

const NOW = 1_000_000;
let ids = 0;
const add = (board: Board, file: Board) => addBoard(board, file, () => `new-${ids++}`, NOW);
const picture = (file: string) => ({ file, pixelWidth: 400, pixelHeight: 300 });
const withPhoto = (board: Board, id: string, x: number, y: number, file = `${id}.jpg`) =>
  putPhoto(board, createPhoto(id, { x, y }, picture(file), 1));

const noted = editNote(putNote(emptyBoard, createNote("n", { x: 0, y: 0 }, 1)), "n", { title: "N" }, 1);
/** A note with a photo on it, a free photo, and an arrow between the photos. */
const file = connect(
  stick(withPhoto(withPhoto(noted, "on", 100, 80), "free", 500, 0), "on", "n"),
  "arrow",
  "on",
  "free",
);

test("everything comes with its photos, and a second time nothing does", () => {
  const { board, added, present } = add(emptyBoard, file);
  expect(board).toEqual(file);
  expect(added).toEqual(["n", "on", "free"]);
  expect(present).toBe(0);
  expect(add(board, file)).toMatchObject({ board, added: [], present: 3 });
});

test("the same picture with the same title counts as one, wherever it is", () => {
  const here = withPhoto(emptyBoard, "other", 5000, 5000, "free.jpg");
  const { board, added } = add(here, file);
  expect(added).toEqual(["n", "on"]);
  expect(board.photos.other).toBe(here.photos.other);
  // The arrow ends at the one that is here.
  expect(board.arrows.arrow).toMatchObject({ from: "on", to: "other" });
});

test("the same picture with another title is a second photo", () => {
  const here = changePhoto(withPhoto(emptyBoard, "free", 500, 0), "free", { title: "Beach" });
  const { board, added } = add(here, file);
  expect(added).toHaveLength(3);
  expect(Object.values(board.photos).filter((photo) => photo.file === "free.jpg")).toHaveLength(2);
});

test("a photo that is new on a note that is here sticks to it", () => {
  const { board, added } = add(noted, file);
  expect(added).toEqual(["on", "free"]);
  expect(board.photos.on).toMatchObject({ x: 100, y: 80, noteId: "n" });
});

test("a new note brings its photo even when the same picture is here", () => {
  const here = withPhoto(emptyBoard, "mine", 3000, 0, "on.jpg");
  const { board } = add(here, file);
  expect(board.photos.on).toMatchObject({ noteId: "n" });
  expect(Object.keys(board.photos)).toHaveLength(3);
});

test("what is added covers nothing, and photos stay in their places on the notes", () => {
  const here = withPhoto(withPhoto(noted, "x", 50, 50), "y", 480, 10);
  const changed = editNote(file, "n", { body: "another" }, 2);
  const { board, added } = add(here, changed);
  expect(added).toHaveLength(3);
  const cards = cardsOf(board);
  const isAdded = (id: string) => added.includes(id);
  for (const a of cards.filter(({ id }) => isAdded(id))) {
    for (const b of cards) expect(a === b || !overlaps(a, b), `${a.id} and ${b.id}`).toBe(true);
  }
  const note = Object.values(board.notes).find(({ body }) => body === "another")!;
  const photo = Object.values(board.photos).find(({ noteId }) => noteId === note.id)!;
  expect(photo).toMatchObject({ x: 100, y: 80 });
});

test("a photo comes into its group when that is here", () => {
  const here = createGroup(putNote(emptyBoard, createNote("a", { x: 0, y: 0 }, 1)), "g", "Trip", ["a"]);
  const other = createGroup(withPhoto(emptyBoard, "p", 0, 0), "g", "Trip", ["p"]);
  const { board } = add(here, other);
  expect(Object.keys(board.groups)).toHaveLength(1);
  expect(board.photos.p!.groupId).toBe("g");
  expect(overlaps(rectOf(board, "p")!, rectOf(board, "a")!)).toBe(false);
});

describe("Recently deleted", () => {
  test("a photo that is deleted here comes back", () => {
    const here = deleteItems(file, ["free"], NOW);
    const { board, added } = add(here, file);
    expect(added).toEqual(["free"]);
    expect(board).toMatchObject({ deletedPhotos: {}, arrows: file.arrows });
  });

  test("a note that comes back brings its photos only once", () => {
    const { board } = add(deleteItems(file, ["n"], NOW), file);
    expect(Object.keys(board.photos).sort()).toEqual(["free", "on"]);
    expect(board.photos.on).toMatchObject({ x: 100, y: 80, noteId: "n" });
    expect(board).toMatchObject({ deleted: {}, deletedPhotos: {} });
  });

  test("deleted photos of the file come into the list once, together with their note", () => {
    const gone = deleteItems(file, ["n", "free"], NOW);
    const result = add(emptyBoard, gone);
    expect(result).toMatchObject({ added: [], deleted: 1, deletedPhotos: 2 });
    expect(result.board.deletedPhotos.on!.photo.noteId).toBe("n");
    expect(add(result.board, gone)).toMatchObject({ deleted: 0, deletedPhotos: 0 });
  });
});
