import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { groupFrames } from "../board/groups";
import {
  addImported,
  addNote,
  addSelectionToGroup,
  connectNotes,
  deleteSelection,
  expireDeleted,
  drop,
  groupSelection,
  redo,
  removeSelectionFromGroup,
  restore,
  select,
  selectAll,
  stopEditing,
  toggleCollapsed,
  toggleDirected,
  undo,
  useApp,
  writeNote,
} from "./store";

const state = useApp.getState;
const titles = () => Object.values(state().board.notes).map((note) => note.title);
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => void vi.useRealTimers());

function newNote(title: string): string {
  const id = addNote({ x: 0, y: 0 });
  writeNote(id, { title });
  stopEditing();
  vi.advanceTimersByTime(5000);
  return id;
}

test("undo and redo go through every kind of change", () => {
  const id = newNote("One");
  drop(new Map([[id, { x: 50, y: 60 }]]));
  select([id]);
  deleteSelection();
  const end = state().board;
  expect(state().past.map((step) => step.action)).toEqual(["new note", "edit note", "move", "delete"]);

  undo();
  expect(state().board.notes[id]).toMatchObject({ title: "One", x: 50, y: 60 });
  expect(state().board.deleted).toEqual({});
  undo();
  expect(state().board.notes[id]!.x).toBe(-120);
  undo();
  expect(titles()).toEqual([""]);
  undo();
  expect(titles()).toEqual([]);
  undo();

  for (let i = 0; i < 5; i++) redo();
  expect(state().board).toEqual(end);
});

test("typing is one step until there is a pause", () => {
  const id = newNote("");
  for (const title of ["a", "ab", "abc"]) {
    writeNote(id, { title });
    vi.advanceTimersByTime(300);
  }
  vi.advanceTimersByTime(5000);
  writeNote(id, { title: "abc later" });

  undo();
  expect(titles()).toEqual(["abc"]);
  undo();
  expect(titles()).toEqual([""]);
});

test("a new change after undo does not join the old step and ends redo", () => {
  const id = newNote("");
  writeNote(id, { title: "a" });
  undo();
  writeNote(id, { title: "b" });
  expect(state().future).toEqual([]);
  undo();
  expect(titles()).toEqual([""]);
});

test("a deleted note is not selected or edited any more", () => {
  const id = newNote("One");
  select([id]);
  deleteSelection();
  expect(state().selection.size).toBe(0);
  expect(state().toast).toMatchObject({ text: "Note deleted", canUndo: true });
  restore(id);
  expect([...state().selection]).toEqual([id]);
  expect(titles()).toEqual(["One"]);
});

test("a note whose 30 days are over does not come back through redo", () => {
  const id = newNote("Old");
  select([id]);
  deleteSelection();
  undo();
  vi.setSystemTime(Date.now() + 31 * DAY);
  redo();
  expect(state().board).toMatchObject({ notes: {}, deleted: {} });
});

test("expired notes leave without making a step for undo", () => {
  const id = newNote("Old");
  select([id]);
  deleteSelection();
  const steps = state().past.length;
  vi.setSystemTime(Date.now() + 31 * DAY);
  expireDeleted();
  expect(state().board.deleted).toEqual({});
  expect(state().past).toHaveLength(steps);
});

test("a restored note opens its collapsed group, or stands alone when the group is gone", () => {
  const [a, b] = [newNote("A"), newNote("B")];
  select([a, b]);
  groupSelection();
  const groupId = state().board.notes[a]!.groupId!;
  select([a]);
  deleteSelection();
  toggleCollapsed(groupId);
  restore(a);
  expect(state().board.groups[groupId]!.collapsed).toBe(false);
  expect([...state().selection]).toEqual([a]);

  select([a, b]);
  deleteSelection();
  expect(state().board.groups).toEqual({});
  restore(a);
  expect(state().board.notes[a]!.groupId).toBeNull();
});

test("hidden notes are not selected, and select all takes their group instead", () => {
  const [a, b] = [newNote("A"), newNote("B")];
  select([a]);
  groupSelection();
  const groupId = state().board.notes[a]!.groupId!;
  toggleCollapsed(groupId);
  selectAll();
  expect(new Set(state().selection)).toEqual(new Set([b, groupId]));
  select([a]);
  undo();
  expect(state().board.groups[groupId]!.collapsed).toBe(false);
});

test("drawing an arrow again moves its ends in one step and keeps the rest", () => {
  const [a, b] = [newNote("A"), newNote("B")];
  connectNotes(a, b, { from: "right", to: "left" });
  const [first] = Object.values(state().board.arrows);
  expect(first).toMatchObject({ from: a, to: b, fromSide: "right", toSide: "left" });
  toggleDirected(first!.id);
  const before = state().board;
  const steps = state().past.length;

  // From the other note this time.
  connectNotes(b, a, { from: "top", to: "bottom" });
  const moved = { ...first, directed: false, fromSide: "bottom", toSide: "top" };
  expect(state().board.arrows).toEqual({ [first!.id]: moved });
  expect([...state().selection]).toEqual([first!.id]);
  expect(state().past).toHaveLength(steps + 1);
  undo();
  expect(state().board).toBe(before);
  redo();
  expect(state().board.arrows).toEqual({ [first!.id]: moved });

  // The key L names no dots, so it leaves them alone.
  connectNotes(a, b);
  expect(state().board.arrows).toEqual({ [first!.id]: moved });
  expect(state().toast?.text).toBe("These notes are already connected");
});

test("an arrow that a redo hides in a collapsed group cannot be deleted unseen", () => {
  const [a, b] = [newNote("A"), newNote("B")];
  connectNotes(a, b);
  const [arrow] = Object.keys(state().board.arrows);
  select([a, b]);
  groupSelection();
  toggleCollapsed(state().board.notes[a]!.groupId!);
  undo();
  select([arrow!]);
  redo();
  expect(state().selection.size).toBe(0);
  deleteSelection();
  expect(Object.keys(state().board.arrows)).toEqual([arrow]);
});

test("an arrow that leaves a collapsed group stays selected", () => {
  const [a, b] = [newNote("A"), newNote("B")];
  connectNotes(a, b);
  const [arrow] = Object.keys(state().board.arrows);
  select([a]);
  groupSelection();
  toggleCollapsed(state().board.notes[a]!.groupId!);
  undo();
  select([arrow!]);
  redo();
  expect([...state().selection]).toEqual([arrow]);
});

describe("an arrow that a collapsed group merges with another one is not selected any more", () => {
  /** Notes a and b are in a group and both have an arrow to c, which also has one to d. */
  function start() {
    const [a, b, c, d] = ["A", "B", "C", "D"].map(newNote) as [string, string, string, string];
    [a, b].forEach((id, index) => drop(new Map([[id, { x: index * 300, y: 0 }]])));
    drop(new Map([[c, { x: 900, y: 0 }]]));
    drop(new Map([[d, { x: 900, y: 600 }]]));
    connectNotes(a, c);
    connectNotes(b, c);
    connectNotes(c, d);
    const [ac, bc, cd] = Object.keys(state().board.arrows) as [string, string, string];
    select([a, b]);
    groupSelection();
    stopEditing();
    return { a, b, c, d, ac, bc, cd, group: state().board.notes[a]!.groupId! };
  }
  /** What is left of the selection cannot reach the merged arrows. */
  function expectOnly(left: string[], arrows: string[]) {
    expect([...state().selection]).toEqual(left);
    deleteSelection();
    expect(Object.keys(state().board.arrows)).toEqual(arrows);
  }

  test("through redo, while the one that is drawn on its own stays selected", () => {
    const { ac, bc, cd, group } = start();
    toggleCollapsed(group);
    undo();
    select([ac, bc, cd]);
    redo();
    expectOnly([cd], [ac, bc]);
  });

  test("through undo", () => {
    const { ac, bc, cd, group } = start();
    toggleCollapsed(group);
    toggleCollapsed(group);
    select([ac, cd]);
    undo();
    expectOnly([cd], [ac, bc]);
  });

  test("when a note moves into the collapsed group", () => {
    const { b, ac, bc, cd, group } = start();
    select([b]);
    removeSelectionFromGroup();
    toggleCollapsed(group);
    select([ac, cd]);
    const { x, y } = groupFrames(state().board).get(group)!;
    drop(new Map([[b, { x: x - 100, y: y - 60 }]]));
    expect(state().board.notes[b]!.groupId).toBe(group);
    expectOnly([cd], [ac, bc]);
  });

  test("when an import adds an arrow", () => {
    const { ac, bc, cd, group } = start();
    const file = state().board;
    select([bc]);
    deleteSelection();
    toggleCollapsed(group);
    select([ac]);
    addImported(file);
    expect(Object.keys(state().board.arrows).sort()).toEqual([ac, bc, cd].sort());
    expect([...state().selection]).toEqual([]);
  });

  test("through select all", () => {
    const { c, d, ac, bc, group } = start();
    toggleCollapsed(group);
    select([ac, bc]);
    selectAll();
    expect(new Set(state().selection)).toEqual(new Set([c, d, group]));
  });

  test("and it stays selected when it is the only arrow of the group to that note", () => {
    const { ac, bc, cd, group } = start();
    select([bc]);
    deleteSelection();
    toggleCollapsed(group);
    undo();
    select([ac]);
    redo();
    expectOnly([ac], [cd]);
  });
});

describe("a closed-in group", () => {
  /** Note 0 is in the group, 1 to 8 lie around it and 9 is far away. */
  function start(collapsed: boolean) {
    const ids = Array.from({ length: 10 }, (_, index) => newNote(`Note ${index}`));
    const cells = [4, 0, 1, 2, 3, 5, 6, 7, 8];
    const places = cells.map((cell) => ({ x: (cell % 3) * 290, y: Math.floor(cell / 3) * 270 }));
    drop(new Map([...places, { x: 3000, y: 0 }].map((place, index) => [ids[index]!, place])));
    select([ids[0]!]);
    groupSelection();
    stopEditing();
    const group = state().board.notes[ids[0]!]!.groupId!;
    if (collapsed) toggleCollapsed(group);
    return { inside: ids[0]!, far: ids[9]!, group, before: state().board, steps: state().past.length };
  }

  function expectOneStep({ inside, far, group, before, steps }: ReturnType<typeof start>) {
    const { board, past, movedGroups } = state();
    expect(board.notes[far]!.groupId).toBe(group);
    expect(board.notes[inside]).not.toEqual(before.notes[inside]);
    expect(movedGroups).toEqual([group]);
    expect(past).toHaveLength(steps + 1);
    undo();
    expect(state().board).toBe(before);
  }

  test("moves and gets the note in one step, with Add to group", () => {
    const all = start(false);
    select([all.far]);
    addSelectionToGroup(all.group);
    expectOneStep(all);
  });

  test("and when the note is dropped on it while it is collapsed", () => {
    const all = start(true);
    const frame = groupFrames(all.before).get(all.group)!;
    drop(new Map([[all.far, { x: frame.x, y: frame.y - 60 }]]));
    expectOneStep(all);
  });

  test("stays when the note is dropped into its open frame", () => {
    const { inside, far, group, before } = start(false);
    drop(new Map([[far, { x: 310, y: 330 }]]));
    expect(state().board.notes[far]).toMatchObject({ groupId: group, x: 310, y: 330 });
    expect(state().board.notes[inside]).toBe(before.notes[inside]);
    expect(state().movedGroups).toEqual([]);
  });
});

test("an arrow dropped on a group gets a hint that fits the group", () => {
  const [a, b] = [newNote("A"), newNote("B")];
  select([a]);
  groupSelection();
  const groupId = state().board.notes[a]!.groupId!;
  connectNotes(b, groupId);
  expect(state().toast).toEqual({ text: "Drop the arrow on a note in the group", canUndo: false });
  toggleCollapsed(groupId);
  connectNotes(b, groupId);
  expect(state().toast?.text).toBe("Expand the group to connect with a note in it");
  expect(state().board.arrows).toEqual({});
});

test("a group that is dragged over a note does not swallow it", () => {
  const [a, b] = [newNote("A"), newNote("B")];
  select([a]);
  groupSelection();
  drop(new Map([[a, { x: state().board.notes[b]!.x, y: state().board.notes[b]!.y }]]));
  expect(state().board.notes[b]!.groupId).toBeNull();
});
