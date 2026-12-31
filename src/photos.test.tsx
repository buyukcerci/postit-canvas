import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { createNote, putNote } from "./board/board";
import { rectOf } from "./board/cards";
import { changeGroup, createGroup, groupFrames } from "./board/groups";
import { createPhoto, putPhoto, stick } from "./board/photos";
import { emptyBoard, type Board } from "./board/types";
import { createNodeBuilder } from "./canvas/nodes";
import { deleteSelection, nudge, select, undo, useApp } from "./state/store";
import { addFiles } from "./storage/photos";
import { openBoard } from "./storage/session";
import { fakeBackend } from "./test/backend";
import { textField } from "./test/textField";
import { drag } from "./test/drag";

const board = () => useApp.getState().board;
const photos = () => Object.values(board().photos);
const nodeOf = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const canvas = () => document.querySelector(".canvas")!;
const toast = () => screen.getByRole("status", { name: "Last action" }).textContent;
const file = (name: string) => new File(["x"], name);
const photo = (id: string, x: number, y: number) =>
  createPhoto(id, { x, y }, { file: `${id}.jpg`, pixelWidth: 400, pixelHeight: 300 }, 1);

let backend: ReturnType<typeof fakeBackend>;
async function start(content: Board = emptyBoard) {
  backend = fakeBackend();
  render(<App />);
  await act(() => openBoard(backend));
  act(() => useApp.setState({ board: content }));
  return userEvent.setup();
}

function dropFiles(files: File[], at: { x: number; y: number }, target: Element = canvas()) {
  const event = createEvent.drop(target, { dataTransfer: { files, types: ["Files"], dropEffect: "" } });
  Object.defineProperties(event, { clientX: { value: at.x }, clientY: { value: at.y } });
  fireEvent(target, event);
  return event;
}

function paste(target: Element, files: File[]) {
  const event = createEvent.paste(target, { clipboardData: { files, getData: () => "" } });
  fireEvent(target, event);
  return event;
}

const note = (id: string, x: number, y: number) => ({ ...createNote(id, { x, y }, 1), title: id });
/** Note "n" with photo "on", and the photo "free". */
let sample: Board;
beforeEach(() => {
  sample = putNote(emptyBoard, note("n", 100, 100));
  sample = stick(putPhoto(sample, photo("on", 150, 160)), "on", "n");
  sample = putPhoto(sample, photo("free", 700, 100));
});

test("pictures land where they are dropped, in one step, and lie beside each other", async () => {
  await start();
  dropFiles(["a.jpg", "b.jpg", "c.jpg"].map(file), { x: 500, y: 300 });
  await waitFor(() => expect(photos()).toHaveLength(3));
  const [first] = photos();
  expect(first).toMatchObject({ file: "a.jpg", x: 380, width: 240, noteId: null });
  expect(new Set(photos().map(({ x, y }) => `${x} ${y}`)).size).toBe(3);
  expect(useApp.getState().selection.size).toBe(3);
  expect(toast()).toContain("3 photos added.");
  act(undo);
  expect(photos()).toEqual([]);
});

test("pictures dropped on a collapsed group are in it, and the message says where they went", async () => {
  const inGroup = createGroup(putNote(emptyBoard, note("n", 400, 200)), "g", "Trip", ["n"]);
  await start(changeGroup(inGroup, "g", { collapsed: true }));
  const box = groupFrames(board()).get("g")!;
  const at = { x: box.x + 30, y: box.y + 20 };
  dropFiles([file("a.jpg")], at);
  await waitFor(() => expect(photos()).toMatchObject([{ groupId: "g" }]));
  await waitFor(() => expect(toast()).toMatch(/^1 photo added to Trip\./));
  expect([...useApp.getState().selection]).toEqual(["g"]);
  fireEvent.click(within(screen.getByRole("status", { name: "Last action" })).getByRole("button", { name: "Undo" }));
  expect(photos()).toEqual([]);

  backend.pictures = { "letter.pdf": { status: "foreign" } };
  dropFiles(["b.jpg", "letter.pdf", "c.jpg"].map(file), at);
  await waitFor(() => expect(photos()).toHaveLength(2));
  expect(photos()).toMatchObject([{ groupId: "g" }, { groupId: "g" }]);
  await waitFor(() => expect(toast()).toMatch(/^2 photos added to Trip\. Not a .*: letter\.pdf\./));
  expect([...useApp.getState().selection]).toEqual(["g"]);

  // An open group shows them itself.
  act(() => useApp.setState({ board: changeGroup(board(), "g", { collapsed: false }) }));
  dropFiles([file("d.jpg")], at);
  await waitFor(() => expect(photos()).toHaveLength(3));
  await waitFor(() => expect(toast()).toBe(""));
  expect([...useApp.getState().selection]).toEqual([photos()[2]!.id]);
});

test("the good files are added and the message names the others", async () => {
  await start();
  backend.pictures = {
    "letter.pdf": { status: "foreign" },
    "half.jpg": { status: "damaged" },
    "film.gif": { status: "tooLarge" },
  };
  await act(() => addFiles(["a.jpg", "letter.pdf", "half.jpg", "film.gif"].map(file), { x: 0, y: 0 }).then(() => {}));
  expect(photos()).toHaveLength(1);
  expect(toast()).toContain("1 photo added.");
  expect(toast()).toContain("Not a JPG, PNG, WebP or GIF picture: letter.pdf.");
  expect(toast()).toContain("Damaged: half.jpg.");
  expect(toast()).toContain("Too large: film.gif.");

  const before = useApp.getState();
  await act(() => addFiles([file("letter.pdf")], { x: 0, y: 0 }).then(() => {}));
  expect(toast()).toBe("Nothing was added. Not a JPG, PNG, WebP or GIF picture: letter.pdf.");
  expect(useApp.getState()).toMatchObject({ board: before.board, past: before.past });
});

test("a picture that cannot be stored says why and adds nothing", async () => {
  await start();
  backend.photoProblem = "the disk is full";
  await act(() => addFiles([file("a.jpg")], { x: 0, y: 0 }).then(() => {}));
  expect(photos()).toEqual([]);
  expect(toast()).toContain("the disk is full: a.jpg");
});

test("Ctrl+V adds pictures, but in a text field it stays pasting", async () => {
  const user = await start(sample);
  expect(paste(document.body, [file("a.png")]).defaultPrevented).toBe(true);
  await waitFor(() => expect(photos()).toHaveLength(3));
  expect(paste(document.body, []).defaultPrevented).toBe(false);

  expect(paste(screen.getByLabelText("Search titles"), [file("b.png")]).defaultPrevented).toBe(false);
  await user.keyboard("n");
  expect(paste(screen.getByLabelText("Title"), [file("b.png")]).defaultPrevented).toBe(false);
  await user.keyboard("{Escape}?");
  expect(paste(document.body, [file("b.png")]).defaultPrevented).toBe(false);
  expect(photos()).toHaveLength(3);
});

test("the button beside New note chooses files", async () => {
  const user = await start();
  const button = screen.getByRole("button", { name: "Add photos" });
  expect(screen.getByText("+ New note").nextElementSibling).toBe(button);
  const input = screen.getByLabelText<HTMLInputElement>("Picture files");
  await user.upload(input, [new File(["x"], "a.jpg", { type: "image/jpeg" }), new File(["x"], "b.webp", { type: "image/webp" })]);
  await waitFor(() => expect(photos()).toHaveLength(2));
});

test("a file dropped on a note sticks to it, also while the note is written", async () => {
  await start(putNote(emptyBoard, note("n", 100, 100)));
  fireEvent.doubleClick(nodeOf("n").querySelector(".note-body")!);
  dropFiles([file("a.jpg")], { x: 200, y: 200 }, textField().content);
  await waitFor(() => expect(photos()).toHaveLength(1));
  expect(photos()[0]!.noteId).toBe("n");
  expect(rectOf(board(), photos()[0]!.id)).toMatchObject({ x: 80 });
});

test("a double-click shows the photo large, and Esc or a click closes it", async () => {
  await start(sample);
  fireEvent.doubleClick(nodeOf("free").querySelector(".photo-picture")!);
  const large = () => document.querySelector<HTMLDialogElement>(".large-photo")!;
  expect(large().open).toBe(true);
  expect(large().querySelector('img[src="photo:full/free.jpg"]')).toBeTruthy();
  fireEvent.click(large().querySelector("img")!);
  expect(large().open).toBe(false);
});

test("only the small version is loaded for the canvas, and a missing picture is an empty frame", async () => {
  await start(sample);
  const picture = () => nodeOf("free").querySelector("img")!;
  expect(picture().getAttribute("src")).toBe("photo:small/free.jpg");
  backend.makePreview = async () => "photo:made";
  fireEvent.error(picture());
  await waitFor(() => expect(picture().getAttribute("src")).toBe("photo:made"));
  fireEvent.error(picture());
  await waitFor(() => expect(nodeOf("free").textContent).toContain("Picture missing"));

  // An import may bring it.
  act(() => useApp.setState((state) => ({ pictureRound: state.pictureRound + 1 })));
  expect(picture().getAttribute("src")).toBe("photo:small/free.jpg");
});

test("one pull at the corner is one step, however long it takes", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    await start(sample);
    act(() => select(["free"]));
    const corner = nodeOf("free").querySelector(".photo-corner")!;
    corner.setPointerCapture = () => {};
    const steps = useApp.getState().past.length;
    // Every element is 1200 x 800 here, so the hold is far from the corner and stays there.
    fireEvent.pointerDown(corner, { button: 0, clientX: 940, clientY: 319 });
    for (const x of [960, 1000, 1100]) {
      vi.setSystemTime(Date.now() + 60_000);
      fireEvent.pointerMove(corner, { clientX: x, clientY: 319 });
    }
    fireEvent.pointerUp(corner);
    expect(board().photos.free!.width).toBeGreaterThan(240);
    expect(useApp.getState().past).toHaveLength(steps + 1);
    act(undo);
    expect(board().photos.free!.width).toBe(240);
  } finally {
    vi.useRealTimers();
  }
});

test("a deleted photo is in the list with its picture and can be put back", async () => {
  const user = await start(sample);
  act(() => {
    select(["free"]);
    deleteSelection();
  });
  expect(toast()).toContain("Photo deleted");
  const list = document.querySelector<HTMLDetailsElement>(".recently-deleted")!;
  list.open = true;
  fireEvent(list, new Event("toggle"));
  expect(list.querySelector(".row-photo img")).toBeTruthy();
  expect(list.textContent).toContain("30 days left, photo");
  await user.click(screen.getByRole("button", { name: "Restore Untitled photo", hidden: true }));
  expect(board().photos.free).toBeTruthy();
  expect(board().deletedPhotos).toEqual({});
});

test("a note with photos is one entry in the list", async () => {
  await start(sample);
  act(() => {
    select(["n"]);
    deleteSelection();
  });
  expect(toast()).toContain("1 note and 1 photo deleted");
  const rows = document.querySelectorAll(".recently-deleted .row");
  expect(rows).toHaveLength(1);
  expect(rows[0]!.textContent).toContain("with 1 photo");
});

test("a photo lies above its note, and makes way while the note is written", async () => {
  await start(sample);
  const nodes = [...document.querySelectorAll<HTMLElement>(".react-flow__node")];
  expect(nodes.indexOf(nodeOf("on"))).toBe(nodes.indexOf(nodeOf("n")) + 1);
  fireEvent.doubleClick(nodeOf("n").querySelector(".note-body")!);
  expect(nodeOf("on").classList).toContain("is-aside");
  expect(nodeOf("on").style.pointerEvents).toBe("none");
  expect(nodeOf("on").style.zIndex).toBe(nodeOf("n").style.zIndex);
});

test("a photo dragged onto a note sticks there, goes along with it and can be pulled off", async () => {
  await start(sample);
  drag(nodeOf("free"), { x: 750, y: 150 }, { x: 250, y: 200 });
  const free = () => board().photos.free!;
  expect(free().noteId).toBe("n");
  expect(toast()).toContain("Sticks to n");
  const { x, y } = rectOf(board(), "free")!;

  drag(nodeOf("n"), { x: 110, y: 110 }, { x: 160, y: 190 });
  const moved = rectOf(board(), "free")!;
  const { x: noteX, y: noteY } = board().notes.n!;
  expect([moved.x - x, moved.y - y]).toEqual([noteX - 100, noteY - 100]);
  expect(noteX).toBeGreaterThan(120);

  const steps = useApp.getState().past.length;
  drag(nodeOf("free"), { x: 250, y: 200 }, { x: 900, y: 600 });
  expect(free().noteId).toBeNull();
  expect(useApp.getState().past).toHaveLength(steps + 1);
  act(undo);
  expect(free().noteId).toBe("n");
});

test("a photo that is dragged together with its note keeps sticking to it", async () => {
  await start(putNote(sample, note("other", 100, 500)));
  act(() => select(["n", "on"]));
  drag(nodeOf("n"), { x: 110, y: 110 }, { x: 110, y: 500 });
  expect(board().photos.on).toBe(sample.photos.on);
});

test("a photo dropped on a note in a group is in that group, and pulled out it is in none", async () => {
  await start(createGroup(sample, "g", "Trip", ["n"]));
  drag(nodeOf("free"), { x: 750, y: 150 }, { x: 250, y: 200 });
  expect(board().photos.free).toMatchObject({ noteId: "n", groupId: null });
  act(() => useApp.setState({ board: changeGroup(board(), "g", { collapsed: true }) }));
  expect(nodeOf("free")).toBeNull();
  act(undo);
  drag(nodeOf("on"), { x: 200, y: 200 }, { x: 700, y: 600 });
  expect(board().photos.on).toMatchObject({ noteId: null, groupId: null });
});

test("a title is written on the border, and search finds it", async () => {
  const user = await start(sample);
  act(() => select(["free"]));
  await user.keyboard("{Enter}");
  await user.keyboard("Çiçek{Enter}");
  expect(board().photos.free!.title).toBe("Çiçek");
  expect(nodeOf("free").textContent).toContain("Çiçek");

  // The photo without a title is not among the results, with or without a search.
  const rows = () => [...document.querySelectorAll(".search .row-text")].map((row) => row.textContent);
  expect(rows()).toEqual(["ÇiçekPhoto", "n"]);
  await user.type(screen.getByLabelText("Search titles"), "cicek{Enter}");
  expect(rows()).toEqual(["ÇiçekPhoto"]);
  expect([...useApp.getState().selection]).toEqual(["free"]);
});

test("a double-click on the border opens the title, and V shows the photo large", async () => {
  const user = await start(sample);
  fireEvent.doubleClick(nodeOf("free").querySelector("figcaption")!);
  expect(screen.getByLabelText("Title of the photo")).toBeTruthy();
  await user.keyboard("van{Escape}v");
  expect(board().photos.free!.title).toBe("van");
  expect(useApp.getState().largePhoto).toBe("free");
});

test("a photo in a collapsed group is found and shown", async () => {
  const titled = putPhoto(sample, { ...sample.photos.on!, title: "Beach" });
  await start(changeGroup(createGroup(titled, "g", "Trip", ["n", "free"]), "g", { collapsed: true }));
  expect(document.querySelector(".group-count")!.textContent).toBe("1 note, 2 photos");
  fireEvent.click(screen.getByRole("button", { name: /Beach/ }));
  expect(board().groups.g!.collapsed).toBe(false);
  expect(nodeOf("on")).toBeTruthy();
});

test("the commands for groups work on photos, and one on a note acts for the note", async () => {
  const user = await start(sample);
  act(() => select(["on"]));
  expect(screen.getByRole("toolbar", { name: "Selection" }).textContent).toContain("1 photo");
  await user.keyboard("{Control>}g{/Control}{Escape}");
  expect(board().notes.n!.groupId).toBeTruthy();
  act(() => select(["free", "on", "n"]));
  expect(screen.getByRole("toolbar", { name: "Selection" }).textContent).toContain("1 note, 2 photos");
  await user.keyboard("{Control>}{Shift>}g{/Shift}{/Control}");
  expect(board().groups).toEqual({});
});

test("photos are connected like notes, and the arrow follows the size", async () => {
  const user = await start(sample);
  act(() => select(["free", "n"]));
  await user.keyboard("l");
  expect(screen.getByRole("toolbar", { name: "Selection" }).textContent).toContain(
    "Arrow from Untitled photo to n",
  );
  const line = () => document.querySelector(".arrow-line")!.getAttribute("d");
  const before = line();
  act(() => useApp.setState({ board: putPhoto(board(), { ...board().photos.free!, width: 500 }) }));
  expect(line()).not.toBe(before);
});

test("the note that a dragged photo would stick to is marked", async () => {
  await start(sample);
  const buildNodes = createNodeBuilder();
  const targets = (x: number) => {
    const dragged = new Map([["free", { x, y: 100 }]]);
    const nodes = buildNodes({ board: sample, selection: new Set(), editing: null, dragged });
    return nodes.filter(({ type, data }) => type === "note" && "isTarget" in data && data.isTarget);
  };
  expect(targets(200).map(({ id }) => id)).toEqual(["n"]);
  expect(targets(700)).toEqual([]);
});

test("deleting the note takes its photo along, and both come back in one step", async () => {
  const user = await start(sample);
  act(() => {
    select(["n"]);
    deleteSelection();
  });
  expect(Object.keys(board().photos)).toEqual(["free"]);
  await user.click(screen.getByRole("button", { name: "Restore n", hidden: true }));
  expect(board().photos.on).toEqual(sample.photos.on);
  act(undo);
  expect(Object.keys(board().photos)).toEqual(["free"]);
});

test("a checklist beside a photo is ticked and the text is written as before", async () => {
  const listed = putNote(sample, { ...sample.notes.n!, body: "- [ ] süt" });
  const user = await start(listed);
  fireEvent.click(screen.getByRole("checkbox", { name: "süt" }));
  expect(board().notes.n!.body).toBe("- [x] süt");
  fireEvent.doubleClick(nodeOf("n").querySelector(".note-body")!);
  await user.keyboard("{End}!{Escape}");
  expect(board().notes.n!.body).toBe("- [x] süt!");
  expect(board().photos.on).toBe(sample.photos.on);
});

test("arrow keys move a photo on its note, and off it when it no longer touches it", async () => {
  await start(sample);
  act(() => nudge(new Map([["on", { x: 160, y: 160 }]])));
  expect(board().photos.on!.noteId).toBe("n");
  act(() => nudge(new Map([["on", { x: 345, y: 160 }]])));
  expect(board().photos.on).toMatchObject({ x: 345, y: 160, noteId: null });
});

/** Drags a group by its name, and tells which notes were marked before the mouse was let go. */
function dragGroup(id: string, way: { x: number; y: number }): number {
  let marked = -1;
  const look = () => (marked = document.querySelectorAll(".note.is-target").length);
  window.addEventListener("mouseup", look, { capture: true, once: true });
  // The first five pixels only start the drag.
  drag(nodeOf(id).querySelector("h3")!, { x: 10, y: 10 }, { x: 15 + way.x, y: 10 + way.y });
  return marked;
}

test.each([
  ["a collapsed group", ["free", "m"], true],
  ["an open group", ["free", "m"], false],
  ["a collapsed group of one photo", ["free"], true],
  ["an open group of one photo", ["free"], false],
])("%s that is dragged over a note keeps its photo", async (_, members, collapsed) => {
  const content = createGroup(putNote(sample, note("m", 700, 900)), "g", "Trip", members);
  await start(changeGroup(content, "g", { collapsed }));
  const { x, y } = rectOf(board(), "free")!;
  // The photo ends at 160, 120 and so on note "n".
  expect(dragGroup("g", { x: 160 - x, y: 120 - y })).toBe(0);
  const after = rectOf(board(), "free")!;
  expect(after.x).toBeLessThan(200);
  expect(board().photos.free).toMatchObject({ noteId: null, groupId: "g" });
  expect(board().groups.g).toMatchObject({ name: "Trip", collapsed });
  expect(document.querySelector(".toast")).toBeNull();
});

test("dragged together with a group, a photo outside of it sticks and the one in it stays", async () => {
  let content = createGroup(putPhoto(sample, photo("in", 700, 500)), "g", "Trip", ["in"]);
  content = putNote(content, note("m", 100, 500));
  await start(content);
  act(() => select(["g", "free"]));
  expect(dragGroup("g", { x: -560, y: 0 })).toBe(1);
  expect(board().photos.free!.noteId).toBe("n");
  expect(board().photos.in).toMatchObject({ noteId: null, groupId: "g" });
});

test("a photo that is dragged out of a group onto a note sticks to it", async () => {
  await start(createGroup(putNote(sample, note("m", 700, 900)), "g", "Trip", ["free", "m"]));
  const { x, y } = rectOf(board(), "free")!;
  drag(nodeOf("free"), { x: 750, y: 150 }, { x: 915 - x, y: 270 - y });
  expect(board().photos.free).toMatchObject({ noteId: "n", groupId: null });
});
