import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { connect, createNote, putNote } from "./board/board";
import { cardsOf, rectOf } from "./board/cards";
import { offOthers } from "./board/copies";
import { centerOf, noteRect, overlaps } from "./board/geometry";
import { changeGroup, createGroup, groupFrames } from "./board/groups";
import { createPhoto, putPhoto, stick } from "./board/photos";
import { emptyBoard, type Board } from "./board/types";
import { deleteSelection, restore, select, startEditing, undo, useApp, writeNote } from "./state/store";
import { COPY_TYPE } from "./storage/clipboard";
import { openBoard } from "./storage/session";
import { fakeBackend } from "./test/backend";
import { copyFrom, pasteTo } from "./test/clipboard";
import { textField } from "./test/textField";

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

test("with selected text on the page only a picture without text is pasted", async () => {
  await start(emptyBoard);
  vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "text" } as Selection);
  const files = [new File(["x"], "image.png")];
  expect(pasteTo({ files, data: { "text/plain": "1\t2" } })).toBe(false);
  expect(pasteTo({ files })).toBe(true);
  await waitFor(() => expect(photos()).toHaveLength(1));
  expect(notes()).toEqual([]);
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

test("copied notes give other programs plain text, and an untitled photo gives none", async () => {
  await start(putPhoto(pair(), photo("free", 900, 900)));
  act(() => writeNote("a", { body: "**x**", tags: ["home"] }));
  expect(copyOfIds("b", "a").data["text/plain"]).toBe("a\n**x**\n\nb");
  expect(Object.keys(copyOfIds("free").data)).toEqual([COPY_TYPE]);
});

test("a text from another program becomes one note at the mouse", async () => {
  await start(createGroup(pair(), "g", "Trip", ["a"]));
  moveMouse(270, 200);
  expect(pasteTo({ data: { "text/plain": "Shopping\r\nMilk\r\nEggs" } })).toBe(true);
  const pasted = notes().at(-1)!;
  expect(pasted).toMatchObject({ title: "Shopping", body: "Milk\nEggs", tags: [], groupId: "g" });
  expect(middleOf(pasted)).toEqual([270, 200]);
  expect(state().selection).toEqual(new Set([pasted.id]));
  act(undo);
  expect(notes()).toHaveLength(2);
  expect(pasteTo({ data: { "text/plain": " \r\n" } })).toBe(false);
  expect(pasteTo({ data: { "text/plain": "text" } }, screen.getByLabelText("Search titles"))).toBe(false);
  expect(notes()).toHaveLength(2);
});

test("text wins over a picture of it, and a picture without text stays a photo", async () => {
  await start(emptyBoard);
  const files = [new File(["x"], "image.png")];
  pasteTo({ files, data: { "text/plain": "1\t2\r\n", "text/html": "<table>" } });
  expect(notes()).toMatchObject([{ title: "1\t2", body: "" }]);
  pasteTo({ files, data: { "text/html": "<img>" } });
  await waitFor(() => expect(photos()).toHaveLength(1));
  expect(notes()).toHaveLength(1);
});

test("a paste a few pixels beside the last one is shifted as well, but not from a step on", async () => {
  await start(putNote(emptyBoard, note("a", 100, 100)));
  const clipboard = copyOfIds("a");
  moveMouse(220 + 5, 200 - 3);
  pasteTo(clipboard);
  expect(notes()[1]).toMatchObject({ x: 129, y: 121 });
  // A strip of a whole step shows on one side.
  moveMouse(220 - 24, 200);
  pasteTo(clipboard);
  expect(notes()[2]).toMatchObject({ x: 76, y: 100 });
});

/** A photo that is 600 wide, with its middle at 1000, 1000, and the note "a" far away. */
function besidePhoto(): Board {
  const large = { ...photo("large", 700, 750), width: 600 };
  return putPhoto(putNote(emptyBoard, note("a", 5000, 5000)), large);
}

test("a note that would be behind a photo goes next to it, as near to the mouse as possible", async () => {
  await start(besidePhoto());
  const box = rectOf(state().board, "large")!;
  const clipboard = copyOfIds("a");
  moveMouse(1150, 1000);
  pasteTo(clipboard);
  const pasted = notes()[1]!;
  expect(pasted).toMatchObject({ x: box.x + box.width + 12, y: 900 });
  expect(state().past).toHaveLength(1);

  // The next one does not cover it, and is not behind the photo either.
  pasteTo(clipboard);
  const next = notes()[2]!;
  expect(overlaps(noteRect(next), box)).toBe(false);
  expect(Math.max(Math.abs(next.x - pasted.x), Math.abs(next.y - pasted.y))).toBeGreaterThanOrEqual(24);
});

test("a note of which a quarter can be seen beside a photo stays at the mouse", async () => {
  await start(besidePhoto());
  const clipboard = copyOfIds("a");
  moveMouse(700 - 60 + 120, 1000);
  pasteTo(clipboard);
  expect(notes()[1]).toMatchObject({ x: 640, y: 900 });
  act(undo);
  moveMouse(700 - 59 + 120, 1000);
  pasteTo(clipboard);
  expect(notes()[1]).toMatchObject({ x: 700 - 240 - 12, y: 900 });
});

test("a new note lies above the photos on other notes, so these do not move it", async () => {
  const board = putNote(besidePhoto(), note("below", 900, 900));
  await start(stick(board, "large", "below"));
  moveMouse(1150, 1000);
  pasteTo(copyOfIds("a"));
  expect(middleOf(notes().at(-1)!)).toEqual([1150, 1000]);
});

test("several notes keep their places to each other when one would be behind a photo", async () => {
  await start(putNote(besidePhoto(), note("b", 5400, 5100)));
  moveMouse(1000, 1000);
  pasteTo(copyOfIds("a", "b"));
  const [a, b] = notes().slice(-2);
  const box = rectOf(state().board, "large")!;
  expect([b!.x - a!.x, b!.y - a!.y]).toEqual([400, 100]);
  expect([a!, b!].some((one) => overlaps(noteRect(one), box))).toBe(false);
});

test("a note that makes way for a photo in an open group is still in the group", async () => {
  await start(createGroup(besidePhoto(), "g", "Trip", ["large"]));
  moveMouse(1000, 1000);
  pasteTo(copyOfIds("a"));
  expect(notes().at(-1)!.groupId).toBe("g");
  expect(overlaps(noteRect(notes().at(-1)!), rectOf(state().board, "large")!)).toBe(false);
});

test("the canvas follows a note that had to go out of view", async () => {
  await start(putPhoto(besidePhoto(), { ...photo("huge", 0, 0), width: 1200 }));
  moveMouse(600, 400);
  pasteTo(copyOfIds("a"));
  await waitFor(() => {
    const { x, y, zoom } = JSON.parse(localStorage.getItem("viewport") ?? "{}");
    const left = x + notes().at(-1)!.x * zoom;
    const top = y + notes().at(-1)!.y * zoom;
    expect(left >= 0 && left + 240 <= 1200 && top >= 0 && top + 200 <= 800).toBe(true);
  });
});

test("many notes over many photos find their place at once", () => {
  let [board, copy] = [emptyBoard, emptyBoard];
  for (let i = 0; i < 300; i++) {
    const [x, y] = [(i % 20) * 300, Math.floor(i / 20) * 300];
    board = putPhoto(board, photo(`p${i}`, x, y));
    copy = putNote(copy, note(`n${i}`, x, y));
  }
  const start = performance.now();
  const placed = offOthers(board, copy);
  expect(performance.now() - start).toBeLessThan(1000);
  expect(placed.notes.n0).not.toMatchObject({ x: 0, y: 0 });
});

const picture = () => ({ files: [new File(["x"], "image.png")] });

test("a picture from another program lands at the mouse, or in the middle of the view", async () => {
  await start(pair());
  moveMouse(950, 550);
  pasteTo(picture());
  await waitFor(() => expect(photos()).toHaveLength(2));
  const middle = () => centerOf(rectOf(state().board, photos().at(-1)!.id)!);
  expect(Math.abs(middle().x - 950) + Math.abs(middle().y - 550)).toBeLessThan(2);
  expect(state().selection).toEqual(new Set([photos()[1]!.id]));
  expect(state().past).toHaveLength(1);

  pasteTo(picture());
  await waitFor(() => expect(photos()).toHaveLength(3));
  expect(photos()[2]).toMatchObject({ x: photos()[1]!.x + 24, y: photos()[1]!.y + 24 });

  fireEvent.pointerLeave(canvas());
  pasteTo(picture());
  await waitFor(() => expect(photos()).toHaveLength(4));
  expect(Math.abs(middle().x - 600) + Math.abs(middle().y - 400)).toBeLessThan(2);
});

test("a pasted picture sticks to the note at the mouse, or joins the group there", async () => {
  await start(createGroup(putNote(pair(), note("c", 1100, 100)), "g", "Trip", ["b", "c"]));
  moveMouse(150, 130);
  pasteTo(picture());
  await waitFor(() => expect(photos()).toHaveLength(2));
  expect(photos()[1]).toMatchObject({ noteId: "a" });
  moveMouse(920, 200);
  pasteTo(picture());
  await waitFor(() => expect(photos()).toHaveLength(3));
  expect(photos()[2]).toMatchObject({ noteId: null, groupId: "g" });
});

test("a note that makes way into another group is in that one", async () => {
  // The mouse is over a photo in "Trip", and beside the photo "Work" begins.
  let board = putNote(putNote(besidePhoto(), note("w1", 1330, 700)), note("w2", 1330, 1150));
  board = createGroup(createGroup(board, "g", "Trip", ["large"]), "h", "Work", ["w1", "w2"]);
  await start(board);
  moveMouse(1180, 1000);
  pasteTo(copyOfIds("a"));
  expect(middleOf(notes().at(-1)!)).toEqual([1432, 1000]);
  expect(notes().at(-1)!.groupId).toBe("h");
  expect(toast()).toContain("Added to Work");
});

test("a picture that is shifted into another group is in that one", async () => {
  let board = putPhoto(emptyBoard, photo("p", 100, 100));
  board = putNote(putNote(board, note("w1", 260, 0)), note("w2", 260, 440));
  board = createGroup(createGroup(board, "g", "Trip", ["p"]), "h", "Work", ["w1", "w2"]);
  await start(board);
  const { x, y, width, height } = rectOf(board, "p")!;
  const frames = groupFrames(board);
  // Only after the shift the middle is in the other frame, which lies partly over the first.
  const at = { x: x + width / 2 + 10, y: y + height / 2 };
  expect([at.x < frames.get("h")!.x, at.x + 24 > frames.get("h")!.x]).toEqual([true, true]);
  moveMouse(at.x, at.y);
  pasteTo(picture());
  await waitFor(() => expect(photos()).toHaveLength(2));
  expect(photos()[1]!.groupId).toBe("h");
});

test("an open note keeps both keys to its fields, and elsewhere its text is copied without empty signs", async () => {
  const user = await start(pair());
  const clipboard = copyOfIds("b");
  act(() => startEditing("a", "body"));
  const field = textField();
  await user.keyboard("text ");
  await user.keyboard("{Control>}b{/Control}");
  expect(field.value).toBe("text ****");
  const { notes: old } = state().board;
  const count = notes().length;
  expect(copyFrom(field.content)).toBeNull();
  pasteTo(clipboard, field.content);
  pasteTo(picture(), field.content);
  // The field has its own way to paste a text, and no use for a picture.
  expect(field.value).toBe("text **b**");
  await user.keyboard("{Control>}z{/Control}");
  expect(field.value).toBe("text ****");
  expect(notes()).toHaveLength(count);
  expect(state().board.notes.a).toMatchObject({ ...old.a, updatedAt: expect.any(Number) });
  const before = state().board;

  const copied = copyFrom(document.body)!;
  expect(copied.data["text/plain"]).toBe("a\ntext ");
  pasteTo(copied);
  expect(notes().at(-1)!.body).toBe("text ");
  // The open note is as it was, and the new one is selected.
  expect(state().board.notes.a).toEqual(before.notes.a);
  expect(state()).toMatchObject({ editing: null, selection: new Set([notes().at(-1)!.id, photos().at(-1)!.id]) });
});

test("a note that was deleted from a group comes back at its place after a paste into the group", async () => {
  let board = putNote(putNote(emptyBoard, note("in", 100, 100)), note("gone", 700, 100));
  board = createGroup(putNote(board, note("a", 100, 900)), "g", "Trip", ["in", "gone"]);
  await start(putNote(board, note("in2", 400, 100)));
  act(() => useApp.setState({ board: createGroup(state().board, "g", "Trip", ["in", "gone", "in2"]) }));
  act(() => select(["gone"]));
  act(deleteSelection);
  moveMouse(390, 200);
  pasteTo(copyOfIds("a"));
  expect(notes().at(-1)!.groupId).toBe("g");
  act(() => restore("gone"));
  expect(state().board.notes.gone).toMatchObject({ x: 700, y: 100, groupId: "g" });
});

test("a closed-in collapsed group that moves for a paste takes along what was deleted from it", async () => {
  let board = [note("in", 1000, 1000), note("gone", 1264, 1000), note("a", 9000, 9000)].reduce(putNote, emptyBoard);
  board = createGroup(board, "g", "Trip", ["in", "gone"]);
  await start(board);
  act(() => select(["gone"]));
  act(deleteSelection);
  // Notes all around the group.
  let closed = changeGroup(state().board, "g", { collapsed: true });
  for (const [x, y] of [[730, 1000], [1270, 1000], [1000, 740], [1000, 1230], [730, 740], [1270, 740], [730, 1230], [1270, 1230]]) {
    closed = putNote(closed, note(`${x} ${y}`, x!, y!));
  }
  act(() => useApp.setState({ board: closed }));
  moveMouse(1000 + 40, 980);
  pasteTo(copyOfIds("a"));
  const { x, y } = state().board.notes.in!;
  expect([x, y]).not.toEqual([1000, 1000]);
  act(() => restore("gone"));
  const { gone } = state().board.notes;
  expect([gone!.x - x, gone!.y - y]).toEqual([264, 0]);
  expect(gone!.groupId).toBe("g");
});
