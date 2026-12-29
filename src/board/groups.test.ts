import { describe, expect, test } from "vitest";
import { createNote, deleteNotes, putNote } from "./board";
import { contains, centerOf, NOTE_HEIGHT, NOTE_WIDTH, noteRect, overlaps } from "./geometry";
import {
  addToGroup,
  changeGroup,
  COLLAPSED_SIZE,
  createGroup,
  deleteGroups,
  FRAME_HEADER,
  FRAME_PADDING,
  groupByTag,
  groupBox,
  groupFrames,
  removeFromGroup,
  takenRects,
} from "./groups";
import { emptyBoard, type Board } from "./types";

/** Notes a, b, c, d in a row with 300 between their left sides. */
const row = ["a", "b", "c", "d"].reduce(
  (board, id, index) => putNote(board, createNote(id, { x: index * 300, y: 0 }, 1)),
  emptyBoard,
);
const grouped = createGroup(row, "g", "Group", ["a", "b"]);
const groupIds = (board: Board) => Object.values(board.notes).map((note) => note.groupId);

test("a frame lies around the notes of the group, a collapsed group is a small card there", () => {
  const frame = groupFrames(grouped).get("g")!;
  expect(frame).toEqual({
    x: -FRAME_PADDING,
    y: -FRAME_HEADER,
    width: 300 + NOTE_WIDTH + 2 * FRAME_PADDING,
    height: NOTE_HEIGHT + FRAME_HEADER + FRAME_PADDING,
  });
  const collapsed = changeGroup(grouped, "g", { collapsed: true });
  expect(groupBox(collapsed.groups.g!, frame)).toEqual({ x: frame.x, y: frame.y, ...COLLAPSED_SIZE });
});

test("a note is in one group at most, and a group without notes is gone", () => {
  const second = createGroup(grouped, "h", "Second", ["b", "c"]);
  expect(groupIds(second)).toEqual(["g", "h", "h", null]);
  const all = createGroup(second, "i", "All", ["a", "b", "c", "d"]);
  expect(Object.keys(all.groups)).toEqual(["i"]);
  expect(createGroup(row, "g", "Nothing", [])).toBe(row);
});

test("deleting a group keeps its notes where they are", () => {
  const next = deleteGroups(grouped, ["g"]);
  expect(next.groups).toEqual({});
  expect(next.notes).toEqual(row.notes);
});

test("deleting all notes of a group ends the group", () => {
  expect(deleteNotes(grouped, ["a"], 1).groups).toBe(grouped.groups);
  expect(deleteNotes(grouped, ["a", "b"], 1).groups).toEqual({});
});

test("a note added from elsewhere moves next to the others", () => {
  const next = addToGroup(grouped, "g", ["d"]);
  expect(next.notes.d).toMatchObject({ groupId: "g", x: 0, y: NOTE_HEIGHT + 24 });
  const added = noteRect(next.notes.d!);
  expect(overlaps(added, noteRect(next.notes.a!))).toBe(false);
  // One that already lies in the frame stays where it is.
  const inside = putNote(grouped, { ...grouped.notes.c!, x: 150, y: 20 });
  expect(addToGroup(inside, "g", ["c"]).notes.c).toMatchObject({ groupId: "g", x: 150, y: 20 });
});

describe("notes added to a group cover nothing", () => {
  /** Loose notes at these places, named by letters from e on. */
  const withLoose = (board: Board, ...places: [x: number, y: number][]) =>
    places.reduce(
      (next, [x, y], index) => putNote(next, createNote("efghijkl"[index]!, { x, y }, 1)),
      board,
    );
  /** Checks that the added notes are clear of all other notes and groups, and that only they moved. */
  function expectClear(before: Board, after: Board, added: string[]) {
    for (const id of added) {
      expect(after.notes[id]!.groupId).toBe("g");
      const rect = noteRect(after.notes[id]!);
      for (const other of Object.values(after.notes)) {
        if (other.id !== id) expect(overlaps(rect, noteRect(other)), `${id} on ${other.id}`).toBe(false);
      }
      for (const [groupId, frame] of groupFrames(after)) {
        if (groupId !== "g") expect(overlaps(rect, frame), `${id} on ${groupId}`).toBe(false);
      }
    }
    for (const note of Object.values(before.notes)) {
      if (!added.includes(note.id)) expect(after.notes[note.id]).toEqual(note);
    }
  }

  test("no loose note just below it", () => {
    const board = withLoose(grouped, [0, 224]);
    const next = addToGroup(board, "g", ["c", "d"]);
    expectClear(board, next, ["c", "d"]);
    // There is room at the side, so the frame does not grow around the loose note either.
    expect(overlaps(groupFrames(next).get("g")!, noteRect(next.notes.e!))).toBe(false);
  });

  test.each([false, true])("no other group just below it (collapsed: %s)", (collapsed) => {
    const other = createGroup(withLoose(grouped, [0, 290], [300, 290]), "h", "Other", ["e", "f"]);
    const board = changeGroup(other, "h", { collapsed });
    const next = addToGroup(board, "g", ["c", "d"]);
    expectClear(board, next, ["c", "d"]);
    const frames = groupFrames(next);
    expect(overlaps(frames.get("g")!, frames.get("h")!)).toBe(false);
  });

  test.each([false, true])("nothing when it is closed in on all sides (collapsed: %s)", (collapsed) => {
    // Note c is on the right.
    const closedIn = withLoose(grouped, [0, 224], [300, 224], [-300, 0], [0, -260], [300, -260]);
    const board = changeGroup(closedIn, "g", { collapsed });
    expectClear(board, addToGroup(board, "g", ["d"]), ["d"]);
  });

  test("no note that is added too but stays where it lies in the frame", () => {
    // The middle of e is in the frame, and e reaches out below.
    const board = withLoose(grouped, [100, 90]);
    const next = addToGroup(board, "g", ["d", "e"]);
    expect(next.notes.e).toMatchObject({ groupId: "g", x: 100, y: 90 });
    expect(overlaps(noteRect(next.notes.d!), noteRect(next.notes.e!))).toBe(false);
  });

  test("nothing when Group all adds to a group", () => {
    const named = changeGroup(withLoose(grouped, [0, 224]), "g", { name: "x" });
    const board = putNote(named, { ...named.notes.d!, tags: ["x"] });
    expectClear(board, groupByTag(board, "x", "new").board, ["d"]);
  });
});

test("a removed note leaves the frame", () => {
  const three = createGroup(row, "g", "Group", ["a", "b", "c"]);
  const next = removeFromGroup(three, ["b"]);
  expect(next.notes.b!.groupId).toBeNull();
  const frame = groupFrames(next).get("g")!;
  expect(overlaps(frame, noteRect(next.notes.b!))).toBe(false);
  expect(contains(frame, centerOf(noteRect(next.notes.c!)))).toBe(true);
  // The last note at the edge does not have to move.
  expect(removeFromGroup(three, ["c"]).notes.c).toMatchObject({ x: 600, y: 0, groupId: null });
});

test("free places keep clear of hidden notes too", () => {
  const collapsed = changeGroup(grouped, "g", { collapsed: true });
  expect(takenRects(collapsed)).toEqual(takenRects(grouped));
  expect(takenRects(grouped)).toHaveLength(3);
});

describe("grouping by tag", () => {
  const tag = (board: Board, id: string, ...tags: string[]) =>
    putNote(board, { ...board.notes[id]!, tags });

  test("a note in another group stays there and is counted", () => {
    const board = tag(tag(tag(grouped, "a", "x"), "c", "X"), "d", "x");
    const result = groupByTag(board, "x", "new");
    expect(result).toMatchObject({ groupId: "new", added: 2, elsewhere: 1 });
    expect(groupIds(result.board)).toEqual(["g", "g", "new", "new"]);
    expect(result.board.groups.new!.name).toBe("x");
  });

  test("notes that already lie together do not move", () => {
    const board = tag(tag(row, "a", "x"), "b", "x");
    const next = groupByTag(board, "x", "new").board;
    expect(next.notes.b).toMatchObject({ x: 300, y: 0 });
  });

  test("scattered notes come together in a free place", () => {
    const board = tag(tag(row, "a", "x"), "d", "x");
    const next = groupByTag(board, "x", "new").board;
    const frame = groupFrames(next).get("new")!;
    for (const id of ["b", "c"]) expect(overlaps(frame, noteRect(next.notes[id]!))).toBe(false);
    expect(frame.width).toBeLessThan(600);
  });

  test("a second time only adds what is new, to the same group", () => {
    const first = groupByTag(tag(row, "a", "x"), "x", "new").board;
    expect(groupByTag(first, "x", "other")).toMatchObject({ board: first, groupId: "new", added: 0 });
    const second = groupByTag(tag(first, "c", "x"), "x", "other");
    expect(second).toMatchObject({ groupId: "new", added: 1 });
    expect(groupIds(second.board)).toEqual(["new", null, "new", null]);
  });
});
