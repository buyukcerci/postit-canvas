import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { App } from "../App";
import { useApp } from "../state/store";
import { fakeBackend } from "../test/backend";
import type { AddedPhoto } from "./backend";
import { addFiles } from "./photos";
import { openBoard } from "./session";

/** The app with files that are only added when the test says so. */
async function start({ closeToTray = false } = {}) {
  const user = userEvent.setup();
  const backend = fakeBackend();
  backend.hasTray = true;
  backend.settings = { look: null, closeToTray, trayExplained: true };
  const waiting: ((added: AddedPhoto) => void)[] = [];
  backend.addPhoto = () => new Promise((done) => waiting.push(done));
  const show = vi.spyOn(backend, "show");
  render(<App />);
  await act(() => openBoard(backend));
  /** The next file is a picture, or not. */
  const finish = (added: AddedPhoto = { status: "ready", file: "a.jpg", pixelWidth: 4, pixelHeight: 3 }) =>
    act(async () => {
      waiting.shift()!(added);
      await new Promise((done) => setTimeout(done, 5));
    });
  return { user, backend, show, finish };
}

const drop = (...names: string[]) =>
  act(async () => void addFiles(names.map((name) => new File(["x"], name)), { x: 0, y: 0 }));
const dialog = () => screen.queryByRole("dialog", { name: "Photos are being added" });
const answer = (name: string) => within(dialog()!).getByRole("button", { name });
const saved = (backend: ReturnType<typeof fakeBackend>) => backend.file?.photos.length ?? 0;

test.each(["clickQuit", "clickClose"] as const)("%s finishes adding the photos first", async (leave) => {
  const { backend, show, finish } = await start();
  await drop("a.jpg", "b.jpg");
  await drop("c.jpg");
  await act(() => backend[leave]());
  expect(dialog()?.textContent).toContain("still being added");
  // The app takes a page that does not answer for dead, and each click asks again.
  expect(show).toHaveBeenCalledTimes(1);
  await act(() => backend[leave]());
  expect(show).toHaveBeenCalledTimes(2);

  await finish();
  await finish();
  expect(backend.closed).toBe(false);
  await finish();
  expect(saved(backend)).toBe(3);
  expect(backend.closed).toBe(true);
});

test("adding may take longer than a save, and the user can always get out", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true });
  try {
    const { user, backend, finish } = await start();
    await drop("a.jpg");
    await act(() => backend.clickQuit());
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(backend.closed).toBe(false);
    expect(dialog()).not.toBeNull();
    await user.click(answer("Close without them"));
    expect(backend.closed).toBe(true);
    // The other tests share the queue.
    await finish();
  } finally {
    vi.useRealTimers();
  }
});

test("the user can stay, and then the end of adding ends nothing", async () => {
  const { user, backend, finish } = await start();
  await drop("a.jpg");
  await act(() => backend.clickQuit());
  await user.click(answer("Keep open"));
  expect(dialog()).toBeNull();
  await finish();
  expect(Object.values(useApp.getState().board.photos)).toHaveLength(1);
  expect(backend.closed).toBe(false);
  await act(() => backend.clickQuit());
  expect(backend.closed).toBe(true);
});

test("a photo that could not be added is named before the app ends", async () => {
  const { user, backend, finish } = await start();
  await drop("a.jpg", "half.jpg");
  await act(() => backend.clickQuit());
  await finish();
  await finish({ status: "damaged" });
  expect(backend.closed).toBe(false);
  expect(dialog()?.textContent).toContain("Damaged: half.jpg.");
  await user.click(answer("Close"));
  expect(saved(backend)).toBe(1);
  expect(backend.closed).toBe(true);
});

test("asked again with the names in view, the app ends", async () => {
  const { backend, finish } = await start();
  await drop("half.jpg");
  await act(() => backend.clickQuit());
  await finish({ status: "damaged" });
  await act(() => backend.clickQuit());
  expect(backend.closed).toBe(true);
});

test("when the save fails after the photos, the question comes as always", async () => {
  const { backend, finish } = await start();
  await drop("a.jpg");
  await act(() => backend.clickQuit());
  backend.problem = "the disk is full";
  await finish();
  expect(backend.closed).toBe(false);
  expect(useApp.getState().askBeforeClosing).toBe("quit");
  expect(dialog()).toBeNull();
});

test("in the tray adding goes on, and what went wrong is still there for the user", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  try {
    const { backend, finish } = await start({ closeToTray: true });
    await drop("a.jpg", "half.jpg");
    await act(() => backend.clickClose());
    expect(backend).toMatchObject({ hidden: true, closed: false });
    expect(dialog()).toBeNull();
    await finish();
    await finish({ status: "damaged" });
    expect(Object.values(useApp.getState().board.photos)).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(useApp.getState().toast?.text).toContain("half.jpg");
    // Back in the window it goes away like every message.
    act(() => void window.dispatchEvent(new Event("focus")));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(useApp.getState().toast).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
