import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { App } from "../App";
import { addNote, startEditing, useApp, writeNote } from "../state/store";

const note = () => Object.values(useApp.getState().board.notes)[0]!;
const textField = () => screen.getByLabelText<HTMLTextAreaElement>("Text");
const bar = () => screen.queryByRole("toolbar", { name: "Format" });
const button = (name: string) => screen.getByRole("button", { name });

function write(body: string, start = body.length, end = start) {
  render(<App />);
  act(() => {
    const id = addNote({ x: 300, y: 300 });
    writeNote(id, { body });
    startEditing(id, "body");
  });
  setSelection(start, end);
}

function setSelection(start: number, end = start) {
  textField().setSelectionRange(start, end);
  fireEvent(document, new Event("selectionchange"));
}

test("the bar is there only while the text of a note is being written", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.keyboard("n");
  expect(bar()).toBeNull();
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(textField());
  expect(bar()).toBeTruthy();
  expect(screen.queryByRole("toolbar", { name: "Selection" })).toBeNull();
  await user.click(screen.getByLabelText("Add a tag"));
  expect(bar()).toBeNull();
  await user.click(textField());
  expect(bar()).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(bar()).toBeNull();
  expect(screen.getByRole("toolbar", { name: "Selection" })).toBeTruthy();
});

test.each([
  ["Bold", "bir **iki** üç"],
  ["Italic", "bir *iki* üç"],
  ["Strikethrough", "bir ~~iki~~ üç"],
  ["Heading", "# bir iki üç"],
  ["List", "- bir iki üç"],
  ["Checklist", "- [ ] bir iki üç"],
])("%s: a click gives the format, and a second one takes it away", async (name, formatted) => {
  const user = userEvent.setup();
  write("bir iki üç", 4, 7);
  expect(button(name).getAttribute("aria-pressed")).toBe("false");
  expect(button(name).title).toContain(name);
  await user.click(button(name));
  expect(note().body).toBe(formatted);
  expect(button(name).getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement).toBe(textField());
  const { value, selectionStart, selectionEnd } = textField();
  expect(value.slice(selectionStart, selectionEnd)).toBe("iki");
  await user.click(button(name));
  expect(note().body).toBe("bir iki üç");
  expect(useApp.getState().editing).toBeTruthy();
});

test("the bar shows the formats at the cursor", () => {
  write("- **bir** iki");
  const pressed = () =>
    screen.getAllByRole("button", { pressed: true }).map((element) => element.getAttribute("aria-label"));
  expect(pressed()).toEqual(["List"]);
  act(() => setSelection(6));
  expect(pressed()).toEqual(["Bold", "List"]);
});

test("Ctrl+B and Ctrl+I work on the text, also with the Turkish ı, and nowhere else", async () => {
  const user = userEvent.setup();
  write("ışık");
  await user.keyboard("{Control>}b{/Control}");
  expect(note().body).toBe("**ışık**");
  await user.keyboard("{Control>}ı{/Control}");
  expect(note().body).toBe("***ışık***");
  // AltGr counts as Ctrl and Alt and types a letter.
  fireEvent.keyDown(textField(), { key: "i", ctrlKey: true, altKey: true });
  expect(note().body).toBe("***ışık***");
  await user.click(screen.getByLabelText("Title"));
  await user.keyboard("{Control>}b{/Control}");
  expect(note()).toMatchObject({ title: "", body: "***ışık***" });
});

test("Ctrl+B begins and ends bold while typing, and the bar shows it", async () => {
  const user = userEvent.setup();
  write("");
  const isBold = () => {
    fireEvent(document, new Event("selectionchange"));
    return button("Bold").getAttribute("aria-pressed") === "true";
  };
  await user.keyboard("bir {Control>}b{/Control}");
  expect(isBold()).toBe(true);
  await user.keyboard("iki üç");
  expect(isBold()).toBe(true);
  await user.keyboard("{Control>}b{/Control}");
  expect(note().body).toBe("bir **iki üç**");
  expect(isBold()).toBe(false);
  await user.keyboard(" son");
  expect(note().body).toBe("bir **iki üç** son");
  // Nothing typed: the signs go again.
  await user.keyboard(" {Control>}bb{/Control}");
  expect(note().body).toBe("bir **iki üç** son ");
});

test("Enter goes on with a list and ends it in an empty item", async () => {
  const user = userEvent.setup();
  write("");
  await user.keyboard("- [[ ] süt{Enter}ekmek{Enter}{Enter}son{Enter}satır");
  expect(note().body).toBe("- [ ] süt\n- [ ] ekmek\nson\nsatır");
});

test("an input method is left alone", async () => {
  const user = userEvent.setup();
  write("- süt");
  const enter = createEvent.keyDown(textField(), { key: "Enter", isComposing: true });
  fireEvent(textField(), enter);
  expect(enter.defaultPrevented).toBe(false);
  fireEvent.compositionStart(textField());
  await user.click(button("Bold"));
  expect(note().body).toBe("- süt");
  fireEvent.compositionEnd(textField());
  await user.click(button("Bold"));
  expect(note().body).toBe("- **süt**");
});

test("on the canvas, Undo takes back what the bar did like typed text", async () => {
  const user = userEvent.setup();
  write("süt");
  await user.click(button("List"));
  await user.keyboard("{Escape}{Control>}z{/Control}");
  expect(note().body).toBe("");
  await user.keyboard("{Control>}y{/Control}");
  expect(note().body).toBe("- süt");
});
