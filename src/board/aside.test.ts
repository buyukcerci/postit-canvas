import { beforeEach, expect, test } from "vitest";
import {
  addSelectionToGroup,
  drop,
  groupTag,
  nudge,
  redo,
  restore,
  reveal,
  select,
  deleteSelection,
  toggleCollapsed,
  undo,
  useApp,
} from "../state/store";
import { toFile } from "../storage/boardFile";
import { closeGroup, openGroup } from "./aside";
import { createNote, deleteItems, putNote, restoreItem } from "./board";
import { cardsOf, rectOf, shiftCards } from "./cards";
import { overlaps } from "./geometry";
import { changeGroup, createGroup, groupBox, groupFrames, moveGroup } from "./groups";
import { addBoard } from "./merge";
import { createPhoto, putPhoto, stick } from "./photos";
import { emptyBoard, type Board, type Note, type Rect } from "./types";

type Place = [x: number, y: number];

function withNotes(board: Board, places: Record<string, Place>): Board {
  let next = board;
  for (const [id, [x, y]] of Object.entries(places)) next = putNote(next, createNote(id, { x, y }, 1));
  return next;
}

/** A collapsed group of notes that are named after it. */
function withGroup(board: Board, id: string, places: Place[]): Board {
  const members = Object.fromEntries(places.map((place, index) => [`${id}${index}`, place]));
  const next = createGroup(withNotes(board, members), id, id, Object.keys(members));
  return changeGroup(next, id, { collapsed: true });
}

function withPhoto(board: Board, id: string, x: number, y: number): Board {
  return putPhoto(board, createPhoto(id, { x, y }, { file: `${id}.jpg`, pixelWidth: 400, pixelHeight: 300 }, 1));
}

/** Everything that can be seen, by its id. */
function boxes(board: Board): Map<string, Rect> {
  const all = new Map<string, Rect>(cardsOf(board).filter((card) => !card.groupId).map((card) => [card.id, card]));
  for (const [id, frame] of groupFrames(board)) all.set(id, groupBox(board.groups[id]!, frame));
  return all;
}

const at = (board: Board, id: string): Place => {
  const { x, y } = rectOf(board, id)!;
  return [x, y];
};
const members = (board: Board) =>
  [...Object.values(board.notes), ...Object.values(board.photos)].map(({ id, groupId }) => [id, groupId]);
const placesIn = ({ notes, photos }: Board) =>
  Object.fromEntries([...Object.values(notes), ...Object.values(photos)].map(({ id, x, y }) => [id, [x, y]]));

/** Nothing lies in the frame of the open group, and what has moved lies on nothing. */
function expectRoom(before: Board, after: Board, groupId: string) {
  const all = boxes(after);
  const frame = all.get(groupId)!;
  expect(frame).toEqual(groupFrames(before).get(groupId));
  for (const [id, box] of all) {
    if (id === groupId) continue;
    expect(overlaps(box, frame), `${id} in ${groupId}`).toBe(false);
    const old = boxes(before).get(id)!;
    if (old.x === box.x && old.y === box.y) continue;
    expect(overlaps(old, frame), `${id} was in the way`).toBe(true);
    for (const [other, otherBox] of all) {
      if (other !== id) expect(overlaps(box, otherBox), `${id} on ${other}`).toBe(false);
    }
  }
  expect(members(after)).toEqual(members(before));
}

/** Four notes: 540 wide and 482 high as a frame from -18, -40, and closed a card of 240 x 68. */
const square: Place[] = [[0, 0], [264, 0], [0, 224], [264, 224]];

let board: Board;
beforeEach(() => {
  board = withGroup(emptyBoard, "g", square);
});

test("what lies in the way moves to the nearest free place, and goes back", () => {
  board = withNotes(board, { near: [300, 60], aside: [600, 0] });
  board = stick(withPhoto(board, "on", 320, 80), "on", "near");
  board = withPhoto(board, "free", 0, 300);
  const open = openGroup(board, "g");
  expectRoom(board, open, "g");
  expect(at(open, "aside")).toEqual([600, 0]);
  // To the right and below the other note is the shortest way, and straight down for the photo.
  expect(at(open, "near")).toEqual([522 + 24, 200 + 24]);
  expect(at(open, "on")).toEqual([522 + 24 + 20, 200 + 24 + 20]);
  expect(at(open, "free")).toEqual([0, 442 + 24]);
  const closed = closeGroup(open, "g");
  expect(placesIn(closed)).toEqual(placesIn(board));
  expect(closed.aside).toEqual({ moved: {}, opened: {} });
});

test.each([false, true])("another group moves as a whole, open or collapsed: %s", (collapsed) => {
  board = withGroup(board, "h", [[300, 100], [564, 100]]);
  board = changeGroup(board, "h", { collapsed });
  const open = openGroup(board, "g");
  expectRoom(board, open, "g");
  const [x, y] = at(open, "h0");
  expect(at(open, "h1")).toEqual([x + 264, y]);
  // Opening it as well finds the room that it was given.
  const both = openGroup(open, "h");
  expect(placesIn(both)).toEqual(placesIn(open));
  expect(placesIn(closeGroup(both, "g"))).toEqual(placesIn(board));
});

test("without anything in the way nothing moves", () => {
  board = withNotes(board, { beside: [522, 0], below: [0, 442] });
  const open = openGroup(board, "g");
  expect(open.notes).toBe(board.notes);
  expect(openGroup(open, "g")).toBe(open);
});

test("what the user has moved, or whose place is taken, stays", () => {
  board = withNotes(board, { a: [300, 60], b: [100, 260], c: [-180, 100] });
  let open = openGroup(board, "g");
  const c = at(open, "c");
  open = shiftCards(open, new Map([["a", { x: 0, y: -10 }]]));
  const a = at(open, "a");
  // The user puts something where one of the others was.
  open = withNotes(open, { new: [-200, 200] });
  const closed = closeGroup(open, "g");
  expect(at(closed, "a")).toEqual(a);
  expect(at(closed, "b")).toEqual([100, 260]);
  expect(at(closed, "c")).toEqual(c);
  // It is forgotten: later nothing jumps back.
  expect(closed.aside!.moved).toEqual({});
});

test("a note that the user put in a group stays in it", () => {
  board = withGroup(withNotes(board, { a: [300, 60] }), "h", [[2000, 0]]);
  let open = openGroup(board, "g");
  const place = at(open, "a");
  open = { ...open, notes: { ...open.notes, a: { ...open.notes.a!, groupId: "h" } } };
  expect(at(closeGroup(open, "g"), "a")).toEqual(place);
});

test("a note that lay on another one goes back on it", () => {
  board = withNotes(board, { a: [300, 60], under: [520, 60] });
  const open = openGroup(board, "g");
  expect(at(open, "a")).not.toEqual([300, 60]);
  expect(placesIn(closeGroup(open, "g"))).toEqual(placesIn(board));
});

test("a note that made room twice goes back in any order", () => {
  // The first group pushes the note up, where the second one needs room.
  board = withNotes(board, { a: [300, 60] });
  board = withGroup(board, "h", [[-200, -400], [64, -400], [328, -400]]);
  board = moveGroup(board, "h", { x: 0, y: 40 });
  const first = openGroup(board, "g");
  const both = openGroup(first, "h");
  expectRoom(first, both, "h");
  const later = closeGroup(both, "h");
  expect(placesIn(later)).toEqual(placesIn(first));
  expect(placesIn(closeGroup(later, "g"))).toEqual(placesIn(board));
  expect(placesIn(closeGroup(closeGroup(both, "g"), "h"))).toEqual(placesIn(board));
});

/** The same numbers each time. */
function randomFrom(seed: number) {
  return (below: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % below;
  };
}

/** Ten notes and four collapsed groups, of which one has photos. What can be seen overlaps only when it may. */
function randomBoard(random: (below: number) => number, mayOverlap = () => false): Board {
  let start = emptyBoard;
  for (let tries = 0, count = 0; tries < 200 && count < 14; tries++) {
    const [x, y] = [random(1500), random(1100)];
    const id = ["g", "h", "i", "j"][count];
    let next = id
      ? withGroup(start, id, square.slice(0, 1 + random(4)).map(([dx, dy]) => [x + dx, y + dy]))
      : withNotes(start, { [`n${count}`]: [x, y] });
    if (id === "h") {
      next = stick(withPhoto(next, "on", x + 30, y + 40), "on", "h0");
      next = inGroup(withPhoto(next, "p", x + 40, y + 500), "p", "h");
    }
    // It may well lie on hidden notes.
    const box = boxes(next).get(id ?? `n${count}`)!;
    if ([...boxes(start).values()].some((other) => overlaps(other, box)) && !mayOverlap()) continue;
    start = next;
    count++;
  }
  return start;
}

const inGroup = (from: Board, id: string, groupId: string): Board =>
  from.notes[id]
    ? { ...from, notes: { ...from.notes, [id]: { ...from.notes[id], groupId } } }
    : { ...from, photos: { ...from.photos, [id]: { ...from.photos[id]!, groupId } } };

test("whatever is opened and closed, in the end everything is where it was", () => {
  const random = randomFrom(7);
  let pushes = 0;
  for (let round = 0; round < 60; round++) {
    const start = randomBoard(random);
    const ids = Object.keys(start.groups);
    let now = start;
    const open = new Set<string>();
    for (let step = 0; step < 14 || open.size > 0; step++) {
      const id = step < 14 ? ids[random(ids.length)]! : [...open][random(open.size)]!;
      const before = now;
      if (open.delete(id)) {
        now = closeGroup(now, id);
        const all = [...boxes(now).values()];
        const clash = all.some((a, i) => all.some((b, j) => j > i && overlaps(a, b)));
        expect(clash, `round ${round}, after closing ${id}`).toBe(false);
      } else if (now.groups[id]) {
        open.add(id);
        now = openGroup(now, id);
        expectRoom(before, now, id);
        if (now.notes !== before.notes) pushes++;
      }
      expect(members(now)).toEqual(members(start));
    }
    expect(placesIn(now), `round ${round}`).toEqual(placesIn(start));
    expect(now.aside!.moved).toEqual({});
  }
  expect(pushes).toBeGreaterThan(150);
});

test("nothing goes back under an open group, also when it lay on the edge of its small card", () => {
  const random = randomFrom(5);
  let waited = 0;
  for (let round = 0; round < 150; round++) {
    const start = randomBoard(random, () => random(2) === 0);
    const ids = Object.keys(start.groups);
    let now = start;
    const open = new Set<string>();
    for (let step = 0; step < 14 || open.size > 0; step++) {
      const id = step < 14 ? ids[random(ids.length)]! : [...open][random(open.size)]!;
      if (open.delete(id)) now = closeGroup(now, id);
      else {
        open.add(id);
        now = openGroup(now, id);
      }
      const seen = boxes(now);
      for (const group of open) {
        for (const [other, box] of seen) {
          expect(other !== group && overlaps(box, seen.get(group)!), `round ${round}: ${other} in ${group}`).toBe(false);
        }
      }
      const steps = Object.values(now.aside!.moved).flatMap((moved) => moved.steps);
      if (steps.some(({ groupId }) => groupId === null)) waited++;
    }
    // With all groups closed nothing waits any more.
    expect(now.aside!.moved).toEqual({});
  }
  expect(waited).toBeGreaterThan(20);
});

/** The square and an open group of three notes in a row, which moves 264 to the right for it. */
const withRow = () => changeGroup(withGroup(board, "h", [[300, 100], [564, 100], [828, 100]]), "h", { collapsed: false });
const remove = (from: Board, ...ids: string[]) => deleteItems(from, ids, 1);

test("what was deleted from a group that has moved comes back at its place in the group", () => {
  board = withPhoto(withRow(), "p", 564, 330);
  board = { ...board, photos: { ...board.photos, p: { ...board.photos.p!, groupId: "h" } } };
  board = stick(withPhoto(board, "on", 580, 120), "on", "h1");
  for (const gone of [["h1", "p"], ["on"], ["h1", "p", "on"]]) {
    const all = (from: Board) => gone.reduce(restoreItem, from);
    const open = openGroup(board, "g");
    expect(at(open, "h1")).toEqual([828, 100]);
    // Deleted before it moves, and deleted while it is aside.
    const before = openGroup(remove(board, ...gone), "g");
    expect(placesIn(all(before))).toEqual(placesIn(open));
    expect(placesIn(all(closeGroup(before, "g")))).toEqual(placesIn(board));
    const during = remove(open, ...gone);
    expect(placesIn(all(during))).toEqual(placesIn(open));
    expect(placesIn(all(closeGroup(during, "g")))).toEqual(placesIn(board));
  }
  // The note is gone for good, and the photo comes back where it was seen.
  const lost = openGroup(remove(board, "h1"), "g");
  const { h1: _, ...deleted } = lost.deleted;
  expect(at(restoreItem({ ...lost, deleted }, "on"), "on")).toEqual([580 + 264, 120]);
});

test("a photo that was deleted from a note that has moved knows its new place", () => {
  board = stick(withPhoto(withNotes(board, { a: [300, 60] }), "on", 310, 70), "on", "a");
  const open = openGroup(remove(board, "on"), "g");
  const [x, y] = at(open, "a");
  expect(open.deletedPhotos.on!.place).toEqual({ x: x + 10, y: y + 10 });
  expect(closeGroup(open, "g").deletedPhotos.on!.place).toEqual({ x: 310, y: 70 });
});

test("deleting and restoring around it survives undo and redo", () => {
  board = withRow();
  useApp.setState({ board });
  toggleCollapsed("g");
  const open = placesIn(now());
  select(["h1"]);
  deleteSelection();
  toggleCollapsed("g");
  restore("h1");
  expect(placesIn(now())).toEqual(placesIn(board));
  for (let i = 0; i < 3; i++) undo();
  expect(placesIn(now())).toEqual(open);
  redo();
  restore("h1");
  expect(placesIn(now())).toEqual(open);
  undo();
  redo();
  toggleCollapsed("g");
  expect(placesIn(now())).toEqual(placesIn(board));
});

/** An open row, a note with a photo on it in it, a photo in it, and a second group. */
function withThings(): Board {
  let next = inGroup(withPhoto(withRow(), "p", 564, 330), "p", "h");
  next = stick(withPhoto(next, "on", 580, 120), "on", "h1");
  return withGroup(next, "k", [[3000, 0], [3264, 0]]);
}
const shifted = (from: Board, ids: string[], x: number, y: number) =>
  Object.fromEntries(ids.map((id) => [id, { x: at(from, id)[0] + x, y: at(from, id)[1] + y }]));

test.each<[string, (from: Board) => void]>([
  ["the mouse", (from) => drop(new Map(Object.entries(shifted(from, ["h0", "h2", "k0"], 40, 700))), new Set(["h", "k"]))],
  ["the arrow keys", (from) => nudge(new Map(Object.entries(shifted(from, ["h0", "h2", "k0"], 40, 700))), new Set(["h", "k"]))],
])("what was deleted from groups comes along when they are moved with %s", (_, move) => {
  const all = withThings();
  // Without the note the photo needs a place of its own, and with it only the way from its corner.
  const gone = ["h1", "p", "k1"];
  useApp.setState({ board: deleteItems(all, gone, Date.now()) });
  move(all);
  const moved = now();
  const back = gone.reduce(restoreItem, moved);
  const stays = Object.fromEntries(["g0", "g1", "g2", "g3"].map((id) => [id, at(all, id)]));
  const expected = Object.entries(placesIn(all)).map(([id, [x, y]]) => [id, id in stays || id === "on" ? [x, y] : [x! + 40, y! + 700]]);
  expect(placesIn(back)).toEqual(Object.fromEntries(expected));
  const { h1: _h1, ...deleted } = moved.deleted;
  expect(at(restoreItem({ ...moved, deleted }, "on"), "on")).toEqual([580 + 40, 120 + 700]);

  undo();
  expect(placesIn(gone.reduce(restoreItem, now()))).toEqual(placesIn(all));
  redo();
  expect(placesIn(gone.reduce(restoreItem, now()))).toEqual(placesIn(back));
});

test.each<[string, (positions: Map<string, { x: number; y: number }>) => void]>([
  ["the mouse", (positions) => drop(positions)],
  ["the arrow keys", (positions) => nudge(positions)],
])("what was deleted comes along when all that is left of a group is moved with %s, without the header", (_, move) => {
  const all = withThings();
  const gone = ["h1", "p", "k1"];
  useApp.setState({ board: deleteItems(all, gone, Date.now()) });
  // All of the one group and of the other, which has only one note left, and a note in none.
  move(new Map(Object.entries(shifted(all, ["h0", "h2", "k0", "g0"], 40, 5700))));
  const back = gone.reduce(restoreItem, now());
  for (const id of ["h0", "h1", "h2", "p", "k0", "k1"]) {
    expect([id, ...at(back, id)]).toEqual([id, at(all, id)[0] + 40, at(all, id)[1] + 5700]);
  }
  undo();
  expect(placesIn(gone.reduce(restoreItem, now()))).toEqual(placesIn(all));
});

test("what was deleted from a group stays when only a part of the group moves, or not all by the same way", () => {
  const all = withThings();
  const start = deleteItems(all, ["h1"], Date.now());
  for (const ways of [
    shifted(all, ["h0"], 40, 700),
    { ...shifted(all, ["h0", "h2"], 40, 700), ...shifted(all, ["p"], 40, 720) },
  ]) {
    useApp.setState({ board: start });
    drop(new Map(Object.entries(ways)));
    expect(at(restoreItem(now(), "h1"), "h1")).toEqual(at(all, "h1"));
  }
});

test("what was deleted from a group comes along when it moves to have room for more", () => {
  let start = emptyBoard;
  for (let x = -4; x <= 4; x++) {
    for (let y = -4; y <= 4; y++) if (x || y) start = withNotes(start, { [`${x},${y}`]: [x * 290, y * 270] });
  }
  start = withNotes(start, { far: [9000, 0] });
  start = changeGroup(withGroup(start, "g", [[0, 0], [290, 0]]), "g", { collapsed: false });
  useApp.setState({ board: deleteItems(start, ["g1"], Date.now()) });
  select(["far"]);
  addSelectionToGroup("g");
  const [x, y] = at(now(), "g0");
  expect([x, y]).not.toEqual([0, 0]);
  expect(at(restoreItem(now(), "g1"), "g1")).toEqual([x + 290, y]);
  undo();
  expect(at(restoreItem(now(), "g1"), "g1")).toEqual([290, 0]);
});

test("a note waits while the frame of a group that was a small card lies on its old place", () => {
  board = withGroup(withNotes(board, { a: [400, 0] }), "k", [[618, 140], [618, 364]]);
  expect(groupFrames(board).get("k")).toMatchObject({ x: 600, y: 100 });
  const first = openGroup(board, "g");
  expect(at(first, "a")).not.toEqual([400, 0]);
  const both = openGroup(first, "k");
  const aside = at(both, "a");
  const waiting = closeGroup(both, "g");
  expect(at(waiting, "a")).toEqual(aside);
  expect(placesIn(closeGroup(waiting, "k"))).toEqual(placesIn(board));
  // With the group collapsed, it goes back at once, on the edge of the card.
  expect(placesIn(closeGroup(closeGroup(both, "k"), "g"))).toEqual(placesIn(board));

  // When the group was open already, that is no reason to wait.
  const open = changeGroup(board, "k", { collapsed: false });
  expect(placesIn(closeGroup(openGroup(open, "g"), "g"))).toEqual(placesIn(open));
});

test("a group goes back whatever has changed in it, but not when the user has dragged it", () => {
  board = withRow();
  const open = openGroup(board, "g");
  const { h0: _, ...rest } = placesIn(board);
  expect(placesIn(closeGroup(remove(open, "h0"), "g"))).toEqual(rest);

  // Its frame grows to the left and upwards, and the new note goes along.
  const grown = putNote(open, { ...createNote("new", { x: 554, y: 90 }, 1), groupId: "h" });
  expect(placesIn(closeGroup(grown, "g"))).toEqual({ ...placesIn(board), new: [290, 90] });
  // Only the new note is left of what is known, after another group was opened.
  const later = openGroup(withGroup(grown, "far", [[5000, 0]]), "far");
  expect(at(closeGroup(remove(later, "h0", "h1", "h2"), "g"), "new")).toEqual([290, 90]);

  for (const from of [open, remove(open, "h0"), grown]) {
    const dragged = moveGroup(from, "h", { x: 30, y: 0 });
    expect(placesIn(closeGroup(dragged, "g"))).toEqual(placesIn(dragged));
  }
});

test("a group that was changed while it is open still lets others wait for their place", () => {
  // The second group opens over the place where the note was, and then loses its corner.
  board = withNotes(board, { a: [300, 60] });
  board = withGroup(board, "h", [[-200, -360], [64, -360], [328, -360], [328, 0]]);
  for (const gone of ["h0", "h3"]) {
    let both = openGroup(openGroup(board, "g"), "h");
    both = remove(both, gone);
    const closed = closeGroup(closeGroup(both, "g"), "h");
    expect(placesIn(closed)).toEqual(placesIn(remove(board, gone)));
  }
});

test("also when groups are dragged and things in them are deleted, restored, added and imported in between", () => {
  const random = randomFrom(11);
  const count = { deleted: 0, restored: 0, added: 0, dragged: 0, imported: 0, stayed: 0, back: 0 };
  for (let round = 0; round < 100; round++) {
    const start = randomBoard(random);
    const ids = Object.keys(start.groups);
    const label = `round ${round}`;
    let now = start;
    /** Where everything has to be in the end, with what was added and also what is deleted. */
    let still = start;
    /** How far something is from there. What belongs together must have moved together. */
    const wayOf = (unit: string) => {
      const cards = cardsOf(now).filter(({ id, groupId }) => (groupId ?? id) === unit);
      const ways = cards.map(({ id }) => {
        const [[x, y], [oldX, oldY]] = [at(now, id), at(still, id)];
        return `${x - oldX} ${y - oldY}`;
      });
      expect(new Set(ways).size, `${label}, ${unit}`).toBe(1);
      const [x, y] = ways[0]!.split(" ").map(Number);
      return { x: x!, y: y! };
    };
    const open = new Set<string>();
    /** What is in the groups only since the last time that one was opened or closed. */
    const fresh = new Set<string>();
    for (let step = 0; step < 24 || open.size > 0; step++) {
      const id = step < 24 ? ids[random(ids.length)]! : [...open][random(open.size)]!;
      const what = step < 24 ? random(8) : 0;
      const items = [...Object.values(now.notes), ...Object.values(now.photos)].filter((item) => item.groupId === id);
      const photosGone = Object.values(now.deletedPhotos).filter((entry) => !entry.withNote);
      const gone = [...Object.keys(now.deleted), ...photosGone.map(({ photo }) => photo.id)];
      // Often the first one, because the frame begins there.
      const chosen = items[random(2) * random(items.length)];
      if (what === 1 && items.some((item) => item !== chosen && !fresh.has(item.id))) {
        now = deleteItems(now, [chosen!.id], 1);
        count.deleted++;
      } else if (what === 2 && gone.length > 0) {
        const back = gone[random(gone.length)]!;
        now = restoreItem(now, back);
        fresh.add(back);
        count.restored++;
      } else if (what === 3 && items.length > 0) {
        // Up to the left of something in the group, so that the frame grows there.
        const beside = items[random(items.length)]!;
        const old = still.notes[beside.id] ?? still.photos[beside.id]!;
        const [dx, dy] = [-1 - step, -1 - random(40)];
        const add = (to: Board, { x, y }: { x: number; y: number }) => {
          const name = `new${step}`;
          const next =
            step % 2 ? withPhoto(to, name, x + dx, y + dy) : withNotes(to, { [name]: [x + dx, y + dy] });
          return inGroup(next, name, id);
        };
        fresh.add(`new${step}`);
        now = add(now, beside);
        still = add(still, old);
        count.added++;
      } else if (what === 4 && items.length > 0) {
        // From then on it belongs there. What is deleted from it has to come along.
        const way = { x: random(1200) - 600, y: random(1200) - 600 };
        const { x, y } = wayOf(id);
        now = moveGroup(now, id, way);
        still = moveGroup(still, id, { x: x + way.x, y: y + way.y });
        count.dragged++;
      } else if (what === 5 && !open.has(id) && now.groups[id] && items.some((item) => "body" in item)) {
        // A file with one note of the group and a new one beside it.
        const known = items.find((item) => "body" in item)!;
        const name = `file${step}`;
        const from = { x: known.x + random(3) * 264 - 263 + step, y: known.y + random(3) * 224 - 224 };
        let file: Board = { ...emptyBoard, notes: { [known.id]: known as Note }, groups: { [id]: now.groups[id] } };
        file = putNote(file, { ...createNote(name, from, 1), title: name, groupId: id });
        const before = now;
        const merge = addBoard(now, file, () => "never", 1);
        expect(merge.added).toEqual([name]);
        now = merge.board;
        open.add(id);
        // It is the same as opening the group by hand with the note in it.
        const note = now.notes[name]!;
        const joined = putNote(before, note);
        expectRoom(joined, now, id);
        expect(placesIn(now)).toEqual(placesIn(openGroup(joined, id)));
        const [[x, y], [oldX, oldY]] = [at(now, known.id), at(still, known.id)];
        still = putNote(still, { ...note, x: note.x - x + oldX, y: note.y - y + oldY });
        fresh.clear();
        count.imported++;
      } else if (what === 0 || what > 5) {
        const before = now;
        if (open.delete(id)) now = closeGroup(now, id);
        else {
          open.add(id);
          now = openGroup(now, id);
          expectRoom(before, now, id);
        }
        fresh.clear();
        expect(members(now)).toEqual(members(before));
        for (const unit of Object.keys(before.aside?.moved ?? {})) {
          if (now.aside!.moved[unit]) continue;
          const { x, y } = wayOf(unit);
          if (x === 0 && y === 0) {
            count.back++;
            continue;
          }
          // It stays only when its old place is taken, and from then on it belongs where it is.
          const seen = boxes(now);
          const box = seen.get(unit)!;
          const home = { ...box, x: box.x - x, y: box.y - y };
          const isTaken = [...seen].some(([other, taken]) => other !== unit && overlaps(taken, home));
          expect(isTaken, `${label}, ${unit} could go back`).toBe(true);
          still = still.groups[unit] ? moveGroup(still, unit, { x, y }) : shiftCards(still, new Map([[unit, { x, y }]]));
          count.stayed++;
        }
      }
      const places = cardsOf(now).map(({ id }) => at(now, id).join());
      expect(new Set(places).size, `${label}, step ${step}`).toBe(places.length);
    }
    for (const id of [...Object.keys(now.deleted), ...Object.keys(now.deletedPhotos)]) now = restoreItem(now, id);

    expect(placesIn(now), label).toEqual(placesIn(still));
    expect(now.aside!.moved).toEqual({});
  }
  // The rounds are worth something only when a lot happens in them.
  expect(count.deleted).toBeGreaterThan(100);
  expect(count.restored).toBeGreaterThan(100);
  expect(count.added).toBeGreaterThan(100);
  expect(count.dragged).toBeGreaterThan(100);
  expect(count.imported).toBeGreaterThan(50);
  // Dragged groups take the places of others now and then.
  expect(count.back).toBeGreaterThan(10 * count.stayed);
});

test("on a large canvas it is quick", () => {
  let large = emptyBoard;
  const hidden: Place[] = Array.from({ length: 100 }, (_, i) => [(i % 10) * 264, Math.floor(i / 10) * 224]);
  large = withGroup(large, "g", hidden);
  for (let i = 0; i < 1000; i++) {
    large = withNotes(large, { [`n${i}`]: [(i % 32) * 264 - 2000, Math.floor(i / 32) * 224 + 60] });
  }
  const start = performance.now();
  const open = openGroup(large, "g");
  const closed = closeGroup(open, "g");
  const end = performance.now();
  expect(placesIn(closed)).toEqual(placesIn(large));
  expect(end - start).toBeLessThan(2000);
});

const now = () => useApp.getState().board;

test("opening and closing are one step each for undo and redo", () => {
  board = withNotes(board, { a: [300, 60] });
  useApp.setState({ board });
  toggleCollapsed("g");
  const open = placesIn(now());
  expect(open).not.toEqual(placesIn(board));
  undo();
  expect(placesIn(now())).toEqual(placesIn(board));
  redo();
  expect(placesIn(now())).toEqual(open);
  toggleCollapsed("g");
  expect(placesIn(now())).toEqual(placesIn(board));
  undo();
  expect(placesIn(now())).toEqual(open);
  expect(now().groups.g!.collapsed).toBe(false);
  // A move that is taken back does not count as one.
  drop(new Map([["a", { x: 2000, y: 0 }]]));
  undo();
  toggleCollapsed("g");
  expect(placesIn(now())).toEqual(placesIn(board));
  for (let i = 0; i < 3; i++) undo();
  expect(now()).toBe(board);
});

test("a search result, a restored note and a tag open the group with room as well", () => {
  board = withNotes(board, { a: [300, 60] });
  useApp.setState({ board });
  reveal("g3");
  expectRoom(board, now(), "g");
  expect(at(now(), "a")).not.toEqual([300, 60]);
  undo();

  toggleCollapsed("g");
  select(["g3"]);
  deleteSelection();
  toggleCollapsed("g");
  expect(at(now(), "a")).toEqual([300, 60]);
  restore("g3");
  expect(at(now(), "a")).not.toEqual([300, 60]);
  toggleCollapsed("g");
  expect(at(now(), "a")).toEqual([300, 60]);

  const tagged = { ...createNote("t", { x: 3000, y: 0 }, 1), tags: ["g"] };
  useApp.setState({ board: putNote(board, tagged) });
  groupTag("g");
  expect(now().groups.g!.collapsed).toBe(false);
  expect(at(now(), "a")).not.toEqual([300, 60]);
});

test("the file knows nothing of it", () => {
  const open = openGroup(withNotes(board, { a: [300, 60] }), "g");
  expect(Object.keys(toFile(open)).sort()).toEqual(Object.keys(toFile(emptyBoard)).sort());
});
