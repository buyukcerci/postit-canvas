import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { App } from "../App";
import { useApp } from "../state/store";
import { fakeBackend } from "../test/backend";
import type { BoardFile } from "./boardFile";
import sample from "./sample-board.json";
import { openBoard } from "./session";

const board = sample as BoardFile;

async function start(loaded: BoardFile | null = board) {
  // The notes that were deleted in the sample must not be too old for the list.
  const now = Date.now();
  const recent = loaded && {
    ...loaded,
    deleted: loaded.deleted.map((entry) => ({ ...entry, deletedAt: now })),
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
  let choose = (_path: string | null) => {};
  backend.exportBoard = () => new Promise((done) => (choose = done));
  await openSettings();
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Export" });
  await user.click(button);
  expect(button.disabled).toBe(true);
  await act(async () => choose(null));
  expect(button.disabled).toBe(false);
});
