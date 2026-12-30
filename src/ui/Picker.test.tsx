import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test } from "vitest";
import { App } from "../App";
import { createNote, putNote } from "../board/board";
import { changeGroup, createGroup } from "../board/groups";
import { emptyBoard } from "../board/types";
import { select, useApp } from "../state/store";

const LONG = `Everything ${"that has to be done ".repeat(20)}`.trim();
const button = () => screen.getByRole("combobox", { name: "Add to group" });
const list = () => screen.queryByRole("listbox", { name: "Add to group" });
const active = () => document.getElementById(button().getAttribute("aria-activedescendant")!)!;
const groupOf = (id: string) => useApp.getState().board.notes[id]!.groupId;

beforeEach(() => {
  let board = putNote(emptyBoard, createNote("free", { x: 400, y: 400 }, 1));
  for (const [index, name] of ["Bahçe", "Işık", "İzmir", LONG, "Books"].entries()) {
    const ids = Array.from({ length: index + 1 }, (_, note) => `${index}-${note}`);
    for (const id of ids) board = putNote(board, createNote(id, { x: index * 300, y: 50 }, 1));
    board = changeGroup(createGroup(board, `g${index}`, name, ids), `g${index}`, { collapsed: index !== 2 });
  }
  useApp.setState({ board, selection: new Set(["free"]) });
  render(<App />);
});

test("the list has every group with its number of notes, and a click chooses one", async () => {
  const user = userEvent.setup();
  expect(document.querySelector("select")).toBeNull();
  expect(button().textContent).toBe("Add to group…");
  expect(button().getAttribute("aria-expanded")).toBe("false");
  await user.click(button());
  expect(button().getAttribute("aria-expanded")).toBe("true");
  expect(button().getAttribute("aria-controls")).toBe(list()!.id);
  const options = within(list()!).getAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual([
    "Bahçe 1 note",
    "Işık 2 notes",
    "İzmir 3 notes",
    `${LONG} 4 notes`,
    "Books 5 notes",
  ]);
  expect(within(options[3]!).getByTitle(LONG)).toBeTruthy();
  await user.hover(options[2]!);
  expect(active()).toBe(options[2]);
  await user.click(options[2]!);
  expect(groupOf("free")).toBe("g2");
  expect(list()).toBeNull();
  expect(document.activeElement).toBe(button());
  // The group that it is in now is not offered.
  await user.click(button());
  expect(screen.queryByRole("option", { name: /İzmir/ })).toBeNull();
});

test.each(["{Enter}", " ", "{ArrowDown}", "{ArrowUp}"])("the key %j opens it", async (key) => {
  const user = userEvent.setup();
  act(() => button().focus());
  await user.keyboard(key);
  expect(list()).toBeTruthy();
  expect(document.activeElement).toBe(button());
  expect(groupOf("free")).toBeNull();
});

/** What the browser sends while a key is held. */
const holdOn = (element: HTMLElement, key: string) => {
  const events = Array.from({ length: 3 }, () => createEvent.keyDown(element, { key, repeat: true }));
  for (const event of events) fireEvent(element, event);
  // Otherwise the button would be clicked, which opens and closes the list.
  return events.every((event) => event.defaultPrevented);
};

test.each(["Enter", " ", "ArrowDown", "ArrowUp"])("the key %j opens it and does no more while it is held", (key) => {
  act(() => button().focus());
  fireEvent.keyDown(button(), { key });
  const first = active();
  expect(holdOn(button(), key)).toBe(true);
  expect(active()).toBe(first);
  expect(groupOf("free")).toBeNull();
  // Released and pressed again it does what it always does.
  fireEvent.keyUp(button(), { key });
  fireEvent.keyDown(button(), { key: "Home" });
  fireEvent.keyDown(button(), { key });
  if (key === "Enter" || key === " ") expect(groupOf("free")).toBe("g0");
  if (key === "ArrowDown") {
    fireEvent.keyDown(button(), { key, repeat: true });
    expect(active().textContent).toMatch(/^İzmir/);
  }
});

test("a key that is held after the choice does not open the list again", async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const look = screen.getByRole("combobox", { name: "Look" });
  fireEvent.keyDown(look, { key: "Enter" });
  holdOn(look, "Enter");
  expect(screen.getAllByRole("option")).toHaveLength(3);
  fireEvent.keyUp(look, { key: "Enter" });
  fireEvent.keyDown(look, { key: "Enter" });
  expect(screen.queryByRole("option")).toBeNull();
  expect(holdOn(look, "Enter")).toBe(true);
  expect(screen.queryByRole("option")).toBeNull();
});

test("the keys move through it, and Enter chooses", async () => {
  const user = userEvent.setup();
  act(() => button().focus());
  await user.keyboard("{Enter}");
  const at = async (keys: string) => {
    if (keys) await user.keyboard(keys);
    return active().textContent!.slice(0, 5);
  };
  expect(await at("")).toBe("Bahçe");
  expect(await at("{ArrowUp}")).toBe("Bahçe");
  expect(await at("{ArrowDown}{ArrowDown}")).toBe("İzmir");
  expect(await at("{End}")).toBe("Books");
  expect(await at("{ArrowDown}")).toBe("Books");
  expect(await at("{Home}")).toBe("Bahçe");
  expect(active().getAttribute("aria-selected")).toBe("true");
  await user.keyboard("{ArrowDown}{Enter}");
  expect(groupOf("free")).toBe("g1");
  expect(list()).toBeNull();
});

test("typing goes to a name, with the Turkish letters and with spaces", async () => {
  const user = userEvent.setup();
  act(() => button().focus());
  await user.keyboard("{Enter}bo");
  expect(active().textContent).toMatch(/^Books/);
  await user.keyboard("{Escape}{Enter}everything that");
  expect(active().textContent).toMatch(/^Everything/);
  // The same letter again goes on to the next name.
  await user.keyboard("{Escape}{Enter}i");
  expect(active().textContent).toMatch(/^Işık/);
  await user.keyboard("i");
  expect(active().textContent).toMatch(/^İzmir/);
  await user.keyboard("i");
  expect(active().textContent).toMatch(/^Işık/);
});

test("the canvas hears no key while it is open, and Escape closes only the list", async () => {
  const user = userEvent.setup();
  const { board } = useApp.getState();
  act(() => button().focus());
  await user.keyboard("{Enter}n?{Delete}{Backspace}{Control>}a{/Control}{ArrowDown}");
  expect(useApp.getState().board).toBe(board);
  expect([...useApp.getState().selection]).toEqual(["free"]);
  expect(list()).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(list()).toBeNull();
  expect([...useApp.getState().selection]).toEqual(["free"]);
  expect(document.activeElement).toBe(button());
  await user.keyboard("{Escape}");
  expect(useApp.getState().selection.size).toBe(0);
});

test("a click outside, another focus and a new selection close it", async () => {
  const user = userEvent.setup();
  await user.click(button());
  await user.click(document.querySelector(".picker-outside")!);
  expect(list()).toBeNull();
  expect([...useApp.getState().selection]).toEqual(["free"]);
  await user.click(button());
  await user.click(button());
  expect(list()).toBeNull();
  await user.click(button());
  fireEvent.blur(button());
  expect(list()).toBeNull();
  await user.click(button());
  act(() => select([]));
  expect(list()).toBeNull();
});

test("Escape in the list for the look keeps the settings open", async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const look = screen.getByRole("combobox", { name: "Look" });
  expect(look.textContent).toBe("Same as the system");
  await user.click(look);
  const chosen = screen.getAllByRole("option").filter((option) => option.getAttribute("aria-current"));
  expect(chosen.map((option) => option.textContent)).toEqual(["Same as the system"]);
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  act(() => void look.dispatchEvent(escape));
  expect(escape.defaultPrevented).toBe(true);
  expect(screen.queryByRole("option")).toBeNull();
  expect(document.querySelector<HTMLDialogElement>("#settings")!.open).toBe(true);
});
