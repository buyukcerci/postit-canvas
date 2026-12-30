import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { App } from "../App";
import { connect, createNote, putNote } from "../board/board";
import { changeGroup, createGroup } from "../board/groups";
import { emptyBoard, type Side } from "../board/types";
import { deleteSelection, drop, select, useApp } from "../state/store";
import { drag } from "../test/drag";
import * as arrowPath from "./arrowPath";

// The canvas is 1200 x 800 here.
const routed = vi.spyOn(arrowPath, "routeArrow");
afterEach(() => routed.mockClear());

function boardWith(b: { x: number; y: number }, fromSide: Side, toSide: Side) {
  const notes = putNote(putNote(emptyBoard, createNote("a", { x: 0, y: 0 }, 1)), createNote("b", b, 1));
  return connect(notes, "arrow", "a", "b", fromSide, toSide);
}

/** Shows the board with this place of the canvas at the top left corner of the window. */
function open(board: typeof emptyBoard, x: number, y: number, zoom = 1) {
  localStorage.setItem("viewport", JSON.stringify({ x: -x * zoom, y: -y * zoom, zoom }));
  useApp.setState({ board });
  render(<App />);
}

const arrows = () => document.querySelectorAll(".arrow-line").length;
const pane = () => document.querySelector(".react-flow__pane")!;
/** The arrow goes around the left note, 30 to the left of it and above both. */
const around = boardWith({ x: 500, y: 0 }, "left", "top");

test.each([
  ["left of the note", -1225, 0],
  ["above both notes", 0, -825],
  ["one pixel of the note too", -1199, 0],
])("an arrow is drawn when only this is in view: %s", (_, x, y) => {
  open(around, x, y);
  expect(arrows()).toBe(1);
});

test.each([0.1, 2])("also with zoom %s", (zoom) => {
  open(around, -1200 / zoom - 25, 0, zoom);
  expect(arrows()).toBe(1);
});

test("an arrow that is out of view is not drawn", () => {
  open(around, -1260, 0);
  expect(arrows()).toBe(0);
});

test("it can be selected and deleted while its notes are out of view", () => {
  open(around, -1225, 0);
  expect(document.querySelectorAll(".note")).toHaveLength(0);
  fireEvent.click(document.querySelector(".arrow-target")!);
  expect([...useApp.getState().selection]).toEqual(["arrow"]);
  expect(document.querySelector(".react-flow__edge.selected")).toBeTruthy();
  act(deleteSelection);
  expect(arrows()).toBe(0);
});

test("the arrow of a collapsed group is drawn there too, and follows a move", () => {
  const grouped = createGroup(around, "g", "Group", ["b"]);
  open(changeGroup(grouped, "g", { collapsed: true }), 0, -870);
  expect(arrows()).toBe(1);
  act(() => drop(new Map([["a", { x: 0, y: 300 }], ["b", { x: 500, y: 300 }]])));
  expect(arrows()).toBe(0);
});

test("looking around works no arrow out again, unless it comes into view", () => {
  open(around, -1235, 0);
  const count = routed.mock.calls.length;
  expect(count).toBeGreaterThan(0);
  const line = document.querySelector(".arrow-line")!;
  const way = line.getAttribute("d");
  drag(pane(), { x: 600, y: 600 }, { x: 580, y: 600 });
  expect(document.querySelector(".arrow-line")).toBe(line);
  expect(routed.mock.calls).toHaveLength(count);

  // Now a part of the note is in view too, and then even more of it.
  drag(pane(), { x: 600, y: 600 }, { x: 500, y: 600 });
  expect(document.querySelectorAll(".note")).toHaveLength(1);
  expect(document.querySelector(".arrow-line")!.getAttribute("d")).toBe(way);
  const inView = routed.mock.calls.length;
  drag(pane(), { x: 600, y: 600 }, { x: 500, y: 600 });
  expect(routed.mock.calls).toHaveLength(inView);
});

describe("with several arrows beside the view", () => {
  /** Three arrows that go around the left of their first note, and one note without an arrow. */
  function openSeveral() {
    let board = emptyBoard;
    for (const [index, x] of [0, 8, 200].entries()) {
      const [from, to] = [`from${index}`, `to${index}`];
      board = putNote(board, createNote(from, { x, y: index * 260 }, 1));
      board = putNote(board, createNote(to, { x: x + 500, y: index * 260 }, 1));
      board = connect(board, `arrow${index}`, from, to, "left", "top");
    }
    board = putNote(board, createNote("other", { x: -900, y: 100 }, 1));
    // The view ends 25 before the first note, so the third arrow is out of view.
    open(board, -1225, 0);
    expect(arrows()).toBe(2);
    routed.mockClear();
  }
  /** For which arrows a way was worked out, by the height of their notes. */
  const worked = () => routed.mock.calls.map(([from]) => from.rect.y / 260);

  test("one that comes into view leaves the others as they are", () => {
    openSeveral();
    // Now the first note is in view, but the second one is still 5 outside.
    drag(pane(), { x: 600, y: 700 }, { x: 572, y: 700 });
    expect(document.querySelectorAll(".note")).toHaveLength(2);
    expect(arrows()).toBe(2);
    expect(worked()).not.toContain(1);
  });

  test("one that leaves the strip leaves the others as they are", () => {
    openSeveral();
    // The second one is more than its reach away now, the first one not yet.
    drag(pane(), { x: 600, y: 700 }, { x: 612, y: 700 });
    expect(arrows()).toBe(1);
    expect(worked()).toEqual([]);
  });

  test("a drag of another note and a change of the selection leave all as they are", () => {
    openSeveral();
    const note = document.querySelector('.react-flow__node[data-id="other"]')!;
    drag(note, { x: 400, y: 200 }, { x: 460, y: 260 });
    expect(useApp.getState().board.notes.other).not.toMatchObject({ x: -900, y: 100 });
    act(() => select(["other"]));
    act(() => select([]));
    expect(arrows()).toBe(2);
    expect(worked()).toEqual([]);
  });

  test("the arrow of a note that moves is worked out again", () => {
    openSeveral();
    act(() => drop(new Map([["to0", { x: 520, y: 40 }]])));
    expect(new Set(worked())).toEqual(new Set([0]));
    expect(arrows()).toBe(2);
  });
});
