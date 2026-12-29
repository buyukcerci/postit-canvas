import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  addNote,
  deleteSelection,
  expireDeleted,
  moveTo,
  redo,
  restore,
  select,
  stopEditing,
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
  moveTo(new Map([[id, { x: 50, y: 60 }]]), "mouse");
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
