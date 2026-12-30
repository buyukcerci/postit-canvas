import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { App } from "../App";
import { createNote, putNote } from "../board/board";
import { changeGroup, createGroup, groupBox, groupFrames } from "../board/groups";
import { overlaps } from "../board/geometry";
import { emptyBoard, type Board } from "../board/types";
import { addImported, drop, redo, select, startEditing, toggleCollapsed, undo, useApp } from "../state/store";
import { drag } from "../test/drag";

/** The view, 1200 x 800 here, in the numbers of the canvas. */
function view() {
  const { transform } = document.querySelector<HTMLElement>(".react-flow__viewport")!.style;
  const [, x, y, zoom] = /translate\((.+?)px, ?(.+?)px\) scale\((.+?)\)/.exec(transform)!.map(Number);
  return { x: -x! / zoom!, y: -y! / zoom!, width: 1200 / zoom!, height: 800 / zoom! };
}

/** A group with one note in the middle of rings of other notes, and a note far away. */
function open(rings: number, zoom: number) {
  let board = emptyBoard;
  for (let x = -rings; x <= rings; x++) {
    for (let y = -rings; y <= rings; y++) {
      const id = x || y ? `${x},${y}` : "inside";
      board = putNote(board, createNote(id, { x: x * 290, y: y * 270 }, 1));
    }
  }
  board = putNote(board, createNote("far", { x: 9000, y: 0 }, 1));
  board = createGroup(board, "g", "Group", ["inside"]);
  const viewport = { x: 600 - 120 * zoom, y: 400 - 100 * zoom, zoom };
  localStorage.setItem("viewport", JSON.stringify(viewport));
  useApp.setState({ board });
  render(<App />);
}

async function addFarNote() {
  act(() => select(["far"]));
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Add to group" }));
  await user.click(screen.getByRole("option", { name: /^Group/ }));
  const frame = groupFrames(useApp.getState().board).get("g")!;
  expect(frame.y).not.toBe(-40);
  return frame;
}

test("the view follows a closed-in group that moves out of it", async () => {
  open(4, 1);
  const frame = await addFarNote();
  const { x, y, width, height } = view();
  expect(frame.x).toBeGreaterThanOrEqual(x);
  expect(frame.x + frame.width).toBeLessThanOrEqual(x + width);
  expect(frame.y).toBeGreaterThanOrEqual(y);
  expect(frame.y + frame.height).toBeLessThanOrEqual(y + height);
  act(undo);
  expect(groupFrames(useApp.getState().board).get("g")!.y).toBe(-40);
});

test("the view stays when the group can still be seen", async () => {
  open(1, 0.4);
  const before = view();
  await addFarNote();
  expect(view()).toEqual(before);
});

test("the bar for formats makes room below a note in a group that the view has followed", async () => {
  open(4, 1);
  await addFarNote();
  const { x, y } = useApp.getState().board.notes.far!;
  // The note is at the lower edge of the view, where the bar will be.
  const bottom = () => (y + 200 - view().y) * (800 / view().height);
  const place = view();
  drag(document.querySelector(".react-flow__pane")!, { x: 600, y: 400 }, { x: 600, y: 400 + 790 - (y + 200 - place.y) });
  expect(bottom()).toBeGreaterThan(736);

  act(() => startEditing("far", "body"));
  expect(screen.getByRole("toolbar", { name: "Format" })).toBeTruthy();
  expect(bottom()).toBeLessThan(736);
  expect(x).toBeGreaterThanOrEqual(view().x);
  // Writing changes the board, and the view does not go back to the moved group.
  const before = view();
  await userEvent.setup().keyboard("a");
  await userEvent.setup().click(screen.getByRole("button", { name: "List" }));
  expect(useApp.getState().board.notes.far!.body).toBe("- a");
  expect(view()).toEqual(before);
});

/** Whether any part of the group can be seen. */
function isSeen(id: string): boolean {
  const { board } = useApp.getState();
  return overlaps(groupBox(board.groups[id]!, groupFrames(board).get(id)!), view());
}

function show(board: Board, viewport: { x: number; y: number; zoom: number }) {
  localStorage.setItem("viewport", JSON.stringify(viewport));
  useApp.setState({ board });
  render(<App />);
}

/** Drags the group and everything in it, as the canvas does. */
const dragGroup = (id: string, dx: number, dy: number) => {
  const { board } = useApp.getState();
  const inIt = Object.values(board.notes).filter((note) => note.groupId === id);
  act(() => drop(new Map(inIt.map(({ id, x, y }) => [id, { x: x + dx, y: y + dy }])), new Set([id])));
};
const look = (x: number, y: number) => {
  const { x: left, y: top } = view();
  drag(document.querySelector(".react-flow__pane")!, { x: 600, y: 790 }, { x: 600 + left - x, y: 790 + top - y });
};

test("undo and redo show the group that had no room, when nothing of it is in view", async () => {
  open(4, 1);
  const first = view();
  await addFarNote();
  const followed = view();
  expect(followed).not.toEqual(first);
  act(undo);
  expect(isSeen("g")).toBe(true);
  act(redo);
  expect(isSeen("g")).toBe(true);
});

test("the same after an import that had to move the group", () => {
  open(4, 1);
  const { board } = useApp.getState();
  const inside = board.notes.inside!;
  const file = { ...emptyBoard, groups: board.groups, notes: { inside, new: { ...createNote("new", { x: 290, y: 0 }, 1), title: "New", groupId: "g" } } };
  act(() => void addImported(file));
  const { x, y } = useApp.getState().board.notes.inside!;
  expect([x, y]).not.toEqual([0, 0]);
  act(redo);
  look(x - 300, y - 300);
  expect(isSeen("g")).toBe(true);
  act(undo);
  expect(isSeen("g")).toBe(true);
});

const twoGroups = () => {
  let board = putNote(putNote(emptyBoard, createNote("a", { x: 100, y: 200 }, 1)), createNote("b", { x: 500, y: 200 }, 1));
  board = putNote(board, createNote("alone", { x: 100, y: 600 }, 1));
  return createGroup(createGroup(board, "g", "G", ["a"]), "h", "H", ["b"]);
};

test("undo and redo show a group that was dragged, but only when it is out of view", () => {
  show(twoGroups(), { x: 10, y: 10, zoom: 1 });
  dragGroup("g", 3000, 0);
  const before = view();
  // Its old place is in view.
  act(undo);
  expect(view()).toEqual(before);
  act(redo);
  expect(view().x).toBeGreaterThan(before.x);
  expect(isSeen("g")).toBe(true);
  act(undo);
  expect(view().x).toBeLessThan(400);
  expect(isSeen("g")).toBe(true);
});

test("one edge of the group in view is enough for the canvas to stay", () => {
  show(twoGroups(), { x: -350, y: 10, zoom: 1 });
  dragGroup("g", 300, 0);
  const before = view();
  act(undo);
  // Its frame ends at 358, and the view begins at 350.
  expect(view()).toEqual(before);
});

test("a dragged note, and what only made room for an opened group, move no view", () => {
  let board = twoGroups();
  board = putNote(board, { ...createNote("a2", { x: 500, y: 500 }, 1), groupId: "g" });
  board = changeGroup(board, "g", { collapsed: true });
  show(board, { x: 10, y: 10, zoom: 1 });
  act(() => toggleCollapsed("g"));
  const { x, y } = useApp.getState().board.notes.b!;
  expect([x, y]).not.toEqual([500, 200]);
  act(() => drop(new Map([["alone", { x: 100, y: 1000 }]])));
  look(4000, 4000);
  const far = view();
  expect(isSeen("h")).toBe(false);
  for (const step of [undo, undo, redo, redo]) {
    act(step);
    expect(view()).toEqual(far);
  }
});
