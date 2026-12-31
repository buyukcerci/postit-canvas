import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { App } from "../App";
import { useApp } from "../state/store";
import { fakeBackend } from "../test/backend";
import { changeSettings, openBoard } from "./session";

async function start({ trayExplained = true, closeToTray = true, hasTray = true } = {}) {
  const user = userEvent.setup();
  const backend = fakeBackend();
  backend.hasTray = hasTray;
  backend.settings = { look: null, closeToTray, trayExplained };
  render(<App />);
  await act(() => openBoard(backend));
  return { user, backend };
}

const explanation = () => screen.queryByRole("dialog", { name: "The app keeps running" });

test("the close button saves and hides the window, and quitting ends the app", async () => {
  const { user, backend } = await start();
  await user.keyboard("n");
  await user.keyboard("Still here");
  await act(() => backend.clickClose());
  expect(backend).toMatchObject({ hidden: true, closed: false });
  expect(backend.file?.notes).toMatchObject([{ title: "Still here" }]);
  expect(explanation()).toBeNull();

  await act(() => backend.clickQuit());
  expect(backend.closed).toBe(true);
});

test("a user who comes back from the tray goes on writing in the open note", async () => {
  const { user, backend } = await start();
  await user.keyboard("n");
  await user.keyboard("Half a sentencee");
  await act(() => backend.clickClose());
  expect(backend.hidden).toBe(true);
  backend.hidden = false;
  await user.keyboard("{Backspace} now");
  const notes = Object.values(useApp.getState().board.notes);
  expect(notes).toMatchObject([{ title: "Half a sentence now" }]);
});

test("while a note is open, keys that miss it do nothing to the canvas", async () => {
  const { user } = await start();
  await user.keyboard("n");
  await user.keyboard("Open");
  await user.click(screen.getByRole("button", { name: "Switch to the dark look" }));
  await user.keyboard("n{Backspace}{Delete}");
  const { board, editing } = useApp.getState();
  expect(Object.values(board.notes)).toMatchObject([{ title: "Open" }]);
  expect(editing).not.toBeNull();
});

test("the first time the user is told that the app keeps running, and only then", async () => {
  const { user, backend } = await start({ trayExplained: false });
  await act(() => backend.clickClose());
  expect(explanation()?.textContent).toContain("Quit");
  expect(backend).toMatchObject({ hidden: false, closed: false });

  await user.click(screen.getByText("Got it"));
  expect(backend).toMatchObject({ hidden: true, closed: false });
  expect(backend.settings.trayExplained).toBe(true);

  backend.hidden = false;
  await act(() => backend.clickClose());
  expect(backend.hidden).toBe(true);
  expect(explanation()).toBeNull();
});

test("the user can quit right from the explanation", async () => {
  const { user, backend } = await start({ trayExplained: false });
  await act(() => backend.clickClose());
  await user.click(screen.getByText("Quit now"));
  expect(backend).toMatchObject({ hidden: false, closed: true });
});

test("a setting makes the close button end the app", async () => {
  const { user, backend } = await start({ trayExplained: false });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("checkbox", { name: /system tray/ }));
  expect(backend.settings.closeToTray).toBe(false);
  await act(() => backend.clickClose());
  expect(backend).toMatchObject({ hidden: false, closed: true });
});

test("the look in the settings can go back to that of the system", async () => {
  const { user, backend } = await start();
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const look = screen.getByRole("combobox", { name: "Look" });
  await user.click(look);
  await user.click(screen.getByRole("option", { name: "Dark" }));
  expect(document.documentElement.dataset.look).toBe("dark");
  await user.click(look);
  await user.click(screen.getByRole("option", { name: "Same as the system" }));
  expect(document.documentElement.dataset.look).toBeUndefined();
  expect(backend.settings).toMatchObject({ look: null, closeToTray: true });
});

test("without a tray icon the close button ends the app", async () => {
  const { backend } = await start({ hasTray: false });
  expect(screen.getByRole<HTMLInputElement>("checkbox", { hidden: true }).disabled).toBe(true);
  await act(() => backend.clickClose());
  expect(backend).toMatchObject({ hidden: false, closed: true });
});

test("a window that cannot be hidden is closed", async () => {
  const { backend } = await start();
  backend.hideToTray = () => Promise.reject("no icon");
  await act(() => backend.clickClose());
  expect(backend.closed).toBe(true);
});

test("when saving fails, quitting from the tray shows the window and asks", async () => {
  const { user, backend } = await start();
  await act(() => backend.clickClose());
  expect(backend.hidden).toBe(true);
  backend.problem = "the disk is full";
  await user.keyboard("n");
  await user.keyboard("Precious");
  await act(() => backend.clickQuit());
  expect(backend).toMatchObject({ hidden: false, closed: false });
  expect(screen.getByRole("dialog", { name: "Changes are not saved" })).toBeTruthy();

  backend.problem = null;
  await user.click(screen.getByText("Save and close"));
  await act(() => backend.save(backend.file!));
  expect(backend).toMatchObject({ hidden: false, closed: true });
  expect(backend.file?.notes).toMatchObject([{ title: "Precious" }]);
});

test("when saving fails, the close button does not hide the window", async () => {
  const { user, backend } = await start();
  backend.problem = "the disk is full";
  await user.keyboard("n");
  await user.keyboard("Precious");
  await act(() => backend.clickClose());
  expect(backend).toMatchObject({ hidden: false, closed: false });
  expect(screen.getByRole("dialog", { name: "Changes are not saved" })).toBeTruthy();
});

test("leaving the window for another one saves at once", async () => {
  const { user, backend } = await start();
  await user.keyboard("n");
  await user.keyboard("Before the shutdown");
  await act(async () => void fireEvent.blur(window));
  expect(backend.file?.notes).toMatchObject([{ title: "Before the shutdown" }]);
});

test("settings that cannot be read do not keep the notes from opening", async () => {
  const backend = fakeBackend();
  backend.loadSettings = () => Promise.reject("broken");
  render(<App />);
  await act(() => openBoard(backend));
  expect(useApp.getState().phase.status).toBe("ready");
  await act(() => backend.clickClose());
  expect(backend.closed).toBe(true);
});

test("a look that is chosen before the settings are loaded leaves the other choices alone", async () => {
  const backend = fakeBackend();
  backend.settings = { look: null, closeToTray: false, trayExplained: true };
  const load = backend.loadSettings;
  let goOn = () => {};
  backend.loadSettings = async () => {
    await new Promise<void>((done) => (goOn = done));
    return load();
  };
  render(<App />);
  const opened = openBoard(backend);
  await act(() => changeSettings({ look: "dark" }));
  const wanted = { look: "dark", closeToTray: false, trayExplained: true };
  expect(backend.settings).toEqual(wanted);
  // The file may have been read right before the choice was stored.
  backend.settings = { ...wanted, look: null };
  goOn();
  await act(() => opened);
  expect(useApp.getState().settings).toEqual(wanted);
});

test("a setting that is never stored does not keep the app open", async () => {
  vi.useFakeTimers();
  try {
    const backend = fakeBackend();
    render(<App />);
    await act(() => openBoard(backend));
    backend.changeSettings = () => new Promise(() => {});
    act(() => void changeSettings({ closeToTray: false }));
    const closing = act(() => backend.clickClose());
    await vi.advanceTimersByTimeAsync(3000);
    await closing;
    expect(backend.closed).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});
