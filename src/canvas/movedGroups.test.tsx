import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { App } from "../App";
import { createNote, putNote } from "../board/board";
import { createGroup, groupFrames } from "../board/groups";
import { emptyBoard } from "../board/types";
import { select, startEditing, undo, useApp } from "../state/store";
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
