import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { App } from "../App";
import { fakeBackend } from "../test/backend";
import type { BoardFile } from "./boardFile";
import { openBoard } from "./session";

const file: BoardFile = {
  version: 3,
  groups: [],
  arrows: [],
  deleted: [],
  photos: [],
  deletedPhotos: [],
  notes: [
    { id: "a", x: 0, y: 0, title: "Kept", body: "text", tags: ["t"], groupId: null, createdAt: 1, updatedAt: 2 },
  ],
};

async function start(backend: ReturnType<typeof fakeBackend>) {
  render(<App />);
  await act(() => openBoard(backend));
}

test("saved notes appear and opening them does not write the file", async () => {
  const backend = fakeBackend({ status: "ready", board: file, notice: null });
  await start(backend);
  expect(screen.getByRole("heading", { name: "Kept" })).toBeTruthy();
  await act(() => backend.clickClose());
  expect(backend).toMatchObject({ closed: true, saves: 0 });
});

test("closing right after typing saves everything, even a tag that is not confirmed", async () => {
  const user = userEvent.setup();
  const backend = fakeBackend();
  await start(backend);
  await user.keyboard("n");
  await user.keyboard("Last words");
  await user.type(screen.getByLabelText("Add a tag"), "urgent");
  await act(() => backend.clickClose());
  expect(backend.closed).toBe(true);
  expect(backend.file?.notes).toMatchObject([{ title: "Last words", tags: ["urgent"] }]);
});

test("when saving fails the user sees it, and closing asks first", async () => {
  const user = userEvent.setup();
  const backend = fakeBackend();
  backend.problem = "the disk is full";
  await start(backend);
  await user.keyboard("n");
  await user.keyboard("Precious");

  await act(() => backend.clickClose());
  expect(backend.closed).toBe(false);
  expect(screen.getByRole("dialog", { name: "Changes are not saved" })).toBeTruthy();
  expect(screen.getByText("Not saved")).toBeTruthy();
  expect(screen.getAllByText(/the disk is full/).length).toBeGreaterThan(0);

  backend.problem = null;
  await user.click(screen.getByText("Save and close"));
  await waitFor(() => expect(backend.closed).toBe(true));
  expect(backend.file?.notes).toMatchObject([{ title: "Precious" }]);
});

test("a restored copy is announced and saved as the notes file", async () => {
  const user = userEvent.setup();
  const backend = fakeBackend({
    status: "ready",
    board: file,
    notice: { kind: "restored", copyFrom: 0, damagedFile: "C:\\data\\board-damaged.json" },
  });
  await start(backend);
  expect(screen.getByRole("alert").textContent).toContain("C:\\data\\board-damaged.json");
  await act(() => backend.clickClose());
  expect(backend.file).toEqual(file);
  await user.click(screen.getByText("OK"));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a file from a newer version is explained and nothing is saved", async () => {
  const backend = fakeBackend({ status: "newer", path: "C:\\data\\board.json" });
  await start(backend);
  expect(screen.getByRole("alert").textContent).toContain("newer version");
  expect(document.querySelector(".react-flow")).toBeNull();
  await act(() => backend.clickClose());
  expect(backend).toMatchObject({ closed: true, saves: 0 });
});

test("a file that could not be read can be tried again", async () => {
  const user = userEvent.setup();
  const backend = fakeBackend({ status: "unreadable", path: "p", message: "in use" });
  await start(backend);
  expect(screen.getByRole("alert").textContent).toContain("in use");
  backend.loaded = { status: "ready", board: file, notice: null };
  await user.click(screen.getByText("Try again"));
  expect(await screen.findByRole("heading", { name: "Kept" })).toBeTruthy();
});
