import { describe, expect, test } from "vitest";
import {
  createNote,
  DAYS_IN_RECENTLY_DELETED,
  daysLeft,
  deleteNotes,
  dropExpired,
  editNote,
  moveNotes,
  putNote,
  restoreNote,
} from "./board";
import { findFreeSpot, NOTE_HEIGHT, NOTE_WIDTH, noteRect, overlaps } from "./geometry";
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
    expect(moveNotes(board, new Map([["a", { x: 0, y: 0 }]]))).toBe(board);
    expect(deleteNotes(board, ["missing"], 2)).toBe(board);
  });

  test("an operation leaves the old board and the other notes alone", () => {
    const next = editNote(board, "a", { title: "New" }, 5);
    expect(next.notes.a).toMatchObject({ title: "New", createdAt: 1, updatedAt: 5 });
    expect(board.notes.a!.title).toBe("");
    expect(next.notes.b).toBe(board.notes.b);
  });
});

describe("recently deleted", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const deleted = deleteNotes(board, ["a"], DAY);

  test("a deleted note moves to the list and comes back as it was", () => {
    expect(Object.keys(deleted.notes)).toEqual(["b"]);
    expect(deleted.deleted.a).toEqual({ note: board.notes.a, deletedAt: DAY });
    const restored = restoreNote(deleted, "a");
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
