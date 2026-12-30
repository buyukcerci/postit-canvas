import { describe, expect, test } from "vitest";
import {
  connect,
  createNote,
  deleteArrows,
  DAYS_IN_RECENTLY_DELETED,
  daysLeft,
  deleteItems,
  dropExpired,
  editNote,
  moveEnds,
  putNote,
  restoreItem,
  reverseArrow,
  setDirected,
} from "./board";
import { moveItems } from "./cards";
import { facingSide, findFreeSpot, nearestSide, NOTE_HEIGHT, NOTE_WIDTH, noteRect, overlaps } from "./geometry";
import { addTags, searchKey, tagKey } from "./text";
import { emptyBoard } from "./types";

const board = ["a", "b"].reduce(
  (result, id, index) => putNote(result, createNote(id, { x: index * 300, y: 0 }, 1)),
  emptyBoard,
);

describe("notes", () => {
  test("an operation that changes nothing returns the same board", () => {
    expect(editNote(board, "a", { title: "" }, 2)).toBe(board);
    expect(editNote(board, "missing", { title: "x" }, 2)).toBe(board);
    expect(moveItems(board, new Map([["a", { x: 0, y: 0 }]]))).toBe(board);
    expect(deleteItems(board, ["missing"], 2)).toBe(board);
  });

  test("an operation leaves the old board and the other notes alone", () => {
    const next = editNote(board, "a", { title: "New" }, 5);
    expect(next.notes.a).toMatchObject({ title: "New", createdAt: 1, updatedAt: 5 });
    expect(board.notes.a!.title).toBe("");
    expect(next.notes.b).toBe(board.notes.b);
  });
});

describe("arrows", () => {
  const connected = connect(board, "ab", "a", "b");

  test("connect two notes and leave the notes themselves alone", () => {
    expect(connected.arrows.ab).toEqual({
      id: "ab",
      from: "a",
      to: "b",
      directed: true,
      fromSide: null,
      toSide: null,
    });
    expect(connected.notes).toBe(board.notes);
  });

  test("a note is not connected with itself, a missing note, or twice", () => {
    expect(connect(board, "x", "a", "a")).toBe(board);
    expect(connect(board, "x", "a", "missing")).toBe(board);
    expect(connect(connected, "x", "b", "a")).toBe(connected);
  });

  test("can lose their direction, turn around and be deleted", () => {
    const line = setDirected(connected, "ab", false);
    expect(line.arrows.ab!.directed).toBe(false);
    expect(reverseArrow(line, "ab")).toBe(line);
    expect(reverseArrow(connected, "ab").arrows.ab).toMatchObject({ from: "b", to: "a" });
    expect(deleteArrows(connected, ["ab"]).arrows).toEqual({});
  });

  const attached = connect(board, "ab", "a", "b", "top", "right");

  test("take their dots along when they turn around, and keep them without a direction", () => {
    expect(reverseArrow(attached, "ab").arrows.ab).toEqual({
      id: "ab",
      from: "b",
      to: "a",
      directed: true,
      fromSide: "right",
      toSide: "top",
    });
    expect(setDirected(attached, "ab", false).arrows.ab).toMatchObject({ fromSide: "top", toSide: "right" });
  });

  test("keep their dots when a note is moved, or deleted and restored", () => {
    expect(moveItems(attached, new Map([["a", { x: 900, y: 0 }]])).arrows).toBe(attached.arrows);
    expect(restoreItem(deleteItems(attached, ["b"], 1), "b").arrows).toEqual(attached.arrows);
  });

  test("move to other dots, whichever note is named first", () => {
    const next = moveEnds(attached, "ab", { b: "left", a: "bottom" });
    expect(next.arrows.ab).toEqual({ ...attached.arrows.ab, fromSide: "bottom", toSide: "left" });
    expect(moveEnds(attached, "ab", { a: "top", b: "right" })).toBe(attached);
  });

  test("leave with a deleted note and come back with it, in any order", () => {
    for (const deletions of [[["a"], ["b"]], [["b"], ["a"]], [["a", "b"]]]) {
      for (const restores of [["a", "b"], ["b", "a"]]) {
        let next = deletions.reduce((result, ids) => deleteItems(result, ids, 1), connected);
        expect(next.arrows).toEqual({});
        next = restoreItem(next, restores[0]!);
        expect(next.arrows).toEqual({});
        next = restoreItem(next, restores[1]!);
        expect(next).toMatchObject({ arrows: connected.arrows, deleted: {} });
      }
    }
  });

  test("find the dot next to a place, and the sides that look at each other", () => {
    const note = noteRect({ x: 0, y: 0 });
    expect(nearestSide(note, { x: 230, y: 90 })).toBe("right");
    expect(nearestSide(note, { x: 100, y: 190 })).toBe("bottom");
    const other = noteRect({ x: 100, y: -700 });
    expect([facingSide(note, other), facingSide(other, note)]).toEqual(["top", "bottom"]);
  });
});

describe("recently deleted", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const deleted = deleteItems(board, ["a"], DAY);

  test("a deleted note moves to the list and comes back as it was", () => {
    expect(Object.keys(deleted.notes)).toEqual(["b"]);
    expect(deleted.deleted.a).toEqual({ note: board.notes.a, deletedAt: DAY, arrows: [] });
    const restored = restoreItem(deleted, "a");
    expect(restored.notes.a).toBe(board.notes.a);
    expect(restored.deleted).toEqual({});
  });

  test("a note disappears after 30 days, not earlier", () => {
    const end = DAY + DAYS_IN_RECENTLY_DELETED * DAY;
    expect(daysLeft(DAY, DAY)).toBe(30);
    expect(daysLeft(DAY, end - 1)).toBe(1);
    expect(dropExpired(deleted, end - 1)).toBe(deleted);
    expect(dropExpired(deleted, end).deleted).toEqual({});
  });
});

describe("tags", () => {
  test("are split at commas, trimmed and kept once", () => {
    expect(addTags(["Work"], " work, #home ,, a b ,home")).toEqual(["Work", "home", "a b"]);
  });

  test("compare without upper and lower case, also for the Turkish i", () => {
    expect(tagKey("WIP")).toBe(tagKey("wip"));
    expect(tagKey("İş")).toBe(tagKey("iş"));
    expect(tagKey("IŞIK")).toBe(tagKey("ışık"));
    expect(tagKey("on")).not.toBe(tagKey("ön"));
  });

  test("searching also ignores accents", () => {
    expect(searchKey("ÖZET İŞLER")).toBe("ozet isler");
  });
});

test("a free spot does not touch any other note", () => {
  const taken = [];
  for (let i = 0; i < 30; i++) {
    const spot = noteRect(findFreeSpot({ width: NOTE_WIDTH, height: NOTE_HEIGHT }, { x: 0, y: 0 }, taken));
    expect(taken.some((rect) => overlaps(rect, spot))).toBe(false);
    taken.push(spot);
  }
  expect(taken[0]).toMatchObject({ x: 0, y: 0 });
});
