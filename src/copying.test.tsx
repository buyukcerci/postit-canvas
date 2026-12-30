import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { connect, createNote, putNote } from "./board/board";
import { cardsOf } from "./board/cards";
import { overlaps } from "./board/geometry";
import { changeGroup, createGroup, groupFrames } from "./board/groups";
import { createPhoto, putPhoto, stick } from "./board/photos";
import { emptyBoard, type Board } from "./board/types";
import { deleteSelection, select, undo, useApp, writeNote } from "./state/store";
import { COPY_TYPE } from "./storage/clipboard";
import { openBoard } from "./storage/session";
import { fakeBackend } from "./test/backend";
import { copyFrom, pasteTo } from "./test/clipboard";

const state = useApp.getState;
const notes = () => Object.values(state().board.notes);
const photos = () => Object.values(state().board.photos);
const note = (id: string, x: number, y: number) => ({ ...createNote(id, { x, y }, 1), title: id });
const photo = (id: string, x: number, y: number) =>
  createPhoto(id, { x, y }, { file: `${id}.jpg`, pixelWidth: 400, pixelHeight: 300 }, 1);

afterEach(() => void vi.restoreAllMocks());

async function start(board: Board) {
  const backend = fakeBackend();
  render(<App />);
  await act(() => openBoard(backend));
  act(() => useApp.setState({ board }));
  return userEvent.setup();
}

/** Notes "a" with the photo "on" and "b", and an arrow between them. */
function pair(): Board {
  let board = putNote(putNote(emptyBoard, note("a", 100, 100)), note("b", 500, 100));
  board = stick(putPhoto(board, photo("on", 150, 160)), "on", "a");
  return connect(board, "a-b", "a", "b", "bottom", "left");
}

test("each Ctrl+V adds what was selected at the time of Ctrl+C, in one step, and selects it", async () => {
  await start(pair());
  act(() => select(["a", "b"]));
  const clipboard = copyFrom()!;
  act(() => writeNote("a", { title: "changed" }));
  act(deleteSelection);
  expect(notes()).toEqual([]);

  expect(pasteTo(clipboard)).toBe(true);
  expect(notes().map(({ title }) => title)).toEqual(["a", "b"]);
  expect(photos()).toMatchObject([{ file: "on.jpg", noteId: notes()[0]!.id, x: 50, y: 60 }]);
  expect(Object.values(state().board.arrows)).toMatchObject([
    { from: notes()[0]!.id, to: notes()[1]!.id, directed: true, fromSide: "bottom", toSide: "left" },
  ]);
  expect(state().selection).toEqual(new Set([...notes(), ...photos()].map(({ id }) => id)));

  pasteTo(clipboard);
  expect(notes()).toHaveLength(4);
  act(undo);
  expect(notes()).toHaveLength(2);
  act(undo);
  expect(notes()).toEqual([]);
});

test("with only a group, an arrow or nothing selected the clipboard stays as it is", async () => {
  await start(changeGroup(createGroup(pair(), "g", "Group", ["a"]), "g", { collapsed: true }));
  for (const ids of [[], ["g"], ["a-b"]]) {
    act(() => select(ids));
    expect(copyFrom()).toBeNull();
  }
  // Together with a note, the group is left out.
  act(() => select(["g", "b"]));
  pasteTo(copyFrom()!);
  expect(notes().map(({ title }) => title)).toEqual(["a", "b", "b"]);
});

test("in text fields, in dialogs and with selected text the keys belong to the browser", async () => {
  const user = await start(pair());
  act(() => select(["a"]));
  const clipboard = copyFrom()!;
  const search = screen.getByLabelText("Search titles");
  const expectNothing = (target?: Element) => {
    expect(copyFrom(target)).toBeNull();
    expect(pasteTo(clipboard, target)).toBe(false);
  };
  expectNothing(search);
  const selected = vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "text" } as Selection);
  expectNothing();
  selected.mockRestore();
  await user.keyboard("{Enter}");
  expectNothing(screen.getByLabelText("Title"));
  await user.keyboard("{Escape}?");
  expectNothing();
  expect(notes()).toHaveLength(2);
});

test("a click on the canvas lets go of selected text, and what a field had selected does not count", async () => {
  await start(pair());
  const removeAllRanges = vi.fn();
  const selected = vi.spyOn(window, "getSelection");
  selected.mockReturnValue({ toString: () => "text", removeAllRanges } as unknown as Selection);
  fireEvent.pointerDown(document.querySelector(".canvas")!);
  expect(removeAllRanges).toHaveBeenCalledOnce();
  selected.mockReturnValue({ toString: () => "text", isCollapsed: true } as Selection);
  act(() => select(["a"]));
  expect(copyFrom()).not.toBeNull();
});

test("notes that are damaged on the clipboard are not added", async () => {
  await start(pair());
  const before = state().board;
  expect(pasteTo({ data: { [COPY_TYPE]: '{"version":3,"notes":[{"id":"x"}],"photos":[],"arrows":[]}' } })).toBe(false);
  expect(state().board).toBe(before);
});

const canvas = () => document.querySelector(".canvas")!;
const moveMouse = (x: number, y: number) => fireEvent.pointerMove(canvas(), { clientX: x, clientY: y });
const toast = () => screen.getByRole("status", { name: "Last action" }).textContent;
const middleOf = ({ x, y }: { x: number; y: number }) => [x + 120, y + 100];
/** What Ctrl+C gives with these selected. */
const copyOfIds = (...ids: string[]) => {
  act(() => select(ids));
  return copyFrom()!;
};

test("the middle of what is pasted comes to the mouse, or to the middle of the view", async () => {
  await start(putNote(putNote(emptyBoard, note("a", 100, 100)), note("b", 500, 350)));
  const clipboard = copyOfIds("a", "b");
  moveMouse(3000, 2000);
  pasteTo(clipboard);
  const [, , a, b] = notes();
  expect([a!.x + b!.x + 240, a!.y + b!.y + 200]).toEqual([6000, 4000]);
  expect([b!.x - a!.x, b!.y - a!.y]).toEqual([400, 250]);

  fireEvent.pointerLeave(canvas());
  pasteTo(copyOfIds("a"));
  expect(middleOf(notes()[4]!)).toEqual([600, 400]);
});

test("a second paste at the same place is shifted until every note and photo can be seen", async () => {
  await start(putPhoto(putNote(emptyBoard, note("a", 100, 100)), photo("free", 100, 1000)));
  moveMouse(220, 200);
  const clipboard = copyOfIds("a");
  for (let i = 0; i < 3; i++) pasteTo(clipboard);
  expect(notes().map(({ x, y }) => [x, y])).toEqual([[100, 100], [124, 124], [148, 148], [172, 172]]);

  // A small photo would be hidden by a larger one at any place in it.
  const small = { ...photo("small", 3100, 1100), width: 120 };
  act(() => useApp.setState({ board: putPhoto(state().board, small) }));
  moveMouse(3150, 1150);
  pasteTo(copyOfIds("free"));
  const pasted = photos()[2]!;
  expect(pasted.x > small.x || pasted.y > small.y).toBe(true);
});

test("inside an open group a paste joins it at the mouse, and nothing else moves", async () => {
  let board = putNote(putNote(emptyBoard, note("in", 100, 100)), note("in2", 700, 100));
  board = putNote(putNote(board, note("beside", 1000, 100)), note("a", 100, 900));
  await start(createGroup(board, "g", "Trip", ["in", "in2"]));
  const others = notes();
  moveMouse(500, 210);
  pasteTo(copyOfIds("a"));
  const pasted = notes().at(-1)!;
  expect(middleOf(pasted)).toEqual([500, 210]);
  expect(pasted.groupId).toBe("g");
  expect(notes().slice(0, -1)).toEqual(others);
  expect(toast()).toContain("Added to Trip");
  expect(state().selection).toEqual(new Set([pasted.id]));
  act(undo);
  expect(notes()).toEqual(others);

  // What was in a group is in none when it is pasted outside.
  moveMouse(500, 2000);
  pasteTo(copyOfIds("in"));
  expect(notes().at(-1)!.groupId).toBeNull();
});

test("on a collapsed group a paste goes into it, and the group is selected", async () => {
  const board = createGroup(putNote(pair(), note("in", 2000, 100)), "g", "Trip", ["in"]);
  await start(changeGroup(board, "g", { collapsed: true }));
  const { x, y } = groupFrames(board).get("g")!;
  moveMouse(x + 40, y + 30);
  const clipboard = copyOfIds("a");
  pasteTo(clipboard);
  pasteTo(clipboard);
  const inGroup = cardsOf(state().board).filter(({ groupId }) => groupId === "g");
  expect(inGroup).toHaveLength(3);
  expect(inGroup.some((one) => inGroup.some((other) => one !== other && overlaps(one, other)))).toBe(false);
  expect(state().selection).toEqual(new Set(["g"]));
  expect(toast()).toContain("Added to Trip");
});

test("a photo sticks to the note that it is pasted on, but not to a note that comes with it", async () => {
  await start(putPhoto(putNote(putNote(emptyBoard, note("a", 100, 100)), note("b", 500, 100)), photo("p", 150, 150)));
  moveMouse(620, 200);
  pasteTo(copyOfIds("p"));
  expect(photos().at(-1)).toMatchObject({ noteId: "b" });
  expect(toast()).toContain("Sticks to b");
  moveMouse(3000, 3000);
  pasteTo(copyOfIds("a", "p"));
  expect(photos().at(-1)!.noteId).toBeNull();
});
