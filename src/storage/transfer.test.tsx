import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { App } from "../App";
import { addNote, undo, useApp, writeNote } from "../state/store";
import { fakeBackend } from "../test/backend";
import type { ChosenImport } from "./backend";
import { fromImport, toFile, type BoardFile } from "./boardFile";
import sample from "./sample-board.json";
import { openBoard } from "./session";

const board = sample as BoardFile;

async function start(loaded: BoardFile | null = board) {
  // The notes that were deleted in the sample must not be too old for the list.
  const now = Date.now();
  const recent = loaded && {
    ...loaded,
    deleted: loaded.deleted.map((entry) => ({ ...entry, deletedAt: now })),
    deletedPhotos: loaded.deletedPhotos.map((entry) => ({ ...entry, deletedAt: now })),
  };
  const user = userEvent.setup();
  const backend = fakeBackend({ status: "ready", board: recent, notice: null });
  render(<App />);
  await act(() => openBoard(backend));
  const openSettings = () => user.click(screen.getByRole("button", { name: "Settings" }));
  return { user, backend, openSettings, file: recent! };
}

const result = () => screen.getByRole("status", { name: "Export and import" }).textContent;

test("an export has everything in it and says where it is", async () => {
  const { user, backend, openSettings, file } = await start();
  await openSettings();
  await user.click(screen.getByRole("button", { name: "Export" }));
  expect(backend.exported).toEqual(file);
  expect(result()).toContain("C:\\backup\\notes.zip");
  // It is told once.
  await openSettings();
  expect(result()).toBe("");
});

test("an export has what was typed just before, even a tag that is not confirmed", async () => {
  const { user, backend, openSettings } = await start(null);
  await user.keyboard("n");
  await user.keyboard("Last words");
  await user.type(screen.getByLabelText("Add a tag"), "urgent");
  await openSettings();
  await user.click(screen.getByRole("button", { name: "Export" }));
  expect(backend.exported?.notes).toMatchObject([{ title: "Last words", tags: ["urgent"] }]);
});

test("an export that fails says why, and a cancelled one says nothing", async () => {
  const { user, backend, openSettings } = await start();
  await openSettings();
  backend.problem = "the disk is full";
  await user.click(screen.getByRole("button", { name: "Export" }));
  expect(result()).toContain("did not work");
  expect(result()).toContain("the disk is full");

  backend.problem = null;
  backend.exportPath = null;
  const before = useApp.getState().board;
  await user.click(screen.getByRole("button", { name: "Export" }));
  expect(result()).toBe("");
  expect(useApp.getState()).toMatchObject({ board: before, isTransferring: false });
});

test("only one file window can be open at a time", async () => {
  const { user, backend, openSettings } = await start();
  let choose = (_exported: null) => {};
  backend.exportBoard = () => new Promise((done) => (choose = done));
  await openSettings();
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Export" });
  await user.click(button);
  expect(button.disabled).toBe(true);
  await act(async () => choose(null));
  expect(button.disabled).toBe(false);
});

const SAVED_AT = Date.UTC(2026, 11, 1, 8, 15);
const other: BoardFile = {
  version: 3,
  notes: ["x", "y"].map((id, index) => ({
    ...{ id, x: 5000 + index * 300, y: 2000, title: `Imported ${id}`, body: "", tags: ["new"] },
    ...{ groupId: "plans", createdAt: 1, updatedAt: 1 },
  })),
  groups: [{ id: "plans", name: "Other plans", collapsed: false }],
  arrows: [
    { id: "xy", from: "x", to: "y", directed: true, fromSide: "top", toSide: "left" },
  ],
  deleted: [],
  photos: [],
  deletedPhotos: [],
};
const ready = (file: BoardFile): ChosenImport => ({
  ...{ name: "notes.zip", status: "ready", board: file, savedAt: SAVED_AT, missing: [] },
});
const question = () => screen.queryByRole("dialog", { name: "Import notes" });

/** Opens the settings and chooses the file. */
async function choose(app: Awaited<ReturnType<typeof start>>, chosen: ChosenImport | null) {
  app.backend.chosen = chosen;
  await app.openSettings();
  await app.user.click(screen.getByRole("button", { name: "Import" }));
}

test("before an import the user sees what is in the file, and Cancel changes nothing", async () => {
  const app = await start();
  const before = useApp.getState();
  await choose(app, ready(other));
  expect(question()?.textContent).toContain("notes.zip has 2 notes");
  expect(question()?.textContent).toContain(new Date(SAVED_AT).toLocaleString());
  expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
  await app.user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(question()).toBeNull();
  expect(useApp.getState().board).toBe(before.board);
  expect(useApp.getState().past).toBe(before.past);
  expect(app.backend.copies).toEqual([]);
});

test("Replace puts the file in the place of everything, and one Undo brings it back", async () => {
  const app = await start();
  act(() => writeNote("note-1", { title: "Changed just now" }));
  const before = useApp.getState().board;
  await choose(app, ready(other));
  await app.user.click(screen.getByRole("button", { name: "Replace" }));

  expect(question()).toBeNull();
  expect(toFile(useApp.getState().board)).toEqual(other);
  // The copy has what was there right before the import.
  expect(app.backend.copies).toEqual([toFile(before)]);
  expect(screen.getByRole("status", { name: "Last action" }).textContent).toContain("2 notes");
  act(undo);
  expect(useApp.getState().board).toEqual(before);
  await act(() => app.backend.clickClose());
  expect(app.backend.file).toEqual(toFile(before));
});

test("after Replace the imported notes are in view and saved", async () => {
  const app = await start();
  await choose(app, ready(other));
  await app.user.click(screen.getByRole("button", { name: "Replace" }));
  // The canvas moves there, and on the way only one of them may be in view.
  await vi.waitFor(() => {
    for (const name of ["Imported x", "Imported y"]) expect(screen.getByRole("heading", { name })).toBeTruthy();
  });
  await act(() => app.backend.clickClose());
  expect(app.backend.file).toEqual(other);
});

test("a note that was open does not take its place in the imported board", async () => {
  const app = await start(null);
  let id = "";
  act(() => void (id = addNote({ x: 0, y: 0 })));
  const file = { ...other, notes: other.notes.map((note, i) => (i ? note : { ...note, id })), arrows: [] };
  await choose(app, ready(file));
  await app.user.click(screen.getByRole("button", { name: "Replace" }));
  expect(useApp.getState()).toMatchObject({ editing: null, selection: new Set() });
  expect(toFile(useApp.getState().board)).toEqual(file);
});

test("without a copy of the present notes nothing is imported", async () => {
  const app = await start();
  const { board, past } = useApp.getState();
  await choose(app, ready(other));
  app.backend.copyProblem = "the disk is full";
  await app.user.click(screen.getByRole("button", { name: "Replace" }));
  expect(screen.getByRole("alert").textContent).toContain("the disk is full");
  expect(useApp.getState().board).toBe(board);
  expect(useApp.getState().past).toBe(past);

  app.backend.copyProblem = null;
  await app.user.click(screen.getByRole("button", { name: "Replace" }));
  expect(toFile(useApp.getState().board)).toEqual(other);
});

test("Cancel still counts while the copy is being written", async () => {
  const app = await start();
  const { board } = useApp.getState();
  await choose(app, ready(other));
  let finish = () => {};
  app.backend.keepCopy = () => new Promise((done) => (finish = done));
  await app.user.click(screen.getByRole("button", { name: "Replace" }));
  await app.user.click(screen.getByRole("button", { name: "Cancel" }));
  await act(async () => finish());
  expect(useApp.getState()).toMatchObject({ board, isTransferring: false });
});

test.each([
  [{ status: "damaged" }, "damaged"],
  [{ status: "newer" }, "newer version"],
  [{ status: "foreign" }, "not a file with notes"],
  [{ status: "tooLarge" }, "too large"],
  [{ status: "unreadable", message: "in use" }, "in use"],
] as const)("a file that cannot be imported is explained: %o", async (problem, text) => {
  const app = await start();
  const { board } = useApp.getState();
  await choose(app, { name: "odd.zip", ...problem });
  expect(question()).toBeNull();
  expect(result()).toContain("odd.zip");
  expect(result()).toContain(text);
  expect(useApp.getState().board).toBe(board);
});

test("a cancelled file window changes nothing, and the older copies have a button", async () => {
  const app = await start();
  await choose(app, null);
  expect(question()).toBeNull();
  expect(result()).toBe("");
  expect(app.backend.startedAtCopies).toBe(false);

  app.backend.chosen = ready(other);
  await app.user.click(screen.getByRole("button", { name: "Import an older copy" }));
  expect(app.backend.startedAtCopies).toBe(true);
  expect(question()).toBeTruthy();
});

test("notes that expired since the file was saved do not come back to Recently deleted", async () => {
  const app = await start(null);
  const deleted = [1, Date.now()].map((deletedAt, index) => ({
    ...{ note: { ...other.notes[0]!, id: `gone-${index}` }, deletedAt, arrows: [] },
  }));
  await choose(app, ready({ ...other, deleted }));
  await app.user.click(screen.getByRole("button", { name: "Replace" }));
  expect(Object.keys(useApp.getState().board.deleted)).toEqual(["gone-1"]);
});

test("a second arrow between two notes is left out", () => {
  const arrow = other.arrows[0]!;
  const arrows = [arrow, { ...arrow, id: "yx", from: "y", to: "x" }, { ...arrow, id: "xx", to: "x" }];
  expect(toFile(fromImport({ ...other, arrows })).arrows).toEqual([arrow]);
});

test("when the notes could not be opened there is no way to import", async () => {
  const backend = fakeBackend({ status: "unreadable", path: "p", message: "in use" });
  render(<App />);
  await act(() => openBoard(backend));
  expect(screen.queryByRole("button", { name: /Settings|Import/, hidden: true })).toBeNull();
});

test("Add keeps the canvas, selects what is new and says how much that is", async () => {
  const app = await start();
  const before = useApp.getState().board;
  const file = toFile(before);
  const changed = file.notes.map((note) => (note.id === "note-2" ? { ...note, body: "older text" } : note));
  await choose(app, ready({ ...file, notes: [...changed, ...other.notes], groups: [...file.groups, ...other.groups] }));
  await app.user.click(screen.getByRole("button", { name: "Add" }));

  const { board, selection, past } = useApp.getState();
  expect(app.backend.copies).toEqual([file]);
  expect(board.notes).toMatchObject(before.notes);
  expect(selection.size).toBe(3);
  expect(Object.values(board.notes).filter((note) => note.body === "older text")).toHaveLength(1);
  const toast = () => screen.getByRole("status", { name: "Last action" }).textContent;
  expect(toast()).toContain("3 notes added, 3 already there.");
  await vi.waitFor(() => expect(screen.getByRole("heading", { name: "Imported x" })).toBeTruthy());

  // The same file again adds nothing, so there is no step to undo.
  await app.user.click(screen.getByRole("button", { name: "Settings" }));
  await app.user.click(screen.getByRole("button", { name: "Import" }));
  await app.user.click(screen.getByRole("button", { name: "Add" }));
  expect(toast()).toBe("0 notes added, 6 already there.");
  expect(useApp.getState()).toMatchObject({ board, past });

  act(undo);
  expect(useApp.getState().board).toEqual(before);
});

test("notes added to a collapsed group can be seen", async () => {
  const app = await start();
  const file = toFile(useApp.getState().board);
  const late = { ...file.notes[0]!, id: "late", title: "Late", x: 200 };
  await choose(app, ready({ ...file, notes: [...file.notes, late] }));
  await app.user.click(screen.getByRole("button", { name: "Add" }));
  expect(useApp.getState().board.groups["group-1"]!.collapsed).toBe(false);
  expect([...useApp.getState().selection]).toEqual(["late"]);
  await vi.waitFor(() => expect(screen.getByRole("heading", { name: "Late" })).toBeTruthy());
});

test("Add does nothing either without a copy", async () => {
  const app = await start();
  const { board } = useApp.getState();
  await choose(app, ready(other));
  app.backend.copyProblem = "the disk is full";
  await app.user.click(screen.getByRole("button", { name: "Add" }));
  expect(screen.getByRole("alert").textContent).toContain("the disk is full");
  expect(useApp.getState().board).toBe(board);
});

const pictured: BoardFile = {
  ...{ ...other, notes: [other.notes[0]!], arrows: [] },
  photos: ["here", "lost"].map((id, index) => ({
    ...{ id, x: 6000 + index * 300, y: 2000, width: 240, file: `${id}.jpg`, pixelWidth: 4, pixelHeight: 3 },
    ...{ title: "", groupId: null, noteId: null, createdAt: 1 },
  })),
};
const lastAction = () => screen.getByRole("status", { name: "Last action" }).textContent;

test.each([
  ["Add", "1 note and 2 photos added, 0 already there."],
  ["Replace", "Your notes are replaced with 1 note and 2 photos from the file."],
])("%s says which photos have no picture, before and after", async (how, text) => {
  const app = await start(null);
  await choose(app, { ...ready(pictured), missing: ["lost.jpg"] } as ChosenImport);
  expect(question()?.textContent).toContain("notes.zip has 1 note and 2 photos");
  expect(question()?.textContent).toContain("picture files of 1 photo are not there");
  app.backend.missing = ["lost.jpg"];
  await app.user.click(screen.getByRole("button", { name: how }));
  expect(lastAction()).toContain(text);
  expect(lastAction()).toContain("1 photo is an empty frame, because its picture file is missing.");
  expect(Object.keys(useApp.getState().board.photos)).toEqual(["here", "lost"]);
});

test("when the photos cannot be stored nothing is imported", async () => {
  const app = await start();
  const { board } = useApp.getState();
  await choose(app, ready(pictured));
  app.backend.photoProblem = "the disk is full";
  await app.user.click(screen.getByRole("button", { name: "Add" }));
  expect(screen.getByRole("alert").textContent).toContain("the photos could not be stored");
  expect(screen.getByRole("alert").textContent).toContain("the disk is full");
  expect(useApp.getState().board).toBe(board);
});

test("an export says how many photos have no picture in it", async () => {
  const app = await start();
  app.backend.missing = [board.photos[0]!.file];
  await app.openSettings();
  await app.user.click(screen.getByRole("button", { name: "Export" }));
  // One on the canvas and one in Recently deleted have the same picture.
  expect(result()).toContain("without 2 photos whose picture file is missing or damaged");
});
