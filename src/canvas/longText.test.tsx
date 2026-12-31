import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "../App";
import { MAX_FORMATTED } from "../board/markup";
import { addNote, select, startEditing, stopEditing, undo, useApp, writeNote } from "../state/store";
import { copyFrom, FakeClipboard } from "../test/clipboard";
import { textField } from "../test/textField";

const long = "**a**\n- [ ] b\n" + "c ".repeat(MAX_FORMATTED / 2);
const short = "**a** b";
const note = () => Object.values(useApp.getState().board.notes)[0]!;
const box = () => document.querySelector<HTMLElement>(".long-text");
const button = () => screen.queryByRole("button", { name: /^Cop/ });

function start(body: string) {
  render(<App />);
  let id = "";
  act(() => {
    id = addNote({ x: 300, y: 300 });
    writeNote(id, { title: "Title", tags: ["tag"], body });
    stopEditing();
    select([]);
  });
  return id;
}

/** jsdom has no execCommand. The browser sends the event to what has the keyboard. */
function giveCopyCommand() {
  const copies: (FakeClipboard | null)[] = [];
  document.execCommand = () => {
    copies.push(copyFrom(document.activeElement ?? document.body));
    return true;
  };
  return copies;
}
afterEach(() => {
  Reflect.deleteProperty(document, "execCommand");
  vi.useRealTimers();
});

test("only a very long text is in a box, as it was typed and without a box to tick", () => {
  const id = start(long);
  expect(box()!.querySelector(".note-body")!.textContent).toBe(long);
  expect(box()!.querySelector("strong, input")).toBeNull();
  act(() => writeNote(id, { body: long.slice(0, MAX_FORMATTED) }));
  expect(box()).toBeNull();
  expect(button()).toBeNull();
  expect(document.querySelector(".note-body strong")!.textContent).toBe("a");
});

test("the button copies the whole text, and the note stays as it is", async () => {
  const user = userEvent.setup();
  const copies = giveCopyCommand();
  start(long);
  await user.dblClick(button()!);
  expect(copies.map((copy) => copy?.data)).toEqual([{ "text/plain": long }, { "text/plain": long }]);
  expect(button()!.textContent).toBe("Copied");
  expect(useApp.getState().editing).toBeNull();
  expect(document.querySelector(".react-flow__node.selected")).toBeNull();
  // Only the button copies in this way.
  expect(copyFrom()).toBeNull();
});

test("the button says for a moment that it has worked", () => {
  vi.useFakeTimers();
  giveCopyCommand();
  start(long);
  fireEvent.click(button()!);
  expect(button()!.textContent).toBe("Copied");
  act(() => vi.advanceTimersByTime(2000));
  expect(button()!.textContent).toBe("Copy");
});

test("the keyboard gets to the button of a selected note", async () => {
  const user = userEvent.setup();
  const copies = giveCopyCommand();
  const id = start(long);
  expect(button()!.tabIndex).toBe(-1);
  act(() => select([id]));
  expect(button()!.tabIndex).toBe(0);
  button()!.focus();
  await user.keyboard("{Enter} ");
  expect(copies).toHaveLength(2);
  expect(useApp.getState().editing).toBeNull();
});

test("an open text that gets too long by a paste keeps its cursor and its steps back", () => {
  const id = start(short);
  act(() => startEditing(id, "body"));
  expect(textField().content.textContent).toBe("a b");
  const paste = (text: string) => {
    const clipboardData = Object.assign(new FakeClipboard(), { data: { "text/plain": text } });
    act(() => void fireEvent.paste(textField().content, { clipboardData }));
  };
  paste("\n" + long);
  expect(box()).toBeTruthy();
  expect(document.activeElement).toBe(textField().host);
  expect([note().body, textField().value]).toEqual([`${short}\n${long}`, `${short}\n${long}`]);
  expect(textField().selectionStart).toBe(textField().value.length);
  fireEvent.keyDown(textField().content, { key: "z", ctrlKey: true });
  expect(note().body).toBe(short);
  // The look changes only when the note is opened again.
  expect(box()).toBeTruthy();
  expect(textField().content.textContent).toBe(short);
  act(() => stopEditing());
  expect(box()).toBeNull();
  act(() => startEditing(id, "body"));
  expect(textField().content.textContent).toBe("a b");
});

test("there are no formats in a very long text", async () => {
  const user = userEvent.setup();
  const id = start(long);
  act(() => startEditing(id, "body"));
  textField().setSelectionRange(0, 5);
  const bold = screen.getByRole<HTMLButtonElement>("button", { name: "Bold" });
  expect(bold.disabled).toBe(true);
  expect(screen.getByRole("toolbar", { name: "Format" }).textContent).toContain("very long text");
  await user.click(bold);
  for (const key of ["b", "i", "ı"]) {
    // False when nobody else is to do anything with the key.
    expect(fireEvent.keyDown(textField().content, { key, ctrlKey: true })).toBe(false);
  }
  expect(note().body).toBe(long);
  expect(box()!.querySelector("[data-field]")!.shadowRoot!.querySelector("strong, input")).toBeNull();
});

test("the button of the open note copies the text, not the selection", () => {
  const copies = giveCopyCommand();
  const id = start(long);
  act(() => startEditing(id, "body"));
  textField().setSelectionRange(0, 5);
  fireEvent.click(button()!);
  expect(copies[0]?.data).toEqual({ "text/plain": long });
  expect(document.activeElement).toBe(textField().host);
});

test("Undo on the canvas brings the formats back", () => {
  const id = start(short);
  act(() => startEditing(id, "body"));
  act(() => writeNote(id, { body: long }));
  act(() => stopEditing());
  expect(box()).toBeTruthy();
  act(() => undo());
  expect(box()).toBeNull();
});
