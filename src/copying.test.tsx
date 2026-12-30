import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { connect, createNote, putNote } from "./board/board";
import { changeGroup, createGroup } from "./board/groups";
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

test("notes that are damaged on the clipboard are not added", async () => {
  await start(pair());
  const before = state().board;
  expect(pasteTo({ data: { [COPY_TYPE]: '{"version":3,"notes":[{"id":"x"}],"photos":[],"arrows":[]}' } })).toBe(false);
  expect(state().board).toBe(before);
});
