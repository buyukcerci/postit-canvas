import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../App";
import { addNote, nudge, select, stopEditing, useApp, writeNote } from "../state/store";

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
