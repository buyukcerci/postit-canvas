import { describe, expect, test } from "vitest";
import { connect, createNote, deleteItems, dropExpired, putNote, restoreItem } from "./board";
import { cardsById, moveItems, rectOf } from "./cards";
import { overlaps } from "./geometry";
import {
  addToGroup,
  createGroup,
  deleteGroups,
  dropIntoGroup,
  groupFrames,
  photosOf,
  removeFromGroup,
} from "./groups";
import {
  createPhoto,
  photoRect,
  photoSize,
  photoWidth,
  placeOf,
  putPhoto,
  stick,
  widthFor,
} from "./photos";
import { emptyBoard, type Board } from "./types";

const DAY = 24 * 60 * 60 * 1000;
const picture = { file: "a.jpg", pixelWidth: 400, pixelHeight: 300 };
const photo = (id: string, x: number, y: number) => createPhoto(id, { x, y }, picture, 1);
/** Note "n" at 0, 0 with photo "on" on it at 100, 80, note "m" and the free photo "free". */
const board = [photo("on", 100, 80), photo("free", 900, 0)].reduce(
  putPhoto,
  putNote(putNote(emptyBoard, createNote("n", { x: 0, y: 0 }, 1)), createNote("m", { x: 0, y: 500 }, 1)),
);
const stuck = stick(board, "on", "n");

describe("the size", () => {
  test("a photo starts as wide as a note, and shows all of the picture in its frame", () => {
    expect(photoSize(photo("a", 0, 0))).toEqual({ width: 240, height: 10 + 165 + 44 });
  });

  test.each([
    ["a usual one", 4000, 3000],
    ["a very wide one", 10000, 10],
    ["a very tall one", 10, 10000],
    ["a single pixel", 1, 1],
  ])("%s stays between the smallest and the largest size", (_, pixelWidth, pixelHeight) => {
    const shape = { pixelWidth, pixelHeight };
    for (const wanted of [-50, 0, 240, 1e9]) {
      const width = photoWidth(shape, wanted);
      const size = photoSize({ ...shape, width });
      expect(size.width).toBeGreaterThan(20);
      expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(1200);
    }
    expect(photoWidth(shape, 0)).toBeLessThanOrEqual(96);
  });

  test("the corner follows the mouse in both directions, and the shape stays", () => {
    expect(widthFor(picture, { x: 420, y: 0 })).toBe(420);
    expect(widthFor(picture, { x: 0, y: 354 })).toBe(420);
    expect(photoSize({ ...picture, width: 420 }).height).toBe(354);
  });
});

describe("on a note", () => {
  test("a photo stays where it was put, and goes along with the note", () => {
    expect(placeOf(stuck, stuck.photos.on!)).toEqual({ x: 100, y: 80 });
    const moved = moveItems(stuck, new Map([["n", { x: 50, y: 10 }]]));
    expect(placeOf(moved, moved.photos.on!)).toEqual({ x: 150, y: 90 });
    expect(moved.photos.on).toBe(stuck.photos.on);
  });

  test("moved together with its note it is moved only once", () => {
    const both = new Map([["n", { x: 50, y: 10 }], ["on", { x: 150, y: 90 }]]);
    expect(rectOf(moveItems(stuck, both), "on")).toMatchObject({ x: 150, y: 90 });
  });

  test("pulled off it is free at that place", () => {
    const free = stick(moveItems(stuck, new Map([["on", { x: 700, y: 700 }]])), "on", null);
    expect(free.photos.on).toMatchObject({ x: 700, y: 700, noteId: null });
  });

  test("note and photo take up the space of both", () => {
    expect(cardsById(stuck).get("n")).toMatchObject({ x: 0, y: 0, width: 340, height: 299 });
    expect(cardsById(stuck).has("on")).toBe(false);
  });
});

describe("in groups", () => {
  const isApart = (board: Board) => {
    const cards = [...cardsById(board).values()];
    return cards.every((a, i) => cards.every((b, j) => i === j || !overlaps(a, b)));
  };

  test("a photo on a note is in the group of the note", () => {
    const grouped = createGroup(stuck, "g", "G", ["on", "free"]);
    expect(grouped.notes.n!.groupId).toBe("g");
    expect(grouped.photos.on!.groupId).toBeNull();
    expect(grouped.photos.free!.groupId).toBe("g");
    expect(photosOf(grouped, "g").map(({ id }) => id).sort()).toEqual(["free", "on"]);
    const frame = groupFrames(grouped).get("g")!;
    for (const id of ["n", "on", "free"]) expect(overlaps(frame, rectOf(grouped, id)!)).toBe(true);
    expect(isApart(grouped)).toBe(true);
  });

  test("a group of photos alone lives until the last one is gone", () => {
    const one = createGroup(board, "g", "G", ["free"]);
    expect(Object.keys(one.groups)).toEqual(["g"]);
    expect(deleteItems(one, ["free"], 1).groups).toEqual({});
    expect(removeFromGroup(one, ["free"])).toMatchObject({ groups: {}, photos: { free: { groupId: null } } });
    expect(deleteGroups(one, ["g"]).photos.free!.groupId).toBeNull();
  });

  test("what is added finds a free place beside photos of any size", () => {
    let full = createGroup(stuck, "g", "G", ["n"]);
    for (let index = 0; index < 8; index++) {
      const id = `p${index}`;
      full = putPhoto(full, { ...photo(id, 2000 + index * 500, 0), width: 100 + index * 45 });
      full = addToGroup(full, "g", [id]);
      expect(full.photos[id]!.groupId).toBe("g");
      expect(isApart(full), id).toBe(true);
    }
  });

  test("dropped into a group a photo stays there, and taken out it leaves the frame", () => {
    const group = createGroup(board, "g", "G", ["n", "m"]);
    const inside = moveItems(group, new Map([["free", { x: 5, y: 220 }]]));
    const joined = dropIntoGroup(inside, "g", ["free"]);
    expect(joined.photos.free).toMatchObject({ x: 5, y: 220, groupId: "g" });
    const out = removeFromGroup(joined, ["free"]);
    expect(overlaps(groupFrames(out).get("g")!, photoRect(out, out.photos.free!))).toBe(false);
  });
});

describe("deleting", () => {
  const arrows = connect(connect(stuck, "1", "on", "free"), "2", "n", "m");

  test("a note takes its photos along and brings them back in their places", () => {
    const gone = deleteItems(arrows, ["n"], 5);
    expect(Object.keys(gone.photos)).toEqual(["free"]);
    expect(gone.deletedPhotos.on).toMatchObject({ withNote: true, deletedAt: 5, place: { x: 100, y: 80 } });
    expect(gone.arrows).toEqual({});
    expect(restoreItem(gone, "n")).toEqual(arrows);
  });

  test("a photo alone leaves the note, and goes back on it", () => {
    const gone = deleteItems(arrows, ["on"], 5);
    expect(gone.notes).toEqual(arrows.notes);
    expect(gone.deletedPhotos.on!.withNote).toBe(false);
    const moved = moveItems(gone, new Map([["n", { x: 1000, y: 0 }]]));
    const back = restoreItem(moved, "on");
    expect(back.photos.on!.noteId).toBe("n");
    expect(rectOf(back, "on")).toMatchObject({ x: 1100, y: 80 });
    expect(back.arrows).toEqual(arrows.arrows);
  });

  test("a photo that was deleted by itself does not come back with the note", () => {
    const gone = deleteItems(deleteItems(stuck, ["on"], 5), ["n"], 6);
    expect(Object.keys(restoreItem(gone, "n").photos)).toEqual(["free"]);
  });

  test("without its note a photo comes back free, where it was", () => {
    const back = restoreItem(deleteItems(stuck, ["n"], 5), "on");
    expect(back.photos.on).toMatchObject({ x: 100, y: 80, noteId: null });
    // The note comes back alone then.
    expect(restoreItem(back, "n").photos.on!.noteId).toBeNull();
  });

  test("an arrow between two deleted photos comes back with the second one", () => {
    const gone = deleteItems(arrows, ["on", "free"], 5);
    const back = restoreItem(restoreItem(gone, "free"), "on");
    expect(back.arrows).toEqual(arrows.arrows);
  });

  test("after 30 days a photo is gone", () => {
    const gone = deleteItems(stuck, ["n"], 0);
    expect(dropExpired(gone, 29 * DAY)).toBe(gone);
    expect(dropExpired(gone, 31 * DAY)).toMatchObject({ deleted: {}, deletedPhotos: {} });
  });
});
