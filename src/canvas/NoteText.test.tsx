import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { App } from "../App";
import { drag } from "../test/drag";
import { addNote, nudge, select, startEditing, stopEditing, useApp, writeNote } from "../state/store";

const nodeOf = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const bodyOf = (id: string) => nodeOf(id).querySelector<HTMLElement>(".note-body")!;

function showNote(body: string, title = "Title"): string {
  let id = "";
  act(() => {
    id = addNote({ x: 300, y: 300 });
    writeNote(id, { title, body });
    stopEditing();
    select([]);
  });
  return id;
}

const everything = "# Büyük\n**kalın** *eğik* ~~yok~~\n- süt\n- [ ] ekmek\n- [x] ışık **İyi**\n\nson";

test("a note shows real headings, lists and checkboxes, and its title stays its first heading", () => {
  render(<App />);
  const id = showNote(everything);
  const note = within(nodeOf(id));
  expect(note.getAllByRole("heading").map((heading) => [heading.tagName, heading.textContent])).toEqual([
    ["H3", "Title"],
    ["H4", "Büyük"],
  ]);
  expect(note.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["süt", "ekmek", "ışık İyi"]);
  expect(note.getByRole<HTMLInputElement>("checkbox", { name: "ekmek" }).checked).toBe(false);
  expect(note.getByRole<HTMLInputElement>("checkbox", { name: "ışık İyi" }).checked).toBe(true);
  expect(bodyOf(id).querySelector("strong")!.textContent).toBe("kalın");
  expect(bodyOf(id).querySelector("em")!.textContent).toBe("eğik");
  expect(bodyOf(id).querySelector("s")!.textContent).toBe("yok");
});

test("showing and opening a note changes nothing", () => {
  render(<App />);
  const id = showNote(everything);
  const { board, past } = useApp.getState();
  fireEvent.doubleClick(bodyOf(id));
  expect(screen.getByLabelText<HTMLTextAreaElement>("Text").value).toBe(everything);
  act(stopEditing);
  expect(useApp.getState().board).toBe(board);
  expect(useApp.getState().past).toBe(past);
});

test("a note without signs is one piece of text, as it was before", () => {
  render(<App />);
  const body = "  1. bir\n\n\n2 * 3 * 4 snake_case_name\n<b>x</b>";
  const { childNodes } = bodyOf(showNote(body));
  expect(childNodes).toHaveLength(1);
  expect(childNodes[0]!.nodeType).toBe(Node.TEXT_NODE);
  expect(childNodes[0]!.textContent).toBe(body);
});

test("signs in the title and in tags stay as they are, and text never becomes HTML", () => {
  render(<App />);
  const markup = "**<img src=x onerror=alert(1)>**";
  const id = showNote(`# ${markup}\n- ${markup}`, "**a** # b");
  act(() => writeNote(id, { tags: ["*tag*"] }));
  expect(nodeOf(id).querySelector("h3")!.textContent).toBe("**a** # b");
  expect(within(nodeOf(id)).getByText("*tag*")).toBeTruthy();
  expect(nodeOf(id).querySelector("img, a")).toBeNull();
  expect(nodeOf(id).querySelectorAll("strong")).toHaveLength(2);
});

const box = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const textOf = (id: string) => useApp.getState().board.notes[id]!.body;

test("a click on a box ticks the item, and that is all it does", async () => {
  const user = userEvent.setup();
  render(<App />);
  const body = "😀 [ ]\n- [ ] süt\n  * [x] süt **ışık**\n- [ ] ";
  const id = showNote(body);
  const { x, y } = useApp.getState().board.notes[id]!;
  const steps = useApp.getState().past.length;

  await user.click(box("süt"));
  expect(textOf(id)).toBe(body.replace("[ ] süt", "[x] süt"));
  expect(box("süt").checked).toBe(true);
  await user.click(box("süt ışık"));
  expect(textOf(id)).toBe(body.replace("[ ] süt", "[x] süt").replace("* [x]", "* [ ]"));
  // One step for each click, however quick they are.
  expect(useApp.getState().past).toHaveLength(steps + 2);

  drag(box("süt"), { x: 300, y: 300 }, { x: 400, y: 400 });
  expect(useApp.getState()).toMatchObject({ selection: new Set(), editing: null });
  expect(useApp.getState().board.notes[id]).toMatchObject({ x, y });

  await user.keyboard("{Control>}zz{/Control}");
  expect(textOf(id)).toBe(body);
  // Twice is back where it was, and not a double-click on the note.
  await user.dblClick(box("süt"));
  expect(textOf(id)).toBe(body);
  expect(useApp.getState().editing).toBeNull();
});

test("a box does not take the keyboard from the canvas or from an open note", async () => {
  const user = userEvent.setup();
  render(<App />);
  const list = showNote("- [ ] süt");
  const other = showNote("other");
  act(() => select([other]));
  await user.click(box("süt"));
  expect(document.activeElement).not.toBe(box("süt"));
  expect(box("süt").tabIndex).toBe(-1);
  expect([...useApp.getState().selection]).toEqual([other]);

  await user.keyboard("{Enter}{Enter}");
  await user.keyboard("!");
  await user.click(box("süt"));
  await user.keyboard("?");
  expect(textOf(other)).toBe("!?other");
  expect(textOf(list)).toBe("- [ ] süt");

  await user.keyboard("{Escape}");
  await user.click(box("süt"));
  await user.keyboard("{Delete}");
  expect(useApp.getState().board.notes[other]).toBeUndefined();
  expect(useApp.getState().board.notes[list]).toBeTruthy();
});

test.each([
  ["**one two**", 6, "**one** \n**two**"],
  ["- one two", 6, "- one \n- two"],
  ["- [x] *a b*", 9, "- [x] *a* \n- [ ] *b*"],
])("Enter and then Backspace leave %j as it was", async (body, cursor, broken) => {
  const user = userEvent.setup();
  render(<App />);
  const id = showNote(body);
  act(() => startEditing(id, "body"));
  const text = screen.getByLabelText<HTMLTextAreaElement>("Text");
  text.setSelectionRange(cursor, cursor);
  await user.keyboard("{Enter}");
  expect(textOf(id)).toBe(broken);
  await user.keyboard("{Backspace}");
  expect(textOf(id)).toBe(body);
  expect([text.selectionStart, text.selectionEnd]).toEqual([cursor, cursor]);
  // The next one deletes as always, and so it does after something else was typed.
  await user.keyboard("{Backspace}");
  expect(textOf(id)).toBe(body.slice(0, cursor - 1) + body.slice(cursor));
  await user.keyboard("{Enter}x{Backspace}{Backspace}");
  expect(textOf(id)).toBe(body.slice(0, cursor - 1) + body.slice(cursor));
});

test.each([
  "- ",
  "- a\n- ",
  "- a\n- [ ] ",
  "- **a**\n- ",
])("Backspace gets to the start of %j after Enter has ended the list", async (body) => {
  const user = userEvent.setup();
  render(<App />);
  const id = showNote(body);
  act(() => startEditing(id, "body"));
  screen.getByLabelText<HTMLTextAreaElement>("Text").setSelectionRange(body.length, body.length);
  await user.keyboard("{Enter}{Backspace}");
  expect(textOf(id)).toBe(body);
  // Every Enter can be taken back once.
  await user.keyboard("{Enter}{Backspace}");
  expect(textOf(id)).toBe(body);
  await user.keyboard("{Backspace}".repeat(body.length + 2));
  expect(textOf(id)).toBe("");
});

test("the page keeps the text of a note when it moves or another note changes", () => {
  render(<App />);
  const id = showNote("- [ ] a\n**b**");
  const other = showNote("other");
  const before = [...bodyOf(id).childNodes];
  act(() => writeNote(other, { body: "# changed" }));
  act(() => nudge(new Map([[id, { x: 10, y: 10 }]])));
  expect([...bodyOf(id).childNodes]).toEqual(before);
  before.forEach((node, index) => expect(bodyOf(id).childNodes[index]).toBe(node));
});
