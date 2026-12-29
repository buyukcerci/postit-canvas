import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { App } from "./App";
import { emptyBoard } from "./board/types";
import { select, useApp } from "./state/store";
import { drag } from "./test/drag";

const notes = () => Object.values(useApp.getState().board.notes);
const pane = () => document.querySelector(".react-flow__pane")!;
const nodeOf = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;

test("a double-click on the canvas adds a note at that place, ready for writing", async () => {
  const user = userEvent.setup();
  render(<App />);

  fireEvent.doubleClick(pane(), { clientX: 500, clientY: 400 });
  expect(notes()).toHaveLength(1);
  expect(notes()[0]).toMatchObject({ x: 500 - 120, y: 400 - 100 });

  await user.keyboard("Shopping{Enter}milk and eggs");
  await user.type(screen.getByLabelText("Add a tag"), "home, food{Enter}");
  await user.keyboard("{Escape}");

  expect(notes()[0]).toMatchObject({
    title: "Shopping",
    body: "milk and eggs",
    tags: ["home", "food"],
  });
  expect(screen.getByRole("heading", { name: "Shopping" })).toBeTruthy();
  expect(screen.queryByLabelText("Title")).toBeNull();
});

test("a tag that was typed but not confirmed is kept when the editor closes", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByText("+ New note"));
  await user.type(screen.getByLabelText("Add a tag"), "idea");
  await user.keyboard("{Escape}");
  expect(notes()[0]!.tags).toEqual(["idea"]);
});

test("an existing note opens with a double-click or Enter, and Delete removes it", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.keyboard("n");
  await user.keyboard("One{Escape}");
  const { id } = notes()[0]!;

  fireEvent.doubleClick(nodeOf(id));
  expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("One");
  await user.keyboard("{Escape}{Enter}!{Escape}");
  expect(notes()[0]!.title).toBe("One!");

  await user.keyboard("{Delete}");
  expect(notes()).toEqual([]);
});

test("Delete and letters typed inside a note change the text, not the canvas", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.keyboard("n");
  await user.keyboard("nn{Backspace}{Delete}");
  expect(notes()).toHaveLength(1);
  expect(notes()[0]!.title).toBe("n");
});

test("a note can be dragged", () => {
  render(<App />);
  fireEvent.doubleClick(pane(), { clientX: 500, clientY: 400 });
  fireEvent.click(pane());
  const { id, x, y } = notes()[0]!;
  drag(nodeOf(id), { x: 500, y: 400 }, { x: 600, y: 450 });

  const moved = notes()[0]!;
  expect(moved.x - x).toBeCloseTo(95, 0);
  expect(moved.y - y).toBeCloseTo(50, 0);
});

test("two notes are connected, and the arrow can be changed and deleted", async () => {
  const user = userEvent.setup();
  const arrows = () => Object.values(useApp.getState().board.arrows);
  render(<App />);
  await user.keyboard("n");
  await user.keyboard("First{Escape}n");
  await user.keyboard("Second{Escape}");
  const [first, second] = notes();
  act(() => select([first!.id, second!.id]));
  await user.click(screen.getByRole("button", { name: "Connect" }));
  expect(arrows()).toMatchObject([{ from: first!.id, to: second!.id, directed: true }]);
  expect(document.querySelectorAll(".arrow-head")).toHaveLength(1);
  screen.getByText("Arrow from First to Second");

  await user.click(screen.getByRole("button", { name: "Reverse" }));
  screen.getByText("Arrow from Second to First");
  await user.click(screen.getByRole("button", { name: "Make undirected" }));
  screen.getByText("Line between Second and First");
  expect(document.querySelectorAll(".arrow-head")).toHaveLength(0);

  await user.keyboard("{Delete}");
  expect(arrows()).toEqual([]);
  expect(notes().map((note) => note.title)).toEqual(["First", "Second"]);
  await user.keyboard("{Control>}z{/Control}");
  expect(arrows()).toHaveLength(1);
});

test("a deleted note can be taken back with Ctrl+Z or from Recently deleted", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.keyboard("n");
  await user.keyboard("Precious{Escape}{Delete}");
  expect(notes()).toEqual([]);

  await user.keyboard("{Control>}z{/Control}");
  expect(notes()).toMatchObject([{ title: "Precious" }]);
  await user.keyboard("{Control>}y{/Control}");
  expect(notes()).toEqual([]);

  await user.click(screen.getByText("Recently deleted"));
  await user.click(screen.getByRole("button", { name: "Restore Precious" }));
  expect(notes()).toMatchObject([{ title: "Precious" }]);
});

test("note text is shown as plain text, never as HTML", () => {
  const markup = '<img src=x onerror="window.hacked = true"><b>bold</b>';
  useApp.setState({
    board: {
      ...emptyBoard,
      notes: {
        a: { id: "a", x: 0, y: 0, title: markup, body: markup, tags: [markup], createdAt: 0, updatedAt: 0 },
      },
    },
  });
  render(<App />);
  expect(nodeOf("a").querySelector("img, b")).toBeNull();
  expect(nodeOf("a").textContent).toContain(markup);
});

test("the list of shortcuts opens with ?", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.keyboard("?");
  expect(screen.getByRole("dialog", { name: "Shortcuts" })).toBeTruthy();
});
