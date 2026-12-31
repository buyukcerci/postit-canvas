import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../App";
import { connect, createNote, putNote } from "../board/board";
import { changeGroup, createGroup } from "../board/groups";
import { emptyBoard } from "../board/types";
import { select, useApp } from "../state/store";
import { drag } from "../test/drag";

const nodeOf = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const selected = () => [...useApp.getState().selection].sort();

/** Two loose notes with an arrow, and an open and a collapsed group. */
function open() {
  let board = emptyBoard;
  for (const [id, x, y] of [["a", 0, 50], ["b", 300, 50], ["c", 600, 50], ["d", 0, 400]] as const) {
    board = putNote(board, { ...createNote(id, { x, y }, 1), body: "- [ ] süt" });
  }
  board = connect(board, "arrow", "a", "b");
  board = createGroup(board, "open", "Open", ["c"]);
  board = changeGroup(createGroup(board, "card", "Card", ["d"]), "card", { collapsed: true });
  useApp.setState({ board });
  render(<App />);
}

test.each([
  ["a note", "a", ".note-title"],
  ["the header of a group", "open", ".group-header"],
  ["the card of a group", "card", ".group-header"],
])("a click on %s of several selected things selects only this", (_, id, part) => {
  open();
  act(() => select(["a", "b", "arrow", "open", "card"]));
  fireEvent.click(nodeOf(id).querySelector(part)!);
  expect(selected()).toEqual([id]);
  fireEvent.click(nodeOf(id).querySelector(part)!);
  expect(selected()).toEqual([id]);
});

test("Ctrl and Shift with a click still add and take away", () => {
  open();
  act(() => select(["a", "b"]));
  for (const [key, modifier] of [["Control", "ctrlKey"], ["Shift", "shiftKey"], ["Meta", "metaKey"]] as const) {
    fireEvent.keyDown(document, { key, code: `${key}Left`, [modifier]: true });
    fireEvent.click(nodeOf("b"), { [modifier]: true });
    expect(selected()).toEqual(["a"]);
    fireEvent.click(nodeOf("b"), { [modifier]: true });
    expect(selected()).toEqual(["a", "b"]);
    fireEvent.keyUp(document, { key, code: `${key}Left` });
  }
});

test("a drag moves all selected notes and keeps them selected", () => {
  open();
  act(() => select(["a", "b"]));
  drag(nodeOf("a"), { x: 50, y: 80 }, { x: 150, y: 180 });
  const { a, b } = useApp.getState().board.notes;
  expect([a!.y, b!.y]).toEqual([a!.y, a!.y]);
  expect(a!.y).toBeGreaterThan(100);
  expect(selected()).toEqual(["a", "b"]);
});

test("a double-click opens one of several, and ticking selects nothing", () => {
  open();
  act(() => select(["a", "b"]));
  fireEvent.click(screen.getAllByRole("checkbox", { name: "süt" })[1]!);
  expect(selected()).toEqual(["a", "b"]);
  const title = nodeOf("b").querySelector(".note-title")!;
  fireEvent.click(title);
  fireEvent.click(title);
  fireEvent.doubleClick(title);
  expect(useApp.getState().editing).toMatchObject({ id: "b", field: "title" });
  expect(selected()).toEqual(["b"]);
});
