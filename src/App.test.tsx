import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { App } from "./App";
import { emptyBoard } from "./board/types";
import {
  addNote,
  connectNotes,
  deleteSelection,
  groupSelection,
  renameGroup,
  select,
  stopEditing,
  toggleCollapsed,
  useApp,
  writeNote,
} from "./state/store";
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

test.each([false, true])("a new note is open for writing when the view is full (collapsed: %s)", async (collapsed) => {
  const user = userEvent.setup();
  render(<App />);
  // 4 x 3 notes around the middle of the view.
  for (let index = 0; index < 12; index++) {
    act(() => void addNote({ x: 165 + (index % 4) * 290, y: 170 + Math.floor(index / 4) * 230 }));
  }
  const old = notes().map(({ id }) => id);
  act(() => {
    select(old);
    groupSelection();
    stopEditing();
    if (collapsed) toggleCollapsed(Object.keys(useApp.getState().board.groups)[0]!);
    select([]);
  });

  await user.keyboard("n");
  expect(document.activeElement).toBe(screen.getByLabelText("Title"));
  await user.keyboard("nice{Backspace}");
  expect(notes()).toHaveLength(13);
  const added = notes().find(({ id }) => !old.includes(id))!;
  expect(added.title).toBe("nic");
  const [, x, y] = /translate\((.+?)px, ?(.+?)px\)/.exec(
    document.querySelector<HTMLElement>(".react-flow__viewport")!.style.transform,
  )!;
  expect(added.x + Number(x)).toBeGreaterThanOrEqual(0);
  expect(added.x + Number(x) + 240).toBeLessThanOrEqual(1200);
  expect(added.y + Number(y)).toBeGreaterThanOrEqual(0);
  expect(added.y + Number(y) + 200).toBeLessThanOrEqual(800);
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

describe("when the open note was dragged out of view", () => {
  async function dragAway(user: ReturnType<typeof userEvent.setup>) {
    render(<App />);
    await user.keyboard("n");
    await user.keyboard("First");
    await user.type(screen.getByLabelText("Add a tag"), "idea");
    drag(pane(), { x: 1100, y: 700 }, { x: 100, y: 700 });
    expect(screen.queryByLabelText("Title")).toBeNull();
    expect(document.querySelector(".note")).toBeNull();
  }

  test("N makes a new note in view, and the first one keeps its text", async () => {
    const user = userEvent.setup();
    await dragAway(user);
    await user.keyboard("n");
    expect(document.activeElement).toBe(screen.getByLabelText("Title"));
    await user.keyboard("nice{Escape}");
    expect(notes()).toMatchObject([{ title: "First", tags: ["idea"] }, { title: "nice" }]);
    expect(nodeOf(notes()[1]!.id)).toBeTruthy();
  });

  test("Delete, Backspace and the other letters still do nothing to it", async () => {
    const user = userEvent.setup();
    await dragAway(user);
    const { board } = useApp.getState();
    await user.keyboard("{Backspace}{Delete}cldr");
    expect(useApp.getState().board).toBe(board);
  });

  test("Enter goes back to it for writing", async () => {
    const user = userEvent.setup();
    await dragAway(user);
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByLabelText("Title"));
    await user.keyboard(" again");
    expect(notes()).toMatchObject([{ title: "First again" }]);
  });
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

test("an arrow keeps the dots it was drawn between", () => {
  render(<App />);
  act(() => {
    for (const x of [200, 800]) addNote({ x, y: 300 });
    select([]);
  });
  const [first, second] = notes();
  const line = () => document.querySelector(".arrow-target")!.getAttribute("d")!;
  /** Drags the dot on a side of the first note to a place on the second one. */
  const draw = (side: string, to: { x: number; y: number }) => {
    fireEvent.mouseEnter(nodeOf(first!.id).querySelector(".note-place")!);
    const dot = nodeOf(first!.id).querySelector(`.react-flow__handle-${side}`)!;
    // jsdom has no layout, so it does not know what is at a place.
    document.elementFromPoint = () => nodeOf(second!.id);
    drag(dot, { x: 200, y: 300 }, to, document.body);
    Reflect.deleteProperty(document, "elementFromPoint");
  };

  // From the top dot to a place near the lower edge.
  draw("top", { x: 790, y: 390 });
  const arrow = () => Object.values(useApp.getState().board.arrows)[0]!;
  expect(arrow()).toMatchObject({ from: first!.id, to: second!.id, fromSide: "top", toSide: "bottom" });
  expect(line()).toMatch(/^M200,195L.*L800,405$/);

  drag(nodeOf(second!.id), { x: 800, y: 300 }, { x: 805, y: 500 });
  expect(line()).toMatch(/^M200,195L.*L800,605$/);

  act(() => select([first!.id]));
  act(groupSelection);
  const groupId = notes()[0]!.groupId!;
  act(() => toggleCollapsed(groupId));
  expect(line()).not.toMatch(/^M200,195L/);
  expect(line()).toMatch(/L800,605$/);
  act(() => toggleCollapsed(groupId));
  expect(line()).toMatch(/^M200,195L.*L800,605$/);
});

test("notes are grouped, collapsed, dragged as one and ungrouped", async () => {
  const user = userEvent.setup();
  render(<App />);
  for (const [title, x] of [["One", 300], ["Two", 600], ["Outside", 1100]] as const) {
    fireEvent.doubleClick(pane(), { clientX: x, clientY: 300 });
    await user.keyboard(`${title}{Escape}`);
  }
  const [one, two, outside] = notes();
  act(() => connectNotes(one!.id, outside!.id));
  act(() => select([one!.id, two!.id]));
  await user.keyboard("{Control>}g{/Control}Plans{Enter}");
  const group = Object.values(useApp.getState().board.groups)[0]!;
  expect(group.name).toBe("Plans");
  expect(notes().map((note) => note.groupId)).toEqual([group.id, group.id, null]);

  await user.click(screen.getByRole("button", { name: "Collapse Plans" }));
  expect(screen.queryByRole("heading", { name: "One" })).toBeNull();
  expect(screen.getByRole("heading", { name: "Outside" })).toBeTruthy();
  screen.getByText("2 notes");
  // The arrow is still there and ends at the group now.
  expect(document.querySelectorAll(".arrow-line")).toHaveLength(1);

  const header = nodeOf(group.id).querySelector(".group-header")!;
  drag(header, { x: 200, y: 180 }, { x: 205, y: 280 });
  expect(notes().map((note) => note.y - one!.y)).toEqual([100, 100, 0]);

  await user.click(screen.getByRole("button", { name: "Expand Plans" }));
  screen.getByRole("heading", { name: "One" });
  await user.click(screen.getByRole("button", { name: "Delete group" }));
  expect(notes().map((note) => note.groupId)).toEqual([null, null, null]);
  await user.keyboard("{Control>}z{/Control}");
  screen.getByRole("heading", { name: "Plans" });
});

test("a note joins a group when it is dropped in it", () => {
  render(<App />);
  fireEvent.doubleClick(pane(), { clientX: 300, clientY: 300 });
  act(groupSelection);
  fireEvent.doubleClick(pane(), { clientX: 900, clientY: 300 });
  fireEvent.click(pane());
  const loose = notes()[1]!;
  expect(loose.groupId).toBeNull();
  drag(nodeOf(loose.id), { x: 900, y: 300 }, { x: 330, y: 320 });
  expect(notes()[1]!.groupId).toBe(notes()[0]!.groupId);
  screen.getByText("Added to New group");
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
        a: { id: "a", x: 0, y: 0, title: markup, body: markup, tags: [markup], groupId: null, createdAt: 0, updatedAt: 0 },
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

describe("sidebar", () => {
  async function threeNotes(user: ReturnType<typeof userEvent.setup>) {
    render(<App />);
    for (const [title, tag] of [["Özet", "work"], ["Shopping", ""], ["Plan özel", "Work"]] as const) {
      await user.keyboard("n");
      await user.keyboard(title);
      if (tag) await user.type(screen.getByLabelText("Add a tag"), tag);
      await user.keyboard("{Escape}");
    }
  }
  const results = () =>
    within(screen.getByRole("list", { name: "Found notes" }))
      .queryAllByRole("button")
      .map((button) => button.querySelector(".row-title")!.textContent);

  test("the search looks at titles, without accents and case", async () => {
    const user = userEvent.setup();
    await threeNotes(user);
    await user.keyboard("{Control>}f{/Control}oze");
    expect(results()).toEqual(["Özet", "Plan özel"]);
    await user.clear(screen.getByRole("searchbox"));
    expect(results()).toHaveLength(3);
    await user.type(screen.getByRole("searchbox"), "work");
    expect(results()).toEqual([]);
    screen.getByText("No title contains “work”.");
  });

  test("long texts are there in full, as tooltips, for the search and for screen readers", async () => {
    const user = userEvent.setup();
    const long = `https://example.com/${"x".repeat(300)}/end`;
    render(<App />);
    let id = "";
    act(() => {
      id = addNote({ x: 0, y: 0 });
      writeNote(id, { title: long, body: "The text", tags: [`tag-${long}`] });
      groupSelection();
      renameGroup(notes()[0]!.groupId!, `group-${long}`);
      stopEditing();
    });

    await user.type(screen.getByRole("searchbox"), "/END");
    expect(results()).toEqual([long]);
    const found = screen.getByRole("list", { name: "Found notes" });
    expect(within(found).getByTitle(long).textContent).toBe(long);
    expect(within(found).getByTitle(`group-${long}`).textContent).toBe(`in group-${long}`);
    const [tag] = screen.getAllByTitle(`tag-${long}`);
    expect(tag!.textContent).toBe(`tag-${long}`);

    await user.clear(screen.getByRole("searchbox"));
    await user.type(screen.getByRole("searchbox"), "missing");
    expect(screen.getByTitle("missing").textContent).toBe("No title contains “missing”.");

    act(() => {
      select([id]);
      deleteSelection();
    });
    await user.click(screen.getByText("Recently deleted"));
    // The tooltip shows the text of the note too, as it did before.
    const gone = screen.getByText(long, { selector: ".recently-deleted .row-text", exact: false });
    expect(gone.title).toBe(`${long}\n\nThe text`);
    await user.click(screen.getByRole("button", { name: `Restore ${long}` }));
    expect(notes()).toMatchObject([{ title: long }]);
  });

  test("choosing a result selects the note and expands its group", async () => {
    const user = userEvent.setup();
    await threeNotes(user);
    const shopping = notes()[1]!;
    act(() => select([shopping.id]));
    act(groupSelection);
    const groupId = notes()[1]!.groupId!;
    act(() => toggleCollapsed(groupId));
    expect(nodeOf(shopping.id)).toBeNull();

    await user.click(screen.getByRole("searchbox"));
    await user.keyboard("shop{Enter}");
    expect(useApp.getState().board.groups[groupId]!.collapsed).toBe(false);
    expect([...useApp.getState().selection]).toEqual([shopping.id]);
    expect(nodeOf(shopping.id)).toBeTruthy();
  });

  test("all notes with a tag are grouped, and a changed tag moves nothing later", async () => {
    const user = userEvent.setup();
    await threeNotes(user);
    await user.click(screen.getByRole("button", { name: "Group all notes tagged work" }));
    const [ozet, shopping, plan] = notes();
    expect(ozet!.groupId).toBeTruthy();
    expect(plan!.groupId).toBe(ozet!.groupId);
    expect(shopping!.groupId).toBeNull();
    screen.getByText('Grouped 2 notes tagged "work".');

    act(() => writeNote(ozet!.id, { tags: [] }));
    act(() => writeNote(shopping!.id, { tags: ["work"] }));
    expect(notes().map((note) => note.groupId)).toEqual([ozet!.groupId, null, ozet!.groupId]);
  });
});
