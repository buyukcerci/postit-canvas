import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { App } from "../App";
import { createNote, putNote } from "../board/board";
import { emptyBoard } from "../board/types";
import { select, useApp } from "../state/store";

const nodeOf = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const selected = () => [...useApp.getState().selection];
const arrows = () => Object.values(useApp.getState().board.arrows);
const isPulling = () =>
  document.querySelector(".react-flow__connection") !== null ||
  document.querySelector(".canvas.is-connecting") !== null;

beforeEach(() => {
  let board = emptyBoard;
  for (const [id, x] of [["a", 100], ["b", 600], ["c", 100]] as const) {
    board = putNote(board, createNote(id, { x, y: id === "c" ? 500 : 100 }, 1));
  }
  useApp.setState({ board });
  render(<App />);
  act(() => select(["c"]));
  // jsdom has no layout, so it does not know what is at a place.
  document.elementFromPoint = () => nodeOf("b");
});
afterEach(() => void Reflect.deleteProperty(document, "elementFromPoint"));

/** Pulls at the right dot of the first note and stops over the second one. */
function pull() {
  fireEvent.mouseEnter(nodeOf("a").querySelector(".note-place")!);
  fireEvent.mouseDown(nodeOf("a").querySelector(".react-flow__handle-right")!, { button: 0, clientX: 340, clientY: 200 });
  fireEvent.mouseMove(document.body, { clientX: 400, clientY: 200 });
  fireEvent.mouseMove(document.body, { clientX: 700, clientY: 200 });
  expect(isPulling()).toBe(true);
}

/** Lets go. The browser makes a click of it on whatever is around both places. */
function letGo(click: Element) {
  fireEvent.mouseUp(document.body, { clientX: 700, clientY: 200 });
  fireEvent.click(click);
}

const pane = () => document.querySelector(".react-flow__pane")!;

test.each([["the canvas", pane], ["the note where it began", () => nodeOf("a")]])(
  "Esc gives up a new arrow, and a click on %s from the release changes nothing",
  async (_, target) => {
    pull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(isPulling()).toBe(false);
    // The key is still held, and the mouse goes on.
    fireEvent.keyDown(document.body, { key: "Escape", repeat: true });
    fireEvent.mouseMove(document.body, { clientX: 720, clientY: 200 });
    expect(isPulling()).toBe(false);
    letGo(target());
    expect(arrows()).toEqual([]);
    expect(selected()).toEqual(["c"]);

    // Everything works as before: the next click, the next arrow and the next Esc.
    await new Promise((done) => setTimeout(done));
    fireEvent.click(nodeOf("b"));
    expect(selected()).toEqual(["b"]);
    pull();
    letGo(document.body);
    expect(arrows()).toMatchObject([{ from: "a", to: "b", fromSide: "right" }]);
    expect(selected()).toEqual([arrows()[0]!.id]);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(selected()).toEqual([]);
  },
);

test("a press of the mouse after a release that never came is not lost", () => {
  pull();
  fireEvent.keyDown(document.body, { key: "Escape" });
  fireEvent.mouseDown(document.body);
  fireEvent.mouseUp(document.body);
  fireEvent.click(nodeOf("b"));
  expect(selected()).toEqual(["b"]);
});
