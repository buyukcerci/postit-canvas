import { expect, test } from "vitest";
import { connect, createNote, moveEnds, putNote, setDirected } from "./board";
import { rectOf } from "./cards";
import { asNew, copyOf } from "./copies";
import { createGroup } from "./groups";
import { createPhoto, putPhoto, stick } from "./photos";
import { emptyBoard, type Board } from "./types";

const note = (id: string, x: number, y: number) => ({ ...createNote(id, { x, y }, 1), title: id, tags: ["home"] });
const photo = (id: string, x: number, y: number) =>
  createPhoto(id, { x, y }, { file: `${id}.jpg`, pixelWidth: 400, pixelHeight: 300 }, 1);

/** Notes "a" with photo "on", "b" in a group, "c" and the photo "free", with arrows between them. */
function sample(): Board {
  let board = [note("a", 100, 100), note("b", 500, 100), note("c", 900, 100)].reduce(putNote, emptyBoard);
  board = stick(putPhoto(board, photo("on", 150, 160)), "on", "a");
  board = putPhoto(board, photo("free", 100, 600));
  board = connect(board, "a-b", "a", "b", "bottom", "left");
  board = connect(board, "b-c", "b", "c");
  board = setDirected(connect(board, "free-on", "free", "on"), "free-on", false);
  return createGroup(board, "g", "Group", ["b"]);
}

test("a copy has the photos on its notes and only the arrows between what is copied", () => {
  const copy = copyOf(sample(), ["a", "b"])!;
  expect(Object.keys(copy.notes)).toEqual(["a", "b"]);
  expect(Object.keys(copy.photos)).toEqual(["on"]);
  expect(Object.keys(copy.arrows)).toEqual(["a-b"]);
  expect(copy.groups).toEqual({});
  expect(copy.notes.b!.groupId).toBeNull();
  expect(Object.keys(copyOf(sample(), ["a", "free"])!.arrows)).toEqual(["free-on"]);
});

test("a photo that is copied without its note lies where it was seen", () => {
  const copy = copyOf(sample(), ["on"])!;
  expect(copy.notes).toEqual({});
  expect(copy.photos.on).toMatchObject({ x: 150, y: 160, noteId: null });
});

test("groups and arrows alone give no copy", () => {
  expect(copyOf(sample(), ["g", "a-b"])).toBeNull();
  expect(copyOf(sample(), [])).toBeNull();
});

test("new things look the same, keep their places to each other and have ids and times of their own", () => {
  const board = moveEnds(sample(), "a-b", { a: "top" });
  const fresh = asNew(copyOf(board, ["a", "b", "free"])!, { x: 5000, y: -3000 }, 77);
  const [a, b] = Object.values(fresh.notes);
  const [on, free] = Object.values(fresh.photos);
  expect(a).toMatchObject({ title: "a", tags: ["home"], createdAt: 77, updatedAt: 77 });
  expect([b!.x - a!.x, b!.y - a!.y]).toEqual([400, 0]);
  expect(on).toMatchObject({ x: 50, y: 60, noteId: a!.id, file: "on.jpg", createdAt: 77 });
  expect([free!.x - a!.x, free!.y - a!.y]).toEqual([0, 500]);
  const bottom = rectOf(fresh, free!.id)!;
  expect((a!.x + b!.x + 240) / 2).toBe(5000);
  // Whole numbers stay whole, so half a pixel can be missing.
  expect(Math.abs((a!.y + bottom.y + bottom.height) / 2 + 3000)).toBeLessThan(1);
  expect(Object.values(fresh.arrows)).toMatchObject([
    { from: a!.id, to: b!.id, directed: true, fromSide: "top", toSide: "left" },
    { from: free!.id, to: on!.id, directed: false },
  ]);
  const ids = [...Object.values(fresh.notes), ...Object.values(fresh.photos), ...Object.values(fresh.arrows)].map(({ id }) => id);
  expect(new Set([...ids, "a", "b", "on", "free", "a-b", "free-on"]).size).toBe(12);
});
