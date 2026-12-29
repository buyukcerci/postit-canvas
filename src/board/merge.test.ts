import { describe, expect, test } from "vitest";
import { connect, createNote, deleteNotes, putNote } from "./board";
import { noteRect, overlaps } from "./geometry";
import { changeGroup, createGroup, groupFrames } from "./groups";
import { addBoard, type Merge } from "./merge";
import { emptyBoard, type Board, type Note } from "./types";

const NOW = 1_000_000;
let ids = 0;
const add = (board: Board, file: Board): Merge => addBoard(board, file, () => `new-${ids++}`, NOW);

type Place = [id: string, x: number, y: number, group?: string];

function boardOf(places: Place[], arrows: [from: string, to: string][] = []): Board {
  let board = emptyBoard;
  for (const [id, x, y] of places) {
    board = putNote(board, { ...createNote(id, { x, y }, 1), title: id, tags: ["a", "b"] });
  }
  for (const group of new Set(places.map((place) => place[3]))) {
    if (group) board = createGroup(board, group, group, places.filter((p) => p[3] === group).map((p) => p[0]));
  }
  for (const [from, to] of arrows) board = connect(board, `${from}-${to}`, from, to, "top", "left");
  return board;
}

const edit = (board: Board, id: string, change: Partial<Note>): Board =>
  putNote(board, { ...board.notes[id]!, ...change });

/** The added notes lie on no other note and in no foreign group, and what was there is untouched. */
function expectTidy(before: Board, { board, added }: Merge, frames = groupFrames(board)): void {
  for (const id of added) {
    const note = board.notes[id]!;
    for (const other of Object.values(board.notes)) {
      if (other.id !== id) expect(overlaps(noteRect(note), noteRect(other)), `${id} on ${other.id}`).toBe(false);
    }
    for (const [group, frame] of frames) {
      if (group !== note.groupId) expect(overlaps(noteRect(note), frame), `${id} in ${group}`).toBe(false);
    }
  }
  for (const note of Object.values(before.notes)) expect(board.notes[note.id]).toBe(note);
  for (const arrow of Object.values(before.arrows)) expect(board.arrows[arrow.id]).toBe(arrow);
  const pairs = Object.values(board.arrows).map(({ from, to }) => [from, to].sort().join());
  expect(new Set(pairs).size).toBe(pairs.length);
  const all = [board.notes, board.groups, board.arrows, board.deleted].flatMap(Object.keys);
  expect(new Set(all).size).toBe(all.length);
}

test("a file on an empty canvas comes in as it is", () => {
  const file = boardOf([["a", 0, 0, "g"], ["b", 300, 0, "g"], ["c", 900, 0]], [["a", "b"], ["b", "c"]]);
  const merge = add(emptyBoard, file);
  expect(merge.board).toEqual(file);
  expect(merge).toMatchObject({ added: ["a", "b", "c"], present: 0 });
});

test("a note with the same title, text and tags is skipped, also when it was moved", () => {
  const file = boardOf([["a", 0, 0], ["b", 300, 0]], [["a", "b"]]);
  const here = edit(file, "a", { x: 5000, groupId: null, tags: ["b", "a"], updatedAt: 9 });
  const merge = add(here, file);
  expect(merge.board).toBe(here);
  expect(merge).toMatchObject({ added: [], present: 2, arrows: 0 });
});

test.each(["title", "body", "tags"] as const)(
  "a note with another %s comes in as a second one, with the arrows it has in the file",
  (field) => {
    const file = boardOf([["a", 0, 0], ["b", 300, 0], ["c", 600, 0]], [["a", "b"], ["c", "a"]]);
    const change = field === "tags" ? ["z"] : "changed here";
    const here = edit(file, "a", { [field]: change });
    const merge = add(here, file);
    expectTidy(here, merge);
    expect(merge).toMatchObject({ present: 2, arrows: 2 });
    const [second] = merge.added;
    expect(second).not.toBe("a");
    expect(merge.board.notes[second!]).toMatchObject({ title: "a", body: "", tags: ["a", "b"] });
    const arrows = Object.values(merge.board.arrows).filter(({ from, to }) => [from, to].includes(second!));
    expect(arrows).toMatchObject([
      { from: second, to: "b", fromSide: "top", toSide: "left" },
      { from: "c", to: second },
    ]);
    // The second time there is nothing to add.
    const again = add(merge.board, file);
    expect(again.board).toBe(merge.board);
    expect(again).toMatchObject({ added: [], present: 3, arrows: 0, deleted: 0 });
  },
);

test("equal notes in the file are as many here", () => {
  const blank = { title: "", tags: [] };
  let file = boardOf([["a", 0, 0], ["b", 300, 0], ["c", 600, 0]]);
  for (const id of ["a", "b", "c"]) file = edit(file, id, blank);
  const here = edit(boardOf([["a", 0, 0]]), "a", blank);
  const merge = add(here, file);
  expect(merge).toMatchObject({ added: ["b", "c"], present: 1 });
  expect(add(merge.board, file).board).toBe(merge.board);
});

describe("Recently deleted", () => {
  const file = boardOf([["a", 0, 0], ["b", 300, 0]], [["a", "b"]]);

  test("a note that is deleted here comes back with its arrow", () => {
    const here = deleteNotes(file, ["a"], NOW);
    const merge = add(here, file);
    expect(merge.board).toEqual(file);
    expect(merge).toMatchObject({ added: ["a"], present: 1 });
    expect(add(deleteNotes(file, ["a", "b"], NOW), file).board).toEqual(file);
  });

  test("a deleted note with other content stays in the list, and the one of the file comes in", () => {
    const here = deleteNotes(edit(file, "a", { body: "written later" }), ["a"], NOW);
    const merge = add(here, file);
    expectTidy(here, merge);
    expect(merge.board.deleted).toBe(here.deleted);
    expect(merge.added).toHaveLength(1);
    expect(add(merge.board, file).board).toBe(merge.board);
  });

  test("a note on the canvas stays there when it is deleted in the file", () => {
    const merge = add(file, deleteNotes(file, ["a"], NOW));
    expect(merge.board).toBe(file);
  });

  test("notes that are deleted in the file and unknown here come into the list once", () => {
    const old = boardOf([["b", 300, 0]]);
    const merge = add(old, deleteNotes(file, ["a"], NOW));
    expect(merge).toMatchObject({ added: [], present: 1, deleted: 1 });
    expect(merge.board.deleted["a"]).toMatchObject({ arrows: [{ from: "a", to: "b" }] });
    expect(add(merge.board, deleteNotes(file, ["a"], NOW)).board).toBe(merge.board);
    // Unless their time is over.
    expect(add(old, deleteNotes(file, ["a"], NOW - 31 * 24 * 60 * 60 * 1000)).board).toBe(old);
  });
});

test("an arrow that is here stays as it is, and one that is missing is added", () => {
  const file = boardOf([["a", 0, 0], ["b", 300, 0], ["c", 600, 0]], [["a", "b"], ["b", "c"]]);
  const here = connect({ ...file, arrows: {} }, "mine", "b", "a");
  const merge = add(here, file);
  expectTidy(here, merge);
  expect(merge).toMatchObject({ added: [], arrows: 1 });
  expect(Object.keys(merge.board.arrows).sort()).toEqual(["b-c", "mine"]);
});

describe("groups", () => {
  test("a group that is here takes in its notes, wherever it is now, and opens", () => {
    const file = boardOf([["a", 0, 0, "g"], ["b", 300, 0, "g"], ["c", 0, 300, "g"]]);
    let here = boardOf([["a", 7000, 7000, "g"]]);
    here = changeGroup(here, "g", { name: "Renamed", collapsed: true });
    const merge = add(here, file);
    expectTidy(here, merge);
    expect(merge.board.notes["b"]).toMatchObject({ x: 7300, y: 7000, groupId: "g" });
    expect(merge.board.notes["c"]).toMatchObject({ x: 7000, y: 7300, groupId: "g" });
    expect(merge.board.groups).toEqual({ g: { id: "g", name: "Renamed", collapsed: false } });
  });

  test("a group that is not here comes with its notes, but not without any", () => {
    const file = boardOf([["a", 0, 0, "g"], ["b", 300, 0, "g"], ["c", 0, 600, "h"]]);
    const here = boardOf([["a", 0, 0], ["c", 0, 600]]);
    const merge = add(here, file);
    expectTidy(here, merge);
    expect(Object.keys(merge.board.groups)).toEqual(["g"]);
    expect(merge.board.notes["b"]!.groupId).toBe("g");
    expect(merge.board.notes["a"]!.groupId).toBeNull();
  });

  test("a group that is closed in still takes in its note, on free ground", () => {
    const around: Place[] = [];
    for (let x = -3; x <= 3; x++) {
      for (let y = -3; y <= 3; y++) if (x || y) around.push([`${x},${y}`, x * 290, y * 270]);
    }
    const here = boardOf([["a", 0, 0, "g"], ...around]);
    const merge = add(here, boardOf([["a", 0, 0, "g"], ["b", 290, 0, "g"]]));
    expectTidy(here, merge);
    expect(merge.board.notes["b"]!.groupId).toBe("g");
  });
});

describe("places", () => {
  const offsets = (board: Board, ids: string[]) =>
    ids.map((id) => [board.notes[id]!.x - board.notes[ids[0]!]!.x, board.notes[id]!.y - board.notes[ids[0]!]!.y]);

  test("notes stay where they were when nothing is in the way", () => {
    const file = boardOf([["a", 0, 0], ["b", 245, 0], ["c", 900, 40]]);
    const { board } = add(boardOf([["a", 0, 0]]), file);
    expect(board).toEqual(file);
  });

  test("they move together when something is in the way", () => {
    const file = boardOf([["a", 0, 0, "g"], ["b", 300, 0, "g"], ["c", 900, 0], ["d", 900, 500]]);
    const here = boardOf([["x", 850, 450], ["y", 20, 100]]);
    const merge = add(here, file);
    expectTidy(here, merge);
    expect(offsets(merge.board, merge.added)).toEqual(offsets(file, ["a", "b", "c", "d"]));
  });

  test("also together with notes that join a group that is here", () => {
    const file = boardOf([["a", 0, 0, "g"], ["b", 300, 0, "g"], ["c", 900, 0]]);
    const here = boardOf([["a", 0, 0, "g"], ["x", 950, 50]]);
    const merge = add(here, file);
    expectTidy(here, merge);
    expect(offsets(merge.board, ["b", "c"])).toEqual(offsets(file, ["b", "c"]));
  });

  test("a wide layout that fits nowhere in between goes beside everything", () => {
    const grid = (name: string, dx: number): Place[] =>
      Array.from({ length: 900 }, (_, i) => [`${name}${i}`, dx + (i % 30) * 264, Math.floor(i / 30) * 224]);
    const file = boardOf(grid("a", 10));
    const here = boardOf(grid("b", 0));
    const started = performance.now();
    const merge = add(here, file);
    expect(performance.now() - started).toBeLessThan(3000);
    expectTidy(emptyBoard, merge);
    expect(offsets(merge.board, merge.added)).toEqual(offsets(file, merge.added));
  });

  test("notes on top of each other in the file are pulled apart", () => {
    const file = boardOf([["a", 0, 0], ["b", 20, 20], ["c", 40, 40], ["d", 60, 60, "g"], ["e", 80, 80, "g"]]);
    const merge = add(emptyBoard, file);
    expect(merge.added).toHaveLength(5);
    expectTidy(emptyBoard, merge);
    expect(add(merge.board, file).board).toBe(merge.board);
  });
});

/** Repeatable "random" numbers. */
function numbers(seed: number): (below: number) => number {
  return (below) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * below);
  };
}

test("the rules hold for any two boards", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const random = numbers(seed);
    const make = () => {
      const places: Place[] = [];
      const arrows: [string, string][] = [];
      for (let n = 0; n < 14; n++) {
        if (random(3) === 0) continue;
        const group = [undefined, undefined, "g", "h"][random(4)];
        places.push([`n${n}`, random(6) * 180, random(6) * 150, group]);
      }
      for (let n = 0; n < 8; n++) arrows.push([`n${random(14)}`, `n${random(14)}`]);
      let board = boardOf(places, arrows);
      for (const { id } of Object.values(board.notes)) {
        // Some are changed, some are equal to others.
        const kind = random(6);
        if (kind === 0) board = edit(board, id, { body: String(random(3)) });
        if (kind === 1) board = edit(board, id, { title: "", tags: [] });
        if (kind === 2) board = deleteNotes(board, [id], NOW);
      }
      return board;
    };
    const here = make();
    const file = make();
    const merge = add(here, file);
    // A group on the board that takes in notes while it is closed in on all sides has to
    // reach around others. No note is put into the frame that it had before.
    const grows = merge.added.some((id) => here.groups[merge.board.notes[id]!.groupId ?? ""]);
    expectTidy(here, merge, grows ? groupFrames(here) : undefined);
    expect(merge.added.length + merge.present, `seed ${seed}`).toBe(Object.keys(file.notes).length);
    const again = add(merge.board, file);
    expect(again.board, `seed ${seed}`).toBe(merge.board);
    expect(again.added).toEqual([]);
  }
});
