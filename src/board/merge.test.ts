import { describe, expect, test } from "vitest";
import { closeGroup, openGroup } from "./aside";
import { connect, createNote, deleteItems, putNote } from "./board";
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

/** Loose notes and the frames of groups. */
function takenBy(board: Board) {
  const loose = Object.values(board.notes).filter((note) => !note.groupId);
  return new Map([...groupFrames(board), ...loose.map((note) => [note.id, noteRect(note)] as const)]);
}

/**
 * The added notes lie on no other note and in no foreign group, and what was there is
 * untouched. Only a group that takes in notes may move, as a whole and to free ground.
 */
function expectTidy(before: Board, { board, added }: Merge): void {
  const frames = groupFrames(board);
  const framesBefore = groupFrames(before);
  for (const id of added) {
    const note = board.notes[id]!;
    for (const other of Object.values(board.notes)) {
      // Not with expect, which is slow for every two of 1,000 notes.
      const covers = other.id !== id && overlaps(noteRect(note), noteRect(other));
      if (covers) throw new Error(`${id} lies on ${other.id}`);
    }
    for (const [group, frame] of frames) {
      // Two groups that reached into each other before may still do so.
      const own = framesBefore.get(note.groupId ?? "");
      const other = framesBefore.get(group);
      if (group === note.groupId || (own && other && overlaps(own, other))) continue;
      expect(overlaps(noteRect(note), frame), `${id} in ${group}`).toBe(false);
    }
  }
  const ways = new Map<string, { x: number; y: number }>();
  for (const note of Object.values(before.notes)) {
    const after = board.notes[note.id]!;
    const way = { x: after.x - note.x, y: after.y - note.y };
    expect(after).toEqual({ ...note, x: after.x, y: after.y });
    if (note.groupId && ways.has(note.groupId)) expect(way).toEqual(ways.get(note.groupId));
    else if (note.groupId) ways.set(note.groupId, way);
    else expect(way).toEqual({ x: 0, y: 0 });
  }
  for (const [group, way] of ways) {
    const hasMoved = way.x !== 0 || way.y !== 0;
    if (!added.some((id) => board.notes[id]!.groupId === group)) expect(hasMoved).toBe(false);
    for (const [other, rect] of takenBy(board)) {
      // What reached into the frame before may still do so when the group stays.
      const isOld = !hasMoved && overlaps(framesBefore.get(group)!, takenBy(before).get(other) ?? rect);
      const reaches = other !== group && overlaps(frames.get(group)!, rect);
      if (reaches && !isOld) throw new Error(`${group} reaches around ${other}`);
    }
  }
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
    const here = deleteItems(file, ["a"], NOW);
    const merge = add(here, file);
    expect(merge.board).toEqual(file);
    expect(merge).toMatchObject({ added: ["a"], present: 1 });
    expect(add(deleteItems(file, ["a", "b"], NOW), file).board).toEqual(file);
  });

  test("a deleted note with other content stays in the list, and the one of the file comes in", () => {
    const here = deleteItems(edit(file, "a", { body: "written later" }), ["a"], NOW);
    const merge = add(here, file);
    expectTidy(here, merge);
    expect(merge.board.deleted).toBe(here.deleted);
    expect(merge.added).toHaveLength(1);
    expect(add(merge.board, file).board).toBe(merge.board);
  });

  test("a note on the canvas stays there when it is deleted in the file", () => {
    const merge = add(file, deleteItems(file, ["a"], NOW));
    expect(merge.board).toBe(file);
  });

  test("notes that are deleted in the file and unknown here come into the list once", () => {
    const old = boardOf([["b", 300, 0]]);
    const merge = add(old, deleteItems(file, ["a"], NOW));
    expect(merge).toMatchObject({ added: [], present: 1, deleted: 1 });
    expect(merge.board.deleted["a"]).toMatchObject({ arrows: [{ from: "a", to: "b" }] });
    expect(add(merge.board, deleteItems(file, ["a"], NOW)).board).toBe(merge.board);
    // Unless their time is over.
    expect(add(old, deleteItems(file, ["a"], NOW - 31 * 24 * 60 * 60 * 1000)).board).toBe(old);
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

  /** With all groups in it collapsed. */
  const closed = (board: Board) =>
    Object.keys(board.groups).reduce((next, id) => changeGroup(next, id, { collapsed: true }), board);
  const placesOf = (board: Board, ids = Object.keys(board.notes)) =>
    Object.fromEntries(ids.map((id) => [id, [board.notes[id]!.x, board.notes[id]!.y]]));

  test("what is in the way of a collapsed group makes room when it opens for its added notes", () => {
    const here = closed(boardOf([["a", 0, 0, "g"], ["b", 0, 300, "g"], ["x", 40, 80], ["y", 300, 40], ["far", 900, 0]]));
    const file = boardOf([["a", 0, 0, "g"], ["c", 264, 0, "g"], ["d", 0, 600], ["e", 290, 310]]);
    const { board, added } = add(here, file);
    expect(added).toEqual(["c", "d", "e"]);
    // The group stays, and the new note is in it as in the file, where another one lay.
    expect(placesOf(board, ["a", "b", "c", "far"])).toEqual({ a: [0, 0], b: [0, 300], c: [264, 0], far: [900, 0] });
    const frame = groupFrames(board).get("g")!;
    const loose = Object.values(board.notes).filter((note) => !note.groupId);
    for (const note of loose) {
      expect(overlaps(noteRect(note), frame), note.id).toBe(false);
      for (const other of loose) {
        expect(other !== note && overlaps(noteRect(note), noteRect(other)), `${note.id} on ${other.id}`).toBe(false);
      }
    }
    // It is the same as opening it by hand with the note in it, and closing brings the others back.
    const byHand = openGroup({ ...board, notes: { ...board.notes, ...here.notes }, groups: here.groups }, "g");
    expect(placesOf(board)).toEqual(placesOf(byHand));
    expect(placesOf(closeGroup(board, "g"), Object.keys(here.notes))).toEqual(placesOf(here));
    // The other added notes have their places for themselves.
    expect(placesOf(closeGroup(board, "g"), ["d", "e"])).toEqual(placesOf(board, ["d", "e"]));
    expect(add(board, file).board).toBe(board);
  });

  test("several collapsed groups open in one import, and an open one that is closed in moves as before", () => {
    const around: Place[] = [];
    for (let x = -3; x <= 3; x++) {
      for (let y = -3; y <= 3; y++) if (x || y) around.push([`${x},${y}`, 5000 + x * 290, y * 270]);
    }
    let here = closed(boardOf([["a", 0, 0, "g"], ["b", 270, 90, "h"], ["o", 5000, 0, "open"], ["x", 80, 80], ["y", 560, 60], ...around]));
    here = changeGroup(here, "open", { collapsed: false });
    const file = boardOf([
      ["a", 0, 0, "g"], ["a1", 0, 224, "g"], ["b", 270, 90, "h"], ["b1", 534, 90, "h"], ["o", 5000, 0, "open"], ["o1", 5290, 0, "open"],
    ]);
    const { board } = add(here, file);
    expect(Object.values(board.groups).map(({ collapsed }) => collapsed)).toEqual([false, false, false]);
    const { a, a1, b, b1, o, o1 } = board.notes;
    expect([a1!.x - a!.x, a1!.y - a!.y]).toEqual([0, 224]);
    expect([b1!.x - b!.x, b1!.y - b!.y]).toEqual([264, 0]);
    expect([o1!.x - o!.x, o1!.y - o!.y]).toEqual([290, 0]);
    expect([o!.x, o!.y]).not.toEqual([5000, 0]);
    const boxes = [...takenBy(board)];
    for (const [id, box] of boxes) {
      for (const [other, otherBox] of boxes) expect(id !== other && overlaps(box, otherBox), `${id} on ${other}`).toBe(false);
    }
    const back = closeGroup(closeGroup(board, "h"), "g");
    const { o: _, ...rest } = placesOf(here);
    expect(placesOf(back, Object.keys(rest))).toEqual(rest);
  });

  test("hundreds of notes come into a collapsed group quickly as well", () => {
    const places: Place[] = Array.from({ length: 1000 }, (_, i) =>
      i < 300 ? [`n${i}`, (i % 20) * 264, Math.floor(i / 20) * 224, "g"] : [`n${i}`, ((i - 300) % 35) * 264, 90 + Math.floor((i - 300) / 35) * 224],
    );
    const here = closed(boardOf(places));
    const notes = Object.values(here.notes).map((note) => (note.groupId ? { ...note, body: "x" } : note));
    const file = { ...here, notes: Object.fromEntries(notes.map((note) => [note.id, note])) };
    const start = performance.now();
    const { board, added } = add(here, file);
    expect(performance.now() - start).toBeLessThan(5000);
    expect(added).toHaveLength(300);
    expect(placesOf(closeGroup(board, "g"), Object.keys(here.notes))).toEqual(placesOf(here));
  }, 20_000);

  test.each([100, 500, 1000])("%i changed notes come into one group in less than a second", (count) => {
    // A block of notes in the group at a corner of 1,000 notes, with others right beside and below it.
    const WIDTH = 25;
    const places: Place[] = Array.from({ length: 1000 }, (_, index) => {
      if (index < count) return [`n${index}`, (index % WIDTH) * 264, Math.floor(index / WIDTH) * 224, "g"];
      const [column, row] = [(index - count) % 40, Math.floor((index - count) / 40)];
      const isBeside = column >= WIDTH || row * WIDTH >= count;
      const y = row * 224 + (isBeside ? 0 : Math.ceil(count / WIDTH) * 224 + 60);
      return [`n${index}`, column * 264 + (isBeside ? WIDTH * 264 + 60 : 0), y];
    });
    const here = boardOf(places);
    const notes = Object.values(here.notes).map((note) => (note.groupId ? { ...note, body: "x" } : note));
    const file = { ...here, notes: Object.fromEntries(notes.map((note) => [note.id, note])) };
    // The best of up to eight, because the other test files need the computer in the first seconds.
    let best = Infinity;
    for (let time = 0; time < 8 && best >= 1000; time++) {
      const start = performance.now();
      add(here, file);
      best = Math.min(best, performance.now() - start);
    }
    expect(best).toBeLessThan(1000);
    const merge = add(here, file);
    expect(merge).toMatchObject({ present: 1000 - count });
    expect(merge.added).toHaveLength(count);
    expectTidy(here, merge);
    expect(add(merge.board, file).board).toBe(merge.board);
  }, 20_000);

  test("a group that is not here comes with its notes, but not without any", () => {
    const file = boardOf([["a", 0, 0, "g"], ["b", 300, 0, "g"], ["c", 0, 600, "h"]]);
    const here = boardOf([["a", 0, 0], ["c", 0, 600]]);
    const merge = add(here, file);
    expectTidy(here, merge);
    expect(Object.keys(merge.board.groups)).toEqual(["g"]);
    expect(merge.board.notes["b"]!.groupId).toBe("g");
    expect(merge.board.notes["a"]!.groupId).toBeNull();
  });

  test("a group that is closed in moves with its added notes to free ground", () => {
    const around: Place[] = [];
    for (let x = -3; x <= 3; x++) {
      for (let y = -3; y <= 3; y++) if (x || y) around.push([`${x},${y}`, x * 290, y * 270]);
    }
    const here = boardOf([["a", 0, 0, "g"], ...around]);
    const file = boardOf([["a", 0, 0, "g"], ["b", 290, 0, "g"], ["c", 290, 250, "g"]]);
    const merge = add(here, file);
    expectTidy(here, merge);
    const { a, b, c } = merge.board.notes;
    expect([a!.x, a!.y]).not.toEqual([0, 0]);
    // All of them together, as in the file.
    expect([b!.x - a!.x, b!.y - a!.y, c!.x - a!.x, c!.y - a!.y]).toEqual([290, 0, 290, 250]);
    expect(add(merge.board, file).board).toBe(merge.board);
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
        // Every other board is crowded, so that groups are closed in.
        const step = seed % 2 ? [180, 150] : [264, 244];
        places.push([`n${n}`, random(6) * step[0]!, random(6) * step[1]!, group]);
      }
      for (let n = 0; n < 8; n++) arrows.push([`n${random(14)}`, `n${random(14)}`]);
      let board = boardOf(places, arrows);
      for (const { id } of Object.values(board.notes)) {
        // Some are changed, some are equal to others.
        const kind = random(6);
        if (kind === 0) board = edit(board, id, { body: String(random(3)) });
        if (kind === 1) board = edit(board, id, { title: "", tags: [] });
        if (kind === 2) board = deleteItems(board, [id], NOW);
      }
      return board;
    };
    const here = make();
    const file = make();
    const merge = add(here, file);
    expectTidy(here, merge);
    expect(merge.added.length + merge.present, `seed ${seed}`).toBe(Object.keys(file.notes).length);
    const again = add(merge.board, file);
    expect(again.board, `seed ${seed}`).toBe(merge.board);
    expect(again.added).toEqual([]);
  }
});
